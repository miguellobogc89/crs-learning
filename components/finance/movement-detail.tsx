"use client";
// Detalle de un movimiento a pantalla completa (entra desde la derecha, flecha para volver). Todo se edita en su
// sitio y se guarda solo, en este movimiento, con «Deshacer»: nombre (tocando el título), categoría, subcategoría,
// extraordinario (interruptor fijo), nota y tipo. Si cambias algo que tiene sentido repetir (categoría, nombre,
// subcategoría) en todos los movimientos del mismo comercio, abajo hay siempre un botón «Aplicar a los 13 de …»
// (copia lo que tenga el movimiento en ese momento, también a los que lleguen); si no lo pulsas, solo cambia este. «Extraordinario» y la nota nunca se copian. Es una capa sobre la lista, así que
// al volver la lista conserva filtros y scroll. Lo usan Movimientos (móvil y escritorio) y Plan.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, CalendarClock, Check, ChevronRight, Loader2, Pencil, Search, Plus } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { KINDS, KIND_LABEL, categoryOf, type Kind } from "@/lib/finance/categories";
import { eur } from "@/components/trading/format";
import { errorText, fapi, longDay, refreshFinance, useFinance } from "./api";
import { normalize, personKey, personName, personTokens, samePerson } from "@/lib/finance/logic";
import { BankLogo } from "./bank-logo";
import { MerchantLogo } from "./merchant-logo";
import { CategoryIcon } from "./category-icon";
import { CategoryPicker } from "./category-picker";
import { SOURCE_LABEL, categoriesFor, type Item, type List } from "./movement-edit";
import { aboveKeyboard, useKeyboardInset } from "./use-keyboard-inset";

type Field = "category" | "alias" | "subcategory";
type Recurrence = { key: string; on: boolean; manual: boolean; frequency: "semanal" | "mensual" | "trimestral" | "anual" | null; nextDate: string | null; cancelled: boolean };
const FREQ_LABEL: Record<NonNullable<Recurrence["frequency"]>, string> = { semanal: "Cada semana", mensual: "Cada mes", trimestral: "Cada tres meses", anual: "Cada año" };
type Values = { category: string; kind: Kind; extraordinary: boolean; alias: string | null; subcategory: string | null; note: string | null };
type Undo = { rows: unknown[]; pattern: string; rule: unknown } | null;

const addDaysIso = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const FIELD_LABEL: Record<Field, string> = { category: "categoría", alias: "nombre", subcategory: "subcategoría" };
const valuesOf = (t: Item): Values => ({ category: t.category, kind: t.kind, extraordinary: t.extraordinary, alias: t.alias ?? null, subcategory: t.subcategory ?? null, note: t.note ?? null });

/** Hoja que sube desde abajo, con el tirador y el gesto de deslizar para cerrar (como el resto de Finanzas). */
export function BottomSheet({ open, onClose, title, subtitle, children, tall = false, autoFocus = false }: { open: boolean; onClose: () => void; title: string; subtitle?: string; children: ReactNode; tall?: boolean; autoFocus?: boolean }) {
  const startY = useRef<number | null>(null);
  const inset = useKeyboardInset(open);
  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        // En el iPhone, poner el cursor en un campo abre el teclado: solo lo hacemos donde se va a escribir.
        onOpenAutoFocus={autoFocus ? undefined : (e) => e.preventDefault()}
        style={aboveKeyboard(inset, tall)}
        className={`gap-0 overflow-hidden rounded-t-3xl border-slate-200 bg-white p-0 sm:mx-auto sm:max-w-lg ${tall ? "data-[side=bottom]:h-[80dvh] max-h-[80dvh]" : "max-h-[85dvh]"}`}>
        <div
          className="shrink-0 touch-none px-5 pb-3 pt-3"
          onTouchStart={(e) => { startY.current = e.touches[0]?.clientY ?? null; }}
          onTouchEnd={(e) => { if (startY.current !== null && (e.changedTouches[0]?.clientY ?? 0) - startY.current > 70) onClose(); startY.current = null; }}
          onTouchCancel={() => { startY.current = null; }}
        >
          <div aria-hidden="true" className="mx-auto mb-4 h-1.5 w-11 rounded-full bg-slate-300" />
          <SheetTitle className="text-lg font-semibold text-slate-900">{title}</SheetTitle>
          <SheetDescription className={subtitle ? "mt-0.5 truncate text-xs text-slate-500" : "sr-only"}>{subtitle ?? title}</SheetDescription>
        </div>
        {children}
      </SheetContent>
    </Sheet>
  );
}

/** Texto corto o largo (subcategoría, nota), con sugerencias opcionales. Se guarda al pulsar «Guardar». */
export function TextSheet({ open, onClose, title, initial, placeholder, multiline, suggestions = [], onSave }: {
  open: boolean; onClose: () => void; title: string; initial: string; placeholder: string; multiline?: boolean; suggestions?: string[]; onSave: (v: string) => void;
}) {
  const [value, setValue] = useState(initial);
  useEffect(() => { if (open) setValue(initial); }, [open, initial]);
  const submit = () => { onSave(value.trim()); onClose(); };
  const field = "w-full rounded-xl border border-slate-200 px-3 py-3 text-base text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100";
  return (
    <BottomSheet open={open} onClose={onClose} title={title} autoFocus>
      <form className="space-y-3 px-5 pb-[max(1rem,env(safe-area-inset-bottom))]" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {multiline
          ? <textarea value={value} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} rows={4} maxLength={500} className={field} />
          : <input value={value} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} maxLength={80} className={field} />}
        {suggestions.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {suggestions.map((s) => (
              <button key={s} type="button" onClick={() => setValue(s)} className={`rounded-full border px-3 py-1.5 text-xs font-medium ${value === s ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 text-slate-700 active:bg-slate-50"}`}>{s}</button>
            ))}
          </div>
        )}
        <div className="flex gap-2 pt-1">
          {initial && <button type="button" onClick={() => { onSave(""); onClose(); }} className="h-12 flex-1 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600 active:bg-slate-50">Quitar</button>}
          <button type="submit" className="h-12 flex-[2] rounded-xl bg-blue-600 text-sm font-semibold text-white active:bg-blue-700">Guardar</button>
        </div>
      </form>
    </BottomSheet>
  );
}

/** Lista de opciones con icono (categorías) o sin él (tipo). Tocar una la elige y cierra. */
function PickSheet({ open, onClose, title, subtitle, options, current, onPick, searchable, icons, header, loading, empty }: {
  open: boolean; onClose: () => void; title: string; subtitle?: string; options: { key: string; label: string; hint?: string }[]; current: string; onPick: (k: string) => void; searchable?: boolean; icons?: boolean; header?: ReactNode;
  /** Mientras se cargan las opciones (para no decir «Sin resultados» antes de tiempo). */
  loading?: boolean;
  /** Qué decir si no hay ninguna opción. */
  empty?: string;
}) {
  const [q, setQ] = useState("");
  useEffect(() => { if (open) setQ(""); }, [open]);
  const shown = options.filter((o) => !q.trim() || fold(o.label).includes(fold(q.trim())));
  return (
    <BottomSheet open={open} onClose={onClose} title={title} subtitle={subtitle} tall={searchable}>
      {header}
      {searchable && (
        <label className="mx-5 mb-2 flex shrink-0 items-center gap-2 rounded-xl bg-slate-100 px-3 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar" className="min-w-0 flex-1 bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400" />
        </label>
      )}
      <ul className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto overscroll-contain px-5 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {shown.map((o) => (
          <li key={o.key}>
            <button type="button" onClick={() => { onPick(o.key); onClose(); }} className="flex w-full items-center gap-3 py-3 text-left active:bg-slate-50">
              {icons && <CategoryIcon category={o.key} />}
              <span className="min-w-0 flex-1">
                <span className={`block text-[15px] ${o.key === current ? "font-semibold text-slate-900" : "text-slate-800"}`}>{o.label}</span>
                {o.hint && <span className="block text-xs text-slate-500">{o.hint}</span>}
              </span>
              {o.key === current && <Check className="h-4 w-4 text-blue-600" />}
            </button>
          </li>
        ))}
        {shown.length === 0 && <li className="px-1 py-8 text-center text-sm text-slate-400">{loading ? "Cargando…" : q.trim() || !empty ? "Sin resultados." : empty}</li>}
      </ul>
    </BottomSheet>
  );
}

const KIND_HINT: Record<Kind, string> = {
  gasto: "Dinero que sale de verdad.",
  ingreso: "Nómina, intereses…",
  regalo: "Dinero recibido que no es un ingreso ordinario.",
  devolucion: "Resta del gasto de su categoría.",
  interna: "Entre tus cuentas: no es gasto ni ingreso.",
  ahorro: "Aportación a ahorro o inversión: no es gasto.",
  prestamo: "Dinero que te prestan o que devuelves: no es ingreso ni gasto.",
};

export function Row({ onClick, children, chevron = true }: { onClick?: () => void; children: ReactNode; chevron?: boolean }) {
  const body = <>{children}{chevron && <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />}</>;
  return (
    <li>
      {onClick
        ? <button type="button" onClick={onClick} className="flex w-full items-center gap-3 py-3.5 text-left active:bg-slate-50">{body}</button>
        : <div className="flex items-center gap-3 py-3.5">{body}</div>}
    </li>
  );
}

export function MovementDetailSheet({ item, onClose, items = [] }: { item: Item | null; onClose: () => void; items?: Item[] }) {
  const [override, setOverride] = useState<Partial<Values>>({});
  const [sheet, setSheet] = useState<null | "category" | "subcategory" | "note" | "kind" | "month" | "planned" | "refund" | "addRefund">(null);
  // Abrir otro movimiento desde este (un gasto de la lista, la devolución, el gasto devuelto): encima, con su detalle.
  const [jumpId, setJumpId] = useState<string | null>(null);
  const all = useFinance<List>(jumpId || sheet === "refund" || sheet === "addRefund" ? "transactions?all=1" : null);
  // «Es parte de un previsto»: el previsto enlazado (lo guardado o lo que acabas de elegir).
  const [linked, setLinked] = useState<string | null | undefined>(undefined);
  // «Cambiar fecha»: mes en que cuenta el gasto (lo guardado o lo que acabas de elegir).
  const [imputed, setImputed] = useState<string | null | undefined>(undefined);
  // «Es una deuda»: solo el consumo pasa al mes elegido; el cargo sigue contando en el mes en que se pagó.
  const [debt, setDebt] = useState<boolean | undefined>(undefined);
  const [debtDraft, setDebtDraft] = useState(false);
  // «Se repite» de su comercio (y si lo has cancelado).
  const [rec, setRec] = useState<Recurrence | null>(null);
  const [recAt, setRecAt] = useState(0);
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState("");
  const [similar, setSimilar] = useState<{ count: number; differ: number; label: string } | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const [busy, setBusy] = useState(false);
  // «Dividir»: con quién y cuánto te debe de este gasto.
  const [split, setSplit] = useState(false);
  const [splitBy, setSplitBy] = useState("");
  // Contactos (21/12/2026): los nombres y combinaciones que ya escribiste al dividir y las personas de tus préstamos.
  const contacts = useFinance<{ contacts: string[] }>(split ? "contacts" : null).data?.contacts ?? [];
  const [splitAmt, setSplitAmt] = useState("");
  // Con el teclado abierto, la hoja se apoya encima (si no, el iPhone desplaza toda la pantalla y la deja movida).
  const splitInset = useKeyboardInset(split);
  const closeSplit = () => { setSplit(false); if (typeof window !== "undefined") window.setTimeout(() => window.scrollTo(0, 0), 50); };
  const saveOwed = async (amount: number | null, by = "") => {
    if (!item) return;
    setErr(null);
    try {
      await fapi("transaction/owed", { id: item.id, amount, by });
      closeSplit();
      refreshFinance();
    } catch (e) { setErr(errorText(e)); }
  };
  const [err, setErr] = useState<string | null>(null);
  // Préstamos temporales abiertos (lo que debes a cada persona), para reconocer una devolución.
  const planData = useFinance<{ loans?: { key: string; tokens?: string[]; name: string; owed: number }[]; planned?: { id: string; title: string; amount: number; date: string; category: string; total: number; used: number }[]; events?: { id: string; title: string; date: string; category: string; total: number; used: number; closed?: boolean }[]; projects?: { id: string; title: string; startDate: string; category: string; thisMonth: number; total: number; closed: boolean }[] }>("plan").data;
  const loans = planData?.loans ?? [];
  // Previstos con algo pendiente y eventos ya gastados del todo (la comida de empresa): se puede incluir en cualquiera.
  const previstos = [
    ...(planData?.planned ?? []),
    ...(planData?.events ?? []).filter((e) => !e.closed && !(planData?.planned ?? []).some((p) => p.id === e.id)).map((e) => ({ id: e.id, title: e.title, amount: 0, date: e.date, category: e.category, total: e.total, used: e.used })),
  ];
  // Proyectos (09/12/2026): los abiertos se ofrecen en «Incluir en…»; el gasto sigue en su categoría y en su mes.
  const projects = planData?.projects ?? [];
  const openProjects = projects.filter((x) => !x.closed);
  const [lender, setLender] = useState("");
  const id = item?.id;

  // Al abrir otro movimiento se empieza de cero y se consulta cuántos parecidos tiene y cuántos son distintos.
  const [checkedAt, setCheckedAt] = useState(0);
  const recheck = () => setCheckedAt((n) => n + 1);
  // Cómo estaba al abrirlo: el botón de parecidos solo sale si lo has cambiado respecto a esto.
  const [opened, setOpened] = useState<Values | null>(null);
  useEffect(() => {
    setOverride({}); setSheet(null); setEditingName(false); setSimilar(null); setToast(null); setErr(null); setImputed(undefined); setDebt(undefined); setLinked(undefined); setRec(null);
    setOpened(item ? valuesOf(item) : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useEffect(() => {
    if (!id) return;
    let alive = true;
    fapi<Recurrence | null>(`transaction/recurring?id=${encodeURIComponent(id)}`).then((r) => { if (alive) setRec(r); }).catch(() => undefined);
    return () => { alive = false; };
  }, [id, recAt]);
  useEffect(() => {
    if (!id) return;
    let alive = true;
    fapi<{ count: number; differ: number; label: string }>(`transaction/similar?id=${encodeURIComponent(id)}`).then((r) => { if (alive) setSimilar(r); }).catch(() => undefined);
    return () => { alive = false; };
  }, [id, checkedAt]);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(t);
  }, [toast]);

  const subSuggestions = useMemo(() => {
    if (!item) return [];
    const cat = override.category ?? item.category;
    return [...new Set(items.filter((t) => t.category === cat && t.subcategory).map((t) => t.subcategory as string))].sort((a, b) => a.localeCompare(b, "es")).slice(0, 12);
  }, [items, item, override.category]);

  if (!item) return null;
  const v: Values = { ...valuesOf(item), ...override };
  const shownName = v.alias || item.counterparty || item.description;
  const spend = v.kind === "gasto" || v.kind === "devolucion";
  const canExtra = spend || v.kind === "ingreso" || v.kind === "regalo";

  /** Guarda en este movimiento (al momento, con «Deshacer») y, si procede, lo apunta para los parecidos. */
  const save = async (patch: Partial<Values>, field: Field | null, text = "Guardado") => {
    const prev = v;
    const next: Values = { ...v, ...patch };
    if (patch.kind) {
      const opts = categoriesFor(next.kind);
      if (next.kind === "interna") next.category = "transferencia_interna";
      else if (next.kind === "prestamo") next.category = "prestamo_personal";
      else if (!opts.some((o) => o.key === next.category)) next.category = opts[0]?.key ?? "otros_gastos";
    }
    setOverride((o) => ({ ...o, ...next }));
    setErr(null);
    try {
      await fapi("transaction", { id: item.id, category: next.category, kind: next.kind, extraordinary: next.extraordinary, alias: next.alias ?? "", subcategory: next.subcategory ?? "", note: next.note ?? "", applyToSimilar: false });
      refreshFinance();
      recheck();
      setToast({ text, undo: () => void undoTo(prev, field) });
    } catch (e) {
      setOverride((o) => ({ ...o, ...prev }));
      setErr(errorText(e));
    }
  };
  const undoTo = async (prev: Values, field: Field | null) => {
    setOverride((o) => ({ ...o, ...prev }));
    setToast(null);
    try {
      await fapi("transaction", { id: item.id, category: prev.category, kind: prev.kind, extraordinary: prev.extraordinary, alias: prev.alias ?? "", subcategory: prev.subcategory ?? "", note: prev.note ?? "", applyToSimilar: false });
      refreshFinance();
      recheck();
    } catch (e) {
      setErr(errorText(e));
    }
  };
  const applySimilar = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await fapi<{ count: number; undo: Undo }>("transaction/similar/apply", { id: item.id, fields: fieldsToApply });
      refreshFinance();
      recheck();
      setToast({
        text: `Aplicado a ${r.count} ${r.count === 1 ? "movimiento" : "movimientos"} y a los que lleguen`,
        undo: r.undo ? () => { setToast(null); void fapi("transaction/similar/undo", { undo: r.undo }).then(() => { refreshFinance(); recheck(); }).catch((e) => setErr(errorText(e))); } : undefined,
      });
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const saveName = () => {
    setEditingName(false);
    const value = name.trim();
    const original = item.counterparty || item.description;
    const alias = !value || value === original ? null : value.slice(0, 80);
    if (alias !== v.alias) void save({ alias }, "alias", "Nombre guardado");
  };

  // Qué se lleva a los parecidos: la categoría siempre; el nombre y la subcategoría solo si los tiene (vacíos no
  // borran los de los demás).
  const fieldsToApply: Field[] = ["category", ...(v.alias ? ["alias" as const] : []), ...(v.subcategory ? ["subcategory" as const] : [])];
  const applyText = fieldsToApply.map((f) => FIELD_LABEL[f]);
  const markRecurring = async (on: boolean) => {
    if (!rec) return;
    const prev = rec;
    setRec({ ...rec, on, manual: on, frequency: rec.frequency ?? "mensual" });
    try {
      await fapi("recurring/mark", { key: rec.key, on });
      refreshFinance();
      setRecAt((n) => n + 1);
      setToast({ text: on ? "Se apuntará solo el mes que viene" : "Ya no se apuntará solo", undo: () => {
        setToast(null);
        void fapi("recurring/mark", { key: prev.key, on: prev.manual ? true : null }).then(() => { refreshFinance(); setRecAt((n) => n + 1); });
      } });
    } catch (e) { setRec(prev); setErr(errorText(e)); }
  };
  const cancelRecurring = async (cancelled: boolean) => {
    if (!rec) return;
    const prev = rec;
    setRec({ ...rec, cancelled });
    try {
      await fapi("recurring", { key: rec.key, cancelled });
      refreshFinance();
      setToast({ text: cancelled ? "Cancelado: no se apuntará el mes que viene" : "Vuelve a estar activo", undo: () => {
        setToast(null); setRec(prev);
        void fapi("recurring", { key: prev.key, cancelled: prev.cancelled }).then(refreshFinance);
      } });
    } catch (e) { setRec(prev); setErr(errorText(e)); }
  };

  // Solo si hay algo que replicar: parecidos que todavía no coinciden con este movimiento.
  // y solo cuando tú has cambiado algo replicable en este movimiento.
  const base = opened ?? valuesOf(item);
  const edited = v.category !== base.category || v.kind !== base.kind || (v.alias ?? null) !== base.alias || (v.subcategory ?? null) !== base.subcategory;
  const showApply = edited && !!similar && similar.differ > 0;

  // Meses para «Cambiar fecha»: meses de nómina, como en Inicio (el que empieza el 25 de octubre es «noviembre»), de 3
  // antes a 24 después del mes del cargo. Se guarda el día 28 de ese mes, que cae siempre en el que lleva su nombre.
  const chargeMonth = (item.cycleStart ?? item.date).slice(0, 7);
  const currentImputed = imputed === undefined ? item.imputedDate ?? null : imputed;
  const currentDebt = !!currentImputed && (debt ?? item.imputedDebt ?? false);
  const shownMonth = imputed === undefined ? (item.imputedCycle ?? item.imputedDate ?? chargeMonth).slice(0, 7) : imputed ? imputed.slice(0, 7) : chargeMonth;
  // Cada mes de nómina se llama por el mes en que se vive (el de su final): si empieza pasado el día 15 (p. ej. el
  // 25 de noviembre), es «diciembre». Las claves son el mes en que empieza; solo cambia el nombre.
  const lateStart = Number((item.cycleStart ?? item.date).slice(8, 10)) > 15;
  const named = (ym: string) => { const d = new Date(`${ym}-15T00:00:00Z`); if (lateStart) d.setUTCMonth(d.getUTCMonth() + 1); return d; };
  const monthName = (ym: string) => named(ym).toLocaleDateString("es-ES", { month: "long", year: "numeric", timeZone: "UTC" });
  const monthOnly = (ym: string) => named(ym).toLocaleDateString("es-ES", { month: "long", timeZone: "UTC" });
  const monthOptions = Array.from({ length: 28 }, (_, i) => {
    const d = new Date(`${chargeMonth}-15T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + i - 3);
    const ym = d.toISOString().slice(0, 7);
    return { key: ym, label: monthName(ym).replace(/^./, (c) => c.toUpperCase()), hint: ym === chargeMonth ? "Mes del cargo" : undefined };
  });
  const send = async (next: string | null, nextDebt: boolean, toast: string) => {
    const prev = currentImputed, prevDebt = currentDebt;
    setImputed(next); setDebt(nextDebt);
    try {
      await fapi("transaction/imputed", { id: item.id, date: next, debt: nextDebt });
      refreshFinance();
      setToast({ text: toast, undo: () => {
        setImputed(prev); setDebt(prevDebt);
        void fapi("transaction/imputed", { id: item.id, date: prev, debt: prevDebt }).then(refreshFinance).catch((e) => setErr(errorText(e)));
      } });
    } catch (e) {
      setImputed(prev); setDebt(prevDebt);
      setErr(errorText(e));
    }
  };
  const linkRefund = async (refundId: string, gastoId: string | null) => {
    try {
      await fapi("transaction/refund", { id: refundId, refundOf: gastoId });
      refreshFinance();
      setToast({ text: gastoId ? "Devolución ligada al gasto" : "Ya no es la devolución de ningún gasto", undo: () => {
        void fapi("transaction/refund", { id: refundId, refundOf: gastoId ? null : item.refundOf ?? null }).then(refreshFinance).catch((e) => setErr(errorText(e)));
      } });
    } catch (e) { setErr(errorText(e)); }
  };
  const linkPlanned = async (pid: string | null) => {
    const prev = linked === undefined ? item.plannedId ?? null : linked;
    if (pid === prev) return;
    setLinked(pid);
    try {
      await fapi("transaction/planned", { id: item.id, plannedId: pid });
      refreshFinance();
      const name = pid ? previstos.find((x) => x.id === pid)?.title ?? projects.find((x) => x.id === pid)?.title ?? "el previsto" : null;
      setToast({ text: name ? `Incluido en «${name}»` : "Ya no está incluido en un previsto", undo: () => {
        setLinked(prev);
        void fapi("transaction/planned", { id: item.id, plannedId: prev }).then(refreshFinance).catch((e) => setErr(errorText(e)));
      } });
    } catch (e) { setLinked(prev); setErr(errorText(e)); }
  };
  const changeMonth = (ym: string, asDebt: boolean) => {
    const next = ym === chargeMonth ? null : `${ym}-28`;
    void send(next, !!next && asDebt, !next ? "Vuelve a contar en el mes del cargo"
      : asDebt ? `Consumo de ${monthOnly(ym)}; el pago sigue en ${monthOnly(chargeMonth)}` : `Ahora cuenta en ${monthName(ym)}`);
  };
  // La casilla con un mes ya elegido se guarda al momento; si no, se aplica al elegir el mes.
  const toggleDebt = (on: boolean) => {
    setDebtDraft(on);
    if (shownMonth !== chargeMonth) changeMonth(shownMonth, on);
  };
  const chosen = shownMonth !== chargeMonth ? monthOnly(shownMonth) : "el mes que elijas";
  const debtHeader = (
    <label className="mx-5 mb-2 flex shrink-0 cursor-pointer items-start gap-3 rounded-2xl bg-slate-50 p-3.5">
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold text-slate-900">Es una deuda</span>
        <span className="mt-0.5 block text-xs text-slate-500">
          {debtDraft
            ? `Solo el consumo pasa a ${chosen}, en ${categoryOf(v.category).label}, sin sumar a ese mes. El cargo sigue en ${monthOnly(chargeMonth)}, en Comprometido.`
            : `Todo el cargo pasa a ${chosen}: deja de contar en ${monthOnly(chargeMonth)}.`}
        </span>
      </span>
      <input type="checkbox" role="switch" checked={debtDraft} onChange={(e) => toggleDebt(e.target.checked)} className="peer sr-only" />
      <span aria-hidden="true" className={`relative mt-0.5 h-7 w-12 shrink-0 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 ${debtDraft ? "bg-blue-600" : "bg-slate-200"}`}>
        <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${debtDraft ? "left-[22px]" : "left-0.5"}`} />
      </span>
    </label>
  );

  return (
    <Sheet open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="right" showCloseButton={false} className="gap-0 bg-white p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md">
        <div className="relative flex h-full min-h-0 flex-col pt-[env(safe-area-inset-top)]">
          <SheetTitle className="sr-only">{shownName}</SheetTitle>
          <div className="flex h-14 shrink-0 items-center px-2">
            <button type="button" onClick={onClose} aria-label="Volver" className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-700 active:bg-slate-100">
              <ArrowLeft className="h-5 w-5" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-20">
            {/* Arriba manda el comercio (su logo o el icono de su categoría); la cuenta va abajo, junto a la fecha. */}
            <div className="flex items-center gap-3">
              {v.kind === "interna" ? <CategoryIcon category="transferencia_interna" size="lg" /> : <MerchantLogo domain={item.logo} category={v.category} size="lg" variant="glossy" />}
              <span className="min-w-0 flex-1" />
              {(() => {
                const owedLeft = item.owed?.pending ?? 0;
                const back = item.amount < 0 ? (item.refunds ?? []).reduce((x, r) => x + r.amount, 0) + owedLeft : 0;
                // Con devoluciones (o una parte que te deben), en grande tu parte; el cargo del banco y lo demás, debajo.
                if (back > 0) return (
                  <span className="shrink-0 text-right">
                    <span className="block text-xs text-slate-500">Tu parte</span>
                    <span className="amount block text-3xl font-semibold tabular-nums tracking-tight text-slate-900">{eur(Math.min(0, item.amount + back), 2)}</span>
                    <span className="amount block text-[11px] tabular-nums text-slate-400">El banco cargó {eur(-item.amount, 2)}{back - owedLeft > 0 ? ` · te devolvieron ${eur(back - owedLeft, 2)}` : ""}{owedLeft > 0 ? ` · te deben ${eur(owedLeft, 2)}` : ""}</span>
                  </span>
                );
                return (
                  <span className={`shrink-0 text-3xl font-semibold tabular-nums tracking-tight ${item.refundOf ? "text-slate-400" : item.amount > 0 ? "text-emerald-700" : v.kind === "interna" ? "text-slate-400" : "text-slate-900"}`}>
                    {item.amount > 0 ? "+" : ""}{eur(item.amount, 2)}
                  </span>
                );
              })()}
            </div>
            {editingName ? (
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={saveName}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setEditingName(false); }}
                maxLength={80}
                aria-label="Nombre del movimiento"
                className="mt-5 w-full rounded-xl border border-blue-300 px-2 py-1 text-2xl font-semibold text-slate-900 outline-none ring-2 ring-blue-100"
              />
            ) : (
              <button type="button" onClick={() => { setName(shownName); setEditingName(true); }} className="group mt-5 flex max-w-full items-center gap-2 text-left" aria-label="Cambiar el nombre">
                <span className="min-w-0 break-words text-2xl font-semibold text-slate-900">{shownName}</span>
                <Pencil className="h-4 w-4 shrink-0 text-slate-300 group-active:text-blue-600" />
              </button>
            )}
            <div className="mt-2 flex items-center gap-2">
              <BankLogo bank={item.bank} className="h-5 w-5" />
              <span className="min-w-0 flex-1 truncate text-sm text-slate-600">{item.account}{item.accountLast4 && <span className="tabular-nums text-slate-400"> ···· {item.accountLast4}</span>}</span>
              <SheetDescription className="shrink-0 text-sm text-slate-500">{longDay(item.date)}</SheetDescription>
            </div>
            {item.pending && <p className="mt-1 text-xs text-amber-700">Retenido: el banco aún no lo ha contabilizado. Ya cuenta como gastado; cuando se contabilice se actualiza solo.</p>}
            {shownName !== item.description && (
              <p className="mt-1 break-words text-xs text-slate-400">
                Nombre original: {item.description}
                {v.alias && (
                  <button type="button" onClick={() => void save({ alias: null }, "alias", "Nombre original recuperado")} className="ml-2 font-medium text-blue-600 active:text-blue-800">
                    Recuperar
                  </button>
                )}
              </p>
            )}

            <ul className="mt-5 divide-y divide-slate-100 border-y border-slate-100">
              <Row onClick={() => setSheet("category")}>
                <CategoryIcon category={v.kind === "interna" ? "transferencia_interna" : v.category} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] text-slate-800">{spend ? categoryOf(v.category).label : KIND_LABEL[v.kind]}</span>
                  <span className="block text-xs text-slate-400">{override.category ? "Corregido por ti" : SOURCE_LABEL[item.source] ?? item.source}</span>
                </span>
              </Row>
              <Row onClick={() => setSheet("subcategory")}>
                <span className="w-9 shrink-0 text-center text-xs text-slate-400">Sub</span>
                <span className={`min-w-0 flex-1 truncate text-[15px] ${v.subcategory ? "text-slate-800" : "text-slate-400"}`}>{v.subcategory || "Añadir subcategoría"}</span>
              </Row>
              <Row onClick={() => setSheet("note")}>
                <span className="w-9 shrink-0 text-center text-xs text-slate-400">Nota</span>
                <span className={`min-w-0 flex-1 whitespace-pre-line break-words text-[15px] ${v.note ? "text-slate-800" : "text-slate-400"}`}>{v.note || "Añadir una nota"}</span>
              </Row>
              <Row onClick={() => setSheet("kind")}>
                <span className="w-9 shrink-0 text-center text-xs text-slate-400">Tipo</span>
                <span className="min-w-0 flex-1 text-[15px] text-slate-800">{KIND_LABEL[v.kind]}</span>
              </Row>
              {/* Préstamo temporal: lo que te prestan no es ingreso; lo que devuelves, no es gasto. */}
              {(() => {
                const pk = personKey(item.description, item.counterparty) || normalize(v.alias ?? "");
                const toks = personTokens(item.description, item.counterparty);
                const loan = loans.find((l) => l.key === pk || (!!l.tokens && samePerson(l.tokens, toks)));
                if (item.amount > 0 && v.kind !== "interna" && v.kind !== "ahorro") return (
                  <li>
                    <label className="flex cursor-pointer items-center gap-3 py-3.5">
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] text-slate-800">Es un préstamo temporal</span>
                        <span className="block text-xs text-slate-400">Dinero que te prestan y vas a devolver: no cuenta como ingreso.</span>
                      </span>
                      <input type="checkbox" role="switch" checked={v.kind === "prestamo"} onChange={(e) => { setLender(v.alias || personName(pk)); void save({ kind: e.target.checked ? "prestamo" : "ingreso" }, "category", e.target.checked ? "Marcado como préstamo temporal" : "Ya no es un préstamo"); }} className="peer sr-only" />
                      <span aria-hidden="true" className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${v.kind === "prestamo" ? "bg-orange-500" : "bg-slate-200"}`}>
                        <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${v.kind === "prestamo" ? "left-[22px]" : "left-0.5"}`} />
                      </span>
                    </label>
                    {v.kind === "prestamo" && (
                      <div className="flex items-center gap-2 pb-3.5">
                        <span className="shrink-0 text-xs text-slate-500">¿Quién te lo presta?</span>
                        <input value={lender || v.alias || personName(pk)} onChange={(e) => setLender(e.target.value)} maxLength={40} aria-label="Quién te lo presta"
                          onBlur={() => { const n = lender.trim(); if (n && n !== (v.alias ?? "")) void save({ alias: n }, "alias", "Nombre guardado"); }}
                          className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2 py-1 text-sm text-slate-900 outline-none focus:border-blue-400" />
                      </div>
                    )}
                    {v.kind === "prestamo" && loan && <p className="amount pb-3 text-xs font-medium text-orange-700">Le debes {eur(loan.owed, 2)} a {loan.name}.</p>}
                  </li>
                );
                if (item.amount < 0 && v.kind === "prestamo") return (
                  <li className="flex items-center gap-3 py-3.5">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] text-slate-800">Devolución de un préstamo</span>
                      <span className="amount block text-xs text-slate-400">{loan ? `Aún le debes ${eur(loan.owed, 2)} a ${loan.name}.` : pk ? "Préstamo saldado." : "Escribe a quién se lo devuelves para llevar la cuenta."}</span>
                      <span className="mt-2 flex items-center gap-2">
                        <span className="shrink-0 text-xs text-slate-500">¿A quién?</span>
                        <input value={lender || v.alias || personName(pk)} onChange={(e) => setLender(e.target.value)} maxLength={40} aria-label="A quién se lo devuelves"
                          onBlur={() => { const n = lender.trim(); if (n && n !== (v.alias ?? "")) void save({ alias: n }, "alias", "Nombre guardado"); }}
                          className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2 py-1 text-sm text-slate-900 outline-none focus:border-blue-400" />
                      </span>
                    </span>
                    <button type="button" onClick={() => void save({ kind: "gasto" }, "category", "Ya no es una devolución")} className="shrink-0 self-start rounded-full bg-slate-100 px-3.5 py-1.5 text-sm font-medium text-slate-700">No lo es</button>
                  </li>
                );
                if (item.amount < 0 && loan && v.kind !== "prestamo") return (
                  <li className="flex items-center gap-3 py-3.5">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] text-slate-800">¿Es la devolución a {loan.name}?</span>
                      <span className="amount block text-xs text-slate-400">Le debes {eur(loan.owed, 2)}. Si lo es, no cuenta como gasto.</span>
                    </span>
                    <button type="button" onClick={() => void save({ kind: "prestamo" }, "category", `Devolución a ${loan.name}`)} className="shrink-0 rounded-full bg-orange-50 px-3.5 py-1.5 text-sm font-medium text-orange-700">Sí, lo es</button>
                  </li>
                );
                return null;
              })()}
              {canExtra && (
                <li>
                  <label className="flex cursor-pointer items-center gap-3 py-3.5">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] text-slate-800">Extraordinario</span>
                      <span className="block text-xs text-slate-400">{spend ? "Gasto puntual: cuenta en tu gasto, pero no en tus medias ni en la previsión." : "Ingreso puntual (un extra, una venta…): cuenta en tus ingresos, pero no como ingreso habitual."}</span>
                    </span>
                    <input type="checkbox" role="switch" checked={v.extraordinary} onChange={(e) => void save({ extraordinary: e.target.checked }, null, e.target.checked ? "Marcado como extraordinario" : "Ya no es extraordinario")} className="peer sr-only" />
                    <span aria-hidden="true" className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${v.extraordinary ? "bg-amber-500" : "bg-slate-200"}`}>
                      <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${v.extraordinary ? "left-[22px]" : "left-0.5"}`} />
                    </span>
                  </label>
                </li>
              )}
              {/* Devolución de un gasto concreto (tu parte de la cena que te devuelve un amigo). */}
              {item.amount > 0 && ["devolucion", "ingreso", "regalo"].includes(v.kind) && v.category !== "nomina" && (
                <Row onClick={() => setSheet("refund")}>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] text-slate-800">{item.refundOf ? `Devolución de «${item.refundOfTitle ?? "un gasto"}»` : "Devolución de un gasto"}</span>
                    <span className="block text-xs text-slate-400">{item.refundOf ? "Resta de ese gasto (y de su evento, si lo tiene)." : "Si te lo devuelven por un gasto (tu parte de una cena), resta de él."}</span>
                  </span>
                  {item.refundOf && <span role="link" tabIndex={0} onClick={(e) => { e.stopPropagation(); setJumpId(item.refundOf as string); }} onKeyDown={(e) => { if (e.key === "Enter") { e.stopPropagation(); setJumpId(item.refundOf as string); } }} className="shrink-0 text-sm font-semibold text-blue-700">Ver gasto</span>}
                </Row>
              )}
              {spend && item.amount < 0 && (
                <li className="py-3">
                  {item.owed ? (
                    <>
                      <p className="text-[15px] text-slate-800">
                        {item.owed.by} te debe {eur(item.owed.amount, 2)}
                        <span className={`ml-2 text-sm font-medium ${item.owed.pending > 0 ? "text-blue-700" : "text-emerald-700"}`}>{item.owed.pending > 0 ? (item.owed.pending < item.owed.amount ? `Faltan ${eur(item.owed.pending, 2)}` : "Pendiente") : "Pagado"}</span>
                      </p>
                      <p className="text-xs text-slate-400">No cuenta como gasto tuyo. Cuando te lo pague, enlaza su Bizum con «Te lo devolvieron».</p>
                      <div className="mt-1 flex gap-4">
                        <button type="button" onClick={() => { setSplitBy(item.owed!.by); setSplitAmt(String(item.owed!.amount).replace(".", ",")); setSplit(true); }} className="py-1 text-sm font-semibold text-blue-700">Cambiar</button>
                        {item.owed.pending > 0 && <button type="button" onClick={() => void saveOwed(null)} className="py-1 text-sm font-semibold text-slate-600">Lo asumo yo</button>}
                      </div>
                    </>
                  ) : (
                    <button type="button" onClick={() => { setSplitBy(""); setSplitAmt(""); setSplit(true); }} className="inline-flex items-center gap-1.5 py-1 text-sm font-semibold text-blue-700">
                      <Plus className="h-4 w-4" />Dividir con alguien
                    </button>
                  )}
                </li>
              )}
              {spend && item.amount < 0 && (
                <li className="py-3">
                  {!!item.refunds?.length && (
                    <>
                      <p className="text-[15px] text-slate-800">Te devolvieron {eur(item.refunds.reduce((t, r) => t + r.amount, 0), 2)} · tu parte, {eur(Math.max(0, -item.amount - item.refunds.reduce((t, r) => t + r.amount, 0)), 2)}</p>
                      <ul className="mt-1">
                        {item.refunds.map((r) => (
                          <li key={r.id}>
                            <button type="button" onClick={() => setJumpId(r.id)} className="flex w-full items-center gap-3 py-1.5 text-left">
                              <span className="min-w-0 flex-1 truncate text-sm text-slate-600">{r.title} · {longDay(r.date)}</span>
                              <span className="amount shrink-0 text-sm font-semibold tabular-nums text-emerald-700">+{eur(r.amount, 2)}</span>
                              <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  <button type="button" onClick={() => setSheet("addRefund")} className="inline-flex items-center gap-1.5 py-1 text-sm font-semibold text-blue-700">
                    <Plus className="h-4 w-4" />{item.refunds?.length ? "Añadir otra devolución" : "Te lo devolvieron"}
                  </button>
                </li>
              )}
              {spend && item.amount < 0 && (() => {
                const pid = linked === undefined ? item.plannedId ?? null : linked;
                const p = pid ? previstos.find((x) => x.id === pid) : null;
                const pr = pid ? projects.find((x) => x.id === pid) : null;
                // Incluido solo por su comercio (no guardado): se saca desde el proyecto, quitando el comercio.
                const auto = !!item.autoPlanned && linked === undefined;
                return (
                  <Row onClick={() => setSheet("planned")}>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] text-slate-800">{pid ? `Incluido en «${p?.title ?? pr?.title ?? "un previsto ya cumplido"}»` : "Incluir en…"}</span>
                      <span className="block text-xs text-slate-400">
                        {pr ? (auto ? "Entra solo por su comercio. Para que no entre, quítalo de «Entran solos» en el proyecto." : "Proyecto: el gasto sigue contando en su categoría y en su mes.")
                        : item.amount > 0
                          ? (pid ? "Resta de lo gastado en el evento." : "Si te lo devuelven por un evento (tu parte de la cena), resta de lo gastado en él.")
                          : pid ? (p ? `Quedan ${eur(p.amount, 0)} de ${eur(p.total, 0)} previstos` : "Ya se ha gastado todo lo previsto") : "En un gasto que ya tenías previsto (la comida de empresa, las compras de Navidad…): se descuenta de ahí."}
                      </span>
                    </span>
                  </Row>
                );
              })()}
              {spend && (
                <Row onClick={() => { setDebtDraft(currentDebt); setSheet("month"); }}>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] text-slate-800">Cambiar fecha</span>
                    <span className="block text-xs text-slate-400">
                      {currentImputed
                        ? currentDebt ? `Deuda: consumo de ${monthOnly(shownMonth)}; el pago cuenta en ${monthOnly(chargeMonth)} (${longDay(item.date)})` : `Cuenta en ${monthName(shownMonth)} (pagado el ${longDay(item.date)})`
                        : "Para que cuente en otro mes: entradas que compras antes, una cena que pagas después…"}
                    </span>
                  </span>
                  <span className={`shrink-0 text-sm ${currentImputed ? "font-medium text-blue-700" : "text-slate-400"}`}>{monthName(shownMonth).replace(/ de /, " ")}</span>
                </Row>
              )}
              {/* Se repite: el mes que viene se apuntará solo como previsto (salvo que lo hayas cancelado). */}
              {spend && item.amount < 0 && rec && (
                <li>
                  <label className="flex cursor-pointer items-center gap-3 py-3.5">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] text-slate-800">Se repite</span>
                      <span className="block text-xs text-slate-400">
                        {rec.on
                          ? `${FREQ_LABEL[rec.frequency ?? "mensual"]}${rec.manual ? ", lo marcaste tú" : ", lo ha detectado la app"}. Se apuntará solo en tu próximo mes.`
                          : "Si es una cuota o una suscripción, márcalo para que se apunte solo el mes que viene."}
                      </span>
                    </span>
                    <input type="checkbox" role="switch" checked={rec.on} onChange={(e) => void markRecurring(e.target.checked)} className="peer sr-only" />
                    <span aria-hidden="true" className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${rec.on ? "bg-blue-600" : "bg-slate-200"}`}>
                      <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${rec.on ? "left-[22px]" : "left-0.5"}`} />
                    </span>
                  </label>
                  {rec.on && (
                    <div className="flex items-center gap-3 pb-3.5">
                      <span className="min-w-0 flex-1 text-xs text-slate-500">
                        {rec.cancelled ? "Cancelado: ya no se apuntará. En tu próximo mes se verá como ahorro." : "¿Lo has dado de baja?"}
                      </span>
                      <button type="button" onClick={() => void cancelRecurring(!rec.cancelled)}
                        className={`shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium ${rec.cancelled ? "bg-slate-100 text-slate-700" : "bg-emerald-50 text-emerald-700"}`}>
                        {rec.cancelled ? "No, sigue activo" : "Ya lo he cancelado"}
                      </button>
                    </div>
                  )}
                </li>
              )}
            </ul>
            {err && <p className="mt-4 text-sm text-red-600">{err}</p>}
          </div>

          {showApply && (
            <div className="shrink-0 border-t border-slate-100 bg-white px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
              <button type="button" onClick={() => void applySimilar()} disabled={busy} className="flex h-12 w-full items-center justify-center gap-2 rounded-full border-2 border-blue-600 px-4 text-sm font-semibold text-blue-700 active:bg-blue-50 disabled:opacity-60">
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                <span className="truncate">Aplicar a {similar.differ === 1 ? "1 movimiento más" : `${similar.differ} movimientos más`} de «{similar.label}»</span>
              </button>
              <p className="mt-1.5 text-center text-xs text-slate-400">Copia {applyText.length > 1 ? `${applyText.slice(0, -1).join(", ")} y ${applyText[applyText.length - 1]}` : applyText[0]}, también a los que lleguen.</p>
            </div>
          )}

          {toast && (
            <div role="status" className={`absolute inset-x-4 ${showApply ? "bottom-[calc(7rem+env(safe-area-inset-bottom))]" : "bottom-[max(1rem,env(safe-area-inset-bottom))]"} flex items-center gap-3 rounded-xl bg-slate-900 px-4 py-3 text-sm text-white shadow-lg`}>
              <span className="min-w-0 flex-1">{toast.text}</span>
              {toast.undo && <button type="button" onClick={toast.undo} className="shrink-0 font-semibold text-blue-300">Deshacer</button>}
            </div>
          )}

          <BottomSheet open={sheet === "category"} onClose={() => setSheet(null)} title="Selecciona una categoría" subtitle={shownName} tall>
            <CategoryPicker
              current={v.category}
              kind={v.kind}
              movement={{ description: item.description, counterparty: item.counterparty, amount: item.amount }}
              onPick={(c) => {
                setSheet(null);
                // El tipo sale de la categoría: una de gasto sigue siendo devolución si ya lo era.
                const kind: Kind = c.kind === "gasto" ? (v.kind === "devolucion" ? "devolucion" : "gasto") : c.kind;
                if (c.key !== v.category || kind !== v.kind) void save({ category: c.key, kind }, "category", `Ahora es ${c.label}`);
              }}
            />
          </BottomSheet>
          <PickSheet
            open={sheet === "refund"}
            onClose={() => setSheet(null)}
            title="¿De qué gasto es la devolución?"
            subtitle="Tus gastos de las semanas anteriores, el más cercano arriba."
            current={item.refundOf ?? "__none"}
            options={[
              ...(all.data?.items ?? []).filter((t) => t.kind === "gasto" && t.amount < 0 && !t.declined && t.date <= addDaysIso(item.date, 3) && t.date >= addDaysIso(item.date, -45))
                .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 80)
                .map((t) => ({ key: t.id, label: t.alias || t.counterparty || t.description, hint: `${eur(-t.amount, 2)} · ${longDay(t.date)} · ${categoryOf(t.category).label}` })),
              ...(item.refundOf ? [{ key: "__none", label: "No es la devolución de ningún gasto" }] : []),
            ]}
            onPick={(k) => void linkRefund(item.id, k === "__none" ? null : k)}
          />
          <Sheet open={split} onOpenChange={(o) => { if (!o) closeSplit(); }}>
            <SheetContent side="bottom" style={aboveKeyboard(splitInset, false)} className="mx-auto w-full max-w-xl gap-0 overflow-y-auto rounded-t-3xl px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-5">
              <SheetTitle>Dividir el gasto</SheetTitle>
              <SheetDescription className="mt-1 text-sm text-slate-500">Su parte no cuenta como gasto tuyo hasta que te la pague.</SheetDescription>
              <label className="mt-4 block text-sm font-medium text-slate-700" htmlFor="split-by">¿Quién te lo debe?</label>
              <input id="split-by" value={splitBy} onChange={(e) => setSplitBy(e.target.value)} placeholder="Nombre" autoComplete="off"
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-base outline-none focus:border-blue-500" />
              {(() => {
                const q = splitBy.trim().toLowerCase();
                const shown = contacts.filter((c) => c.toLowerCase() !== q && (!q || c.toLowerCase().includes(q))).slice(0, 8);
                return shown.length ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {shown.map((c) => (
                      <button key={c} type="button" onClick={() => setSplitBy(c)} className="rounded-full bg-slate-100 px-3 py-1.5 text-sm font-medium text-slate-700 active:bg-slate-200">{c}</button>
                    ))}
                  </div>
                ) : null;
              })()}
              <label className="mt-4 block text-sm font-medium text-slate-700" htmlFor="split-amt">¿Cuánto?</label>
              <div className="mt-1 flex items-center gap-2">
                <input id="split-amt" value={splitAmt} onChange={(e) => setSplitAmt(e.target.value)} inputMode="decimal" placeholder="0,00"
                  className="amount w-32 rounded-xl border border-slate-200 px-3 py-2.5 text-[15px] tabular-nums outline-none focus:border-blue-500" />
                <span className="text-sm text-slate-500">€</span>
                <button type="button" onClick={() => setSplitAmt((Math.round((-item.amount / 2) * 100) / 100).toFixed(2).replace(".", ","))} className="ml-auto rounded-full bg-slate-100 px-3 py-1.5 text-sm font-medium text-slate-700 active:bg-slate-200">
                  A medias ({eur(-item.amount / 2, 2)})
                </button>
              </div>
              <button type="button" disabled={!splitBy.trim() || !(Number(splitAmt.replace(",", ".")) > 0)}
                onClick={() => void saveOwed(Number(splitAmt.replace(",", ".")), splitBy)}
                className="mt-6 w-full rounded-2xl bg-blue-600 py-3.5 text-[15px] font-semibold text-white disabled:opacity-40">Guardar</button>
              {err && <p className="mt-2 text-sm text-rose-700">{err}</p>}
            </SheetContent>
          </Sheet>
          <PickSheet
            open={sheet === "addRefund"}
            onClose={() => setSheet(null)}
            title="¿Qué te devolvieron?"
            subtitle="Elige el Bizum o la transferencia con que te lo devolvieron."
            current="__none"
            loading={!all.data}
            empty="Aún no vemos ningún Bizum ni transferencia que te haya llegado después de este gasto. Cuando llegue (a veces tarda un día en aparecer), vuelve aquí y enlázalo."
            options={(all.data?.items ?? []).filter((t) => t.amount > 0 && ["devolucion", "ingreso", "regalo"].includes(t.kind) && t.category !== "nomina" && !t.refundOf && t.date >= addDaysIso(item.date, -3) && t.date <= addDaysIso(item.date, 45))
              .sort((a, b) => a.date.localeCompare(b.date)).slice(0, 80)
              .map((t) => ({ key: t.id, label: t.alias || t.counterparty || t.description, hint: `+${eur(t.amount, 2)} · ${longDay(t.date)}` }))}
            onPick={(k) => void linkRefund(k, item.id)}
          />
          {jumpId && <MovementDetailSheet item={all.data?.items.find((t) => t.id === jumpId) ?? null} items={all.data?.items} onClose={() => setJumpId(null)} />}
          <PickSheet
            open={sheet === "planned"}
            onClose={() => setSheet(null)}
            title="¿Dónde lo incluyes?"
            subtitle="En un previsto, un evento o un proyecto. El gasto sigue en su categoría."
            current={(linked === undefined ? item.plannedId ?? null : linked) ?? "__none"}
            options={[
              ...previstos.map((x) => ({ key: x.id, label: x.title, hint: `${x.used > 0 ? (x.amount > 0 ? `Quedan ${eur(x.amount, 0)} de ${eur(x.total, 0)}` : `${eur(x.used, 0)} gastados`) : x.total > 0 ? eur(x.total, 0) : "Sin presupuesto"} · ${longDay(x.date)}` })),
              ...openProjects.map((x) => ({ key: x.id, label: x.title, hint: `Proyecto · ${eur(x.thisMonth, 0)} este mes · ${eur(x.total, 0)} en total` })),
              ...((linked === undefined ? item.plannedId : linked) ? [{ key: "__none", label: "No incluirlo en ninguno" }] : []),
            ]}
            onPick={(k) => void linkPlanned(k === "__none" ? null : k)}
          />
          <PickSheet
            open={sheet === "month"}
            onClose={() => setSheet(null)}
            title="¿En qué mes cuenta este gasto?"
            current={shownMonth}
            options={monthOptions}
            header={debtHeader}
            onPick={(ym) => { if (ym !== shownMonth || debtDraft !== currentDebt) changeMonth(ym, debtDraft); }}
          />
          <PickSheet
            open={sheet === "kind"}
            onClose={() => setSheet(null)}
            title="¿Qué es este movimiento?"
            current={v.kind}
            options={KINDS.map((k) => ({ key: k, label: KIND_LABEL[k], hint: KIND_HINT[k] }))}
            onPick={(kind) => { if (kind !== v.kind) void save({ kind: kind as Kind }, "category", `Ahora es ${KIND_LABEL[kind as Kind]}`); }}
          />
          <TextSheet
            open={sheet === "subcategory"}
            onClose={() => setSheet(null)}
            title="Subcategoría"
            initial={v.subcategory ?? ""}
            placeholder={`Dentro de ${categoryOf(v.category).label}, p. ej. «Agua»`}
            suggestions={subSuggestions}
            onSave={(s) => { if ((s || null) !== v.subcategory) void save({ subcategory: s || null }, "subcategory", s ? "Subcategoría guardada" : "Subcategoría quitada"); }}
          />
          <TextSheet
            open={sheet === "note"}
            onClose={() => setSheet(null)}
            title="Nota"
            initial={v.note ?? ""}
            placeholder="P. ej. «mi parte de la cena de Ana»"
            multiline
            onSave={(s) => { if ((s || null) !== v.note) void save({ note: s || null }, null, s ? "Nota guardada" : "Nota quitada"); }}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}

// ── Gasto previsto: la misma pantalla de detalle, marcada como previsto ─────────────────────────

/**
 * «Incluir gastos» desde un previsto: todos tus gastos con una casilla (marcados, los que ya están en él). Arriba, los
 * más cercanos a su fecha. Se marcan sin prisa: arriba se ve cuántos y cuánto suman, y abajo «Incluir N movimientos»
 * lo guarda todo de una vez. Cerrar sin pulsarlo no cambia nada.
 */
export function IncludeSheet({ open, onClose, planned, intro }: { open: boolean; onClose: (included: number) => void; planned: PlannedItem; intro?: string }) {
  const list = useFinance<List>(open ? "transactions?all=1" : null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<Set<string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const items = list.data?.items ?? [];
  const saved = new Set(items.filter((t) => t.plannedId === planned.id).map((t) => t.id));
  useEffect(() => { if (open) { setQ(""); setSel(null); setErr(null); } }, [open]);
  useEffect(() => { if (open && list.data && sel === null) setSel(new Set(list.data.items.filter((t) => t.plannedId === planned.id).map((t) => t.id))); }, [open, list.data, sel, planned.id]);
  const chosen = sel ?? saved;
  const near = (d: string) => Math.abs(new Date(`${d}T00:00:00Z`).getTime() - new Date(`${planned.date}T00:00:00Z`).getTime()) / 86_400_000;
  const rows = items
    .filter((t) => !t.excluded && !t.declined && t.amount < 0 && t.kind === "gasto")
    .filter((t) => !q.trim() || fold(`${t.alias ?? ""} ${t.counterparty ?? ""} ${t.description} ${Math.abs(t.amount).toFixed(2).replace(".", ",")}`).includes(fold(q.trim())))
    .sort((a, b) => (near(a.date) <= 30 ? 0 : 1) - (near(b.date) <= 30 ? 0 : 1) || b.date.localeCompare(a.date))
    .slice(0, 300);
  const total = items.filter((t) => chosen.has(t.id)).reduce((x, t) => x - t.amount, 0);
  const added = [...chosen].filter((id) => !saved.has(id));
  const removed = [...saved].filter((id) => !chosen.has(id));
  const changes = added.length + removed.length;
  const toggle = (id: string, on: boolean) => setSel((prev) => { const n = new Set(prev ?? saved); if (on) n.add(id); else n.delete(id); return n; });
  const apply = async () => {
    setBusy(true); setErr(null);
    try {
      await Promise.all([
        ...added.map((id) => fapi("transaction/planned", { id, plannedId: planned.id })),
        ...removed.map((id) => fapi("transaction/planned", { id, plannedId: null })),
      ]);
      refreshFinance();
      onClose(chosen.size);
    } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <BottomSheet open={open} onClose={() => onClose(saved.size)} title="Incluir gastos" subtitle={intro ?? planned.title} tall>
      <p className="amount mx-5 mb-2 shrink-0 text-sm text-slate-600">
        {chosen.size ? `${chosen.size === 1 ? "1 gasto" : `${chosen.size} gastos`} · ${eur(total, 2)}` : "Ningún gasto marcado"}
      </p>
      <label className="mx-5 mb-2 flex shrink-0 items-center gap-2 rounded-xl bg-slate-100 px-3 py-2.5">
        <Search className="h-4 w-4 shrink-0 text-slate-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar" className="min-w-0 flex-1 bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400" />
      </label>
      <ul className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto overscroll-contain px-5 pb-3">
        {!list.data && <li className="py-8 text-center text-sm text-slate-400"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></li>}
        {rows.map((t) => {
          const on = chosen.has(t.id);
          const elsewhere = !!t.plannedId && t.plannedId !== planned.id;
          return (
            <li key={t.id}>
              <label className="flex cursor-pointer items-center gap-3 py-3">
                <input type="checkbox" checked={on} onChange={(e) => toggle(t.id, e.target.checked)} className="h-5 w-5 shrink-0 accent-blue-600" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] text-slate-900">{t.alias || t.counterparty || t.description}</span>
                  <span className="block truncate text-xs text-slate-500">{longDay(t.date)} · {categoryOf(t.category).label}{elsewhere && <span className="text-blue-700"> · en «{t.plannedTitle ?? "otro previsto"}»</span>}</span>
                </span>
                <span className={`amount shrink-0 text-sm font-semibold tabular-nums ${t.amount > 0 ? "text-emerald-700" : "text-slate-900"}`}>{t.amount > 0 ? `+${eur(t.amount, 2)}` : eur(-t.amount, 2)}</span>
              </label>
            </li>
          );
        })}
        {list.data && !rows.length && <li className="py-8 text-center text-sm text-slate-400">Sin resultados.</li>}
      </ul>
      {changes > 0 && (
        <div className="shrink-0 border-t border-slate-100 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
          {err && <p className="mb-2 text-sm text-red-600">{err}</p>}
          <button type="button" onClick={() => void apply()} disabled={busy}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-[#3478f6] text-[15px] font-semibold text-white disabled:opacity-60">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {removed.length && !added.length ? `Quitar ${removed.length === 1 ? "1 movimiento" : `${removed.length} movimientos`}` : added.length && !removed.length ? `Incluir ${added.length === 1 ? "1 movimiento" : `${added.length} movimientos`}` : "Guardar cambios"}
          </button>
        </div>
      )}
    </BottomSheet>
  );
}

/** Un previsto con gastos incluidos: un evento (la comida de empresa) y lo que se gastó en él. */
export type PlannedEvent = { id: string; title: string; date: string; category: string; total: number; used: number; left: number; closed?: boolean; txs: { id: string; title: string; date: string; amount: number; category: string }[] };

export type PlannedItem = { id: string; title: string; amount: number; date: string; category: string; total?: number; used?: number };
/** Para editar un previsto se usa su importe entero, no lo que queda tras los cargos enlazados. */
const whole = (p: PlannedItem | null): PlannedItem | null => (p ? { id: p.id, title: p.title, amount: p.total ?? p.amount, date: p.date, category: p.category } : null);

/**
 * Detalle de un gasto previsto (aún sin pagar): la misma pantalla que un movimiento, con la marca «Previsto, sin
 * pagar» en azul. Se cambian el nombre, el importe, la fecha y la categoría (se guarda al momento, con «Deshacer»)
 * y se puede borrar. Al llegar el cargo del banco se enlazará con él (fase 4).
 */
export function PlannedDetailSheet({ item, onClose, onDelete }: { item: PlannedItem | null; onClose: () => void; onDelete: (p: PlannedItem) => void }) {
  const [v, setV] = useState<PlannedItem | null>(whole(item));
  const [including, setIncluding] = useState(false);
  // Tocar un gasto de la lista abre su detalle encima.
  const [jumpId, setJumpId] = useState<string | null>(null);
  const all = useFinance<List>(jumpId ? "transactions?all=1" : null);
  // Lo incluido, siempre al día (se recarga al marcar gastos en «Incluir gastos»).
  const fresh = useFinance<{ planned?: PlannedItem[]; events?: PlannedEvent[] }>("plan").data;
  const ev = fresh?.events?.find((e) => e.id === item?.id) ?? null;
  const left = fresh ? (fresh.planned?.find((p) => p.id === item?.id)?.amount ?? 0) : item?.amount ?? 0;
  const [sheet, setSheet] = useState<null | "category" | "amount" | "date">(null);
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState("");
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [dateDraft, setDateDraft] = useState("");
  useEffect(() => { setV(whole(item)); setSheet(null); setEditingName(false); setToast(null); setErr(null); setConfirmDelete(false); }, [item?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!toast) return; const t = window.setTimeout(() => setToast(null), 5000); return () => window.clearTimeout(t); }, [toast]);
  if (!item || !v) return null;

  const save = async (patch: Partial<PlannedItem>, text: string) => {
    const prev = v;
    const next = { ...v, ...patch };
    setV(next); setErr(null);
    try {
      await fapi("planned/update", next);
      refreshFinance();
      setToast({ text, undo: () => { setToast(null); setV(prev); void fapi("planned/update", prev).then(refreshFinance); } });
    } catch (e) {
      setV(prev);
      setErr(errorText(e));
    }
  };
  const saveName = () => {
    setEditingName(false);
    const t = name.trim().slice(0, 80);
    if (t && t !== v.title) void save({ title: t }, "Nombre cambiado");
  };

  return (
    <Sheet open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="right" showCloseButton={false} className="gap-0 bg-white p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md">
        <div className="relative flex h-full min-h-0 flex-col pt-[env(safe-area-inset-top)]">
          <SheetTitle className="sr-only">{v.title}</SheetTitle>
          <div className="flex h-14 shrink-0 items-center gap-2 px-2">
            <button type="button" onClick={onClose} aria-label="Volver" className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-700 active:bg-slate-100">
              <ArrowLeft className="h-5 w-5" />
            </button>
            <span className="ml-auto mr-3 inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
              <CalendarClock className="h-3.5 w-3.5" /> {ev ? "Evento" : "Previsto, sin pagar"}
            </span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-20">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[13px] bg-blue-50 text-blue-600" aria-hidden="true"><CalendarClock className="h-5 w-5" /></span>
              <span className="min-w-0 flex-1">
                {ev ? <>
                  <span className="block truncate text-sm font-medium text-slate-800">Gastado en total</span>
                  <span className="block text-xs text-slate-400">{ev.txs.length === 1 ? "1 gasto" : `${ev.txs.length} gastos`}{v.amount > 0 ? ` · presupuesto ${eur(v.amount, 0)}` : ""}</span>
                </> : <>
                  <span className="block truncate text-sm font-medium text-slate-800">Gasto previsto</span>
                  <span className="block text-xs text-slate-400">Se enlazará con el cargo cuando llegue</span>
                </>}
              </span>
              {ev ? (
                <span className="amount shrink-0 text-3xl font-semibold tabular-nums tracking-tight text-slate-900">{eur(ev.used, 2)}</span>
              ) : (
                <button type="button" onClick={() => setSheet("amount")} aria-label="Cambiar el importe" className="shrink-0 text-3xl font-semibold tabular-nums tracking-tight text-blue-700 active:opacity-70">
                  {eur(-v.amount, 2)}
                </button>
              )}
            </div>
            {editingName ? (
              <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onBlur={saveName}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setEditingName(false); }}
                maxLength={80} aria-label="Nombre del previsto"
                className="mt-5 w-full rounded-xl border border-blue-300 px-2 py-1 text-2xl font-semibold text-slate-900 outline-none ring-2 ring-blue-100" />
            ) : (
              <button type="button" onClick={() => { setName(v.title); setEditingName(true); }} className="group mt-5 flex max-w-full items-center gap-2 text-left" aria-label="Cambiar el nombre">
                <span className="min-w-0 break-words text-2xl font-semibold text-slate-900">{v.title}</span>
                <Pencil className="h-4 w-4 shrink-0 text-slate-300 group-active:text-blue-600" />
              </button>
            )}
            <SheetDescription className="mt-1 text-sm text-blue-700">Previsto para el {longDay(v.date)}</SheetDescription>
            {ev && v.amount > 0 && (
              <p className={`amount mt-1 text-sm ${ev.used > v.amount + 0.005 ? "text-amber-700" : "text-slate-600"}`}>
                {ev.used > v.amount + 0.005 ? `${eur(ev.used - v.amount, 2)} más de lo presupuestado (${eur(v.amount, 0)})` : `Quedan ${eur(Math.max(0, v.amount - ev.used), 2)} de ${eur(v.amount, 0)}`}
              </p>
            )}

            <ul className="mt-5 divide-y divide-slate-100 border-y border-slate-100">
              <Row onClick={() => setSheet("category")}>
                <CategoryIcon category={v.category} />
                <span className="min-w-0 flex-1 text-[15px] text-slate-800">{categoryOf(v.category).label}</span>
              </Row>
              <Row onClick={() => { setDateDraft(v.date); setSheet("date"); }}>
                <span className="w-9 shrink-0 text-center text-xs text-slate-400">Fecha</span>
                <span className="min-w-0 flex-1 text-[15px] text-slate-800">{longDay(v.date)}</span>
              </Row>
              <Row onClick={() => setSheet("amount")}>
                <span className="w-9 shrink-0 text-center text-xs text-slate-400">{ev ? "Presup." : "Importe"}</span>
                <span className="amount min-w-0 flex-1 text-[15px] tabular-nums text-slate-800">{v.amount > 0 ? eur(v.amount, 2) : "Sin presupuesto"}</span>
              </Row>
            </ul>
            {ev && (
              <>
                <p className="mt-5 text-sm font-medium text-slate-500">Lo que se gastó</p>
                <ul className="mt-1 divide-y divide-slate-100">
                  {ev.txs.map((t) => (
                    <li key={t.id}><button type="button" onClick={() => setJumpId(t.id)} className="flex w-full items-center gap-3 py-2.5 text-left active:bg-slate-50">
                      <CategoryIcon category={t.category} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] text-slate-900">{t.title}</span>
                        <span className="block truncate text-xs text-slate-500">{longDay(t.date)} · {categoryOf(t.category).label}</span>
                      </span>
                      <span className={`amount shrink-0 text-sm font-semibold tabular-nums ${t.amount < 0 ? "text-emerald-700" : "text-slate-900"}`}>{t.amount < 0 ? `−${eur(-t.amount, 2)}` : eur(t.amount, 2)}</span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
                    </button></li>
                  ))}
                </ul>
              </>
            )}
            <button type="button" onClick={() => setIncluding(true)} className="mt-4 inline-flex items-center gap-1.5 py-1 text-sm font-semibold text-blue-700">
              <Plus className="h-4 w-4" />Incluir gastos
            </button>
            {err && <p className="mt-4 text-sm text-red-600">{err}</p>}
            {/* Un evento se cierra cuando ya terminó: deja de ser previsto y de ofrecerse en «Incluir en…». */}
            {ev && (
              <button type="button" onClick={() => { void fapi("planned/close", { id: v.id, closed: !ev.closed }).then(() => { refreshFinance(); setToast({ text: ev.closed ? "Evento reabierto" : "Evento cerrado" }); }).catch((e) => setErr(errorText(e))); }}
                className="mt-6 w-full rounded-xl bg-slate-100 py-3 text-sm font-semibold text-slate-700 active:bg-slate-200">
                {ev.closed ? "Reabrir evento" : "Cerrar evento"}
              </button>
            )}
            <button type="button" onClick={() => (confirmDelete ? onDelete(v) : setConfirmDelete(true))}
              className={`mt-6 w-full rounded-xl py-3 text-sm font-semibold ${confirmDelete ? "bg-red-600 text-white" : "text-red-600 active:bg-red-50"}`}>
              {confirmDelete ? "Sí, borrar este previsto" : "Borrar previsto"}
            </button>
          </div>

          {toast && (
            <div role="status" className="absolute inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] flex items-center gap-3 rounded-xl bg-slate-900 px-4 py-3 text-sm text-white shadow-lg">
              <span className="min-w-0 flex-1">{toast.text}</span>
              {toast.undo && <button type="button" onClick={toast.undo} className="shrink-0 font-semibold text-blue-300">Deshacer</button>}
            </div>
          )}

          <BottomSheet open={sheet === "category"} onClose={() => setSheet(null)} title="Selecciona una categoría" subtitle={v.title} tall>
            <CategoryPicker current={v.category} kind="gasto" movement={{ description: v.title, counterparty: null, amount: -v.amount }}
              onPick={(c) => { setSheet(null); if (c.key !== v.category) void save({ category: c.key }, `Ahora es ${c.label}`); }} />
          </BottomSheet>
          <IncludeSheet open={including} onClose={() => setIncluding(false)} planned={v} />
          {jumpId && <MovementDetailSheet item={all.data?.items.find((t) => t.id === jumpId) ?? null} items={all.data?.items} onClose={() => setJumpId(null)} />}
          <TextSheet open={sheet === "amount"} onClose={() => setSheet(null)} title="Importe" initial={String(v.amount).replace(".", ",")} placeholder="0,00"
            onSave={(raw) => {
              const t = raw.trim().replace(/\s|€/g, "");
              const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
              if (Number.isFinite(n) && n > 0 && n !== v.amount) void save({ amount: Math.round(n * 100) / 100 }, "Importe cambiado");
            }} />
          <BottomSheet open={sheet === "date"} onClose={() => setSheet(null)} title="Fecha" subtitle={v.title}>
            <div className="space-y-3 px-5 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <input type="date" value={dateDraft} onChange={(e) => setDateDraft(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-3 text-base text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" />
              <button type="button" onClick={() => { setSheet(null); if (dateDraft && dateDraft !== v.date) void save({ date: dateDraft }, `Ahora es el ${longDay(dateDraft)}`); }}
                className="w-full rounded-xl bg-blue-600 py-3 text-sm font-semibold text-white active:bg-blue-700">Guardar</button>
            </div>
          </BottomSheet>
        </div>
      </SheetContent>
    </Sheet>
  );
}
