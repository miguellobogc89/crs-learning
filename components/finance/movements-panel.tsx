"use client";
// Movimientos: los del periodo elegido (el mismo de Inicio), con su significado (gasto, interna, ahorro…) y su
// categoría. Se buscan, filtran, agrupan y ordenan con la cabecera común; se cambian de uno en uno o varios a la
// vez, y al corregir se puede aplicar a los parecidos: la app crea una regla y aprende.
import { useSearchParams } from "next/navigation";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowDownUp, ArrowLeftRight, Check as CheckIcon, CheckSquare2, ChevronDown, ListFilter, Loader2, RefreshCw, Search, SlidersHorizontal, X } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { CategoryIcon } from "./category-icon";
import type { listTransactions } from "@/lib/finance/service";
import { SELECTABLE_CATEGORIES, KINDS, KIND_LABEL, categoryOf, type Kind } from "@/lib/finance/categories";
import { eur, panel, th } from "@/components/trading/format";
import { ErrorNote } from "@/components/trading/ui";
import { useResolveLogos } from "./merchant-logo";
import { MovementDetailSheet } from "./movement-detail";
import { PlannedList } from "./planned";
import { Amount, CategoryPill, MovementRowButton, categoriesFor, isReview, label, type Item, type List } from "./movement-edit";
import { SkeletonList } from "@/components/trading/skeletons";
import { errorText, fapi, refreshFinance, shortDay, useFinance } from "./api";
import { requestClassify } from "./shell";
import { AccountChips, AccountDropdown, PeriodPicker } from "./period";
import { TableToolbar, type ToolbarSort } from "@/components/ui/table-toolbar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

// ---------------------------------------------------------------------------------------------------------
// Movimientos: cabecera común (buscar, periodo, filtrar, agrupar, ordenar), cuentas, tabla agrupada con
// subtotales y selección para cambiar varios a la vez.
// ---------------------------------------------------------------------------------------------------------
type Group = "none" | "bucket" | "category" | "kind" | "account";
type Status = "all" | "revisar" | "usuario" | "extra" | "debe";
type Sort = NonNullable<ToolbarSort>;

const SORTS: { label: string; value: Sort }[] = [
  { label: "Más recientes", value: { key: "date", dir: -1 } },
  { label: "Más antiguos", value: { key: "date", dir: 1 } },
  { label: "Mayor importe", value: { key: "abs", dir: -1 } },
  { label: "Mayor gasto", value: { key: "amount", dir: 1 } },
  { label: "Mayor ingreso", value: { key: "amount", dir: -1 } },
  { label: "Concepto A-Z", value: { key: "text", dir: 1 } },
];
const GROUPS: { value: Group; label: string }[] = [
  { value: "none", label: "Sin agrupar" },
  { value: "bucket", label: "Ciclo o mes" },
  { value: "category", label: "Categoría" },
  { value: "kind", label: "Tipo" },
  { value: "account", label: "Cuenta" },
];
const PAGE = 150;
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
/** Ingresos, gastos y neto de unas filas (sin movimientos entre cuentas ni cuentas excluidas). */
function sums(rows: Item[]) {
  let income = 0, expenses = 0, saved = 0;
  for (const t of rows) {
    if (t.excluded) continue;
    if (t.kind === "ingreso" || t.kind === "regalo") income += t.amount;
    else if (t.kind === "gasto" || t.kind === "devolucion") expenses -= t.amount;
    else if (t.kind === "ahorro") saved -= t.amount;
  }
  return { income, expenses, saved, net: income - expenses };
}

function readLocal<T>(key: string, fallback: T): T {
  try {
    const v = window.localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeLocal(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Sin almacenamiento: vale para esta visita.
  }
}

/** Cambio rápido desde la propia fila: tipo o categoría con un toque. */
function QuickEdit({ t, onMore, onDone }: { t: Item; onMore: () => void; onDone: (msg: string) => void }) {
  const apply = async (patch: { kind?: Kind; category?: string }) => {
    try {
      await fapi("transactions/bulk", { ids: [t.id], ...patch });
      onDone("Movimiento actualizado");
      refreshFinance();
    } catch (e) {
      onDone(errorText(e));
    }
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 rounded-full hover:opacity-80" aria-label="Cambiar tipo o categoría">
          <CategoryPill t={t} />
          <ChevronDown className="h-3 w-3 text-slate-400" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-[60vh] w-60 overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuLabel className="text-caption text-muted-foreground">Tipo</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={t.kind} onValueChange={(v) => void apply({ kind: v as Kind })}>
          {KINDS.map((k) => <DropdownMenuRadioItem key={k} value={k}>{KIND_LABEL[k]}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
        {categoriesFor(t.kind).length > 1 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-caption text-muted-foreground">Categoría</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={t.category} onValueChange={(v) => void apply({ category: v })}>
              {categoriesFor(t.kind).map((c) => <DropdownMenuRadioItem key={c.key} value={c.key}>{c.label}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onMore}><ListFilter className="mr-2 h-4 w-4" />Más opciones y aplicar a parecidos…</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Barra de la selección: cambiar tipo, categoría o extraordinario de todos a la vez. */
function BulkBar({ ids, onClear, onDone }: { ids: string[]; onClear: () => void; onDone: (msg: string) => void }) {
  const [similar, setSimilar] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async (patch: { kind?: Kind; category?: string; extraordinary?: boolean }) => {
    setBusy(true);
    try {
      const r = await fapi<{ changed: number; similar: number }>("transactions/bulk", { ids, ...patch, applyToSimilar: similar });
      onDone(`${r.changed} ${r.changed === 1 ? "movimiento cambiado" : "movimientos cambiados"}${r.similar ? ` y ${r.similar} parecidos` : ""}`);
      onClear();
      refreshFinance();
    } catch (e) {
      onDone(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const btn = "inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-white hover:bg-white/10 disabled:opacity-50";
  return (
    <div className="sticky bottom-0 z-20 flex flex-wrap items-center gap-1 border-t border-slate-800 bg-slate-900 px-3 py-2 text-sm text-white">
      <span className="mr-2 font-semibold tabular-nums">{ids.length} {ids.length === 1 ? "seleccionado" : "seleccionados"}</span>
      {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
      <DropdownMenu>
        <DropdownMenuTrigger asChild><button type="button" disabled={busy} className={btn}>Tipo <ChevronDown className="h-3.5 w-3.5" /></button></DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          {KINDS.map((k) => <DropdownMenuItem key={k} onSelect={() => void run({ kind: k })}>{KIND_LABEL[k]}</DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><button type="button" disabled={busy} className={btn}>Categoría <ChevronDown className="h-3.5 w-3.5" /></button></DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-[60vh] w-60 overflow-y-auto">
          <DropdownMenuLabel className="text-caption text-muted-foreground">Gastos</DropdownMenuLabel>
          {categoriesFor("gasto").map((c) => <DropdownMenuItem key={c.key} onSelect={() => void run({ category: c.key })}>{c.label}</DropdownMenuItem>)}
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-caption text-muted-foreground">Ingresos</DropdownMenuLabel>
          {categoriesFor("ingreso").map((c) => <DropdownMenuItem key={c.key} onSelect={() => void run({ category: c.key })}>{c.label}</DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><button type="button" disabled={busy} className={btn}>Extraordinario <ChevronDown className="h-3.5 w-3.5" /></button></DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          <DropdownMenuItem onSelect={() => void run({ extraordinary: true })}>Marcar como extraordinarios</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void run({ extraordinary: false })}>Quitar la marca</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <label className="ml-1 inline-flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-slate-200 hover:bg-white/10" title="Crea una regla por cada comercio y la aplica a los demás movimientos suyos y a los que lleguen">
        <input type="checkbox" checked={similar} onChange={(e) => setSimilar(e.target.checked)} className="h-4 w-4 rounded border-slate-500" />
        y a los parecidos
      </label>
      <button type="button" onClick={onClear} className="ml-auto inline-flex h-9 w-9 items-center justify-center rounded-lg hover:bg-white/10" aria-label="Quitar la selección"><X className="h-4 w-4" /></button>
    </div>
  );
}

function Check({ checked, partial = false, onChange, label: aria }: { checked: boolean; partial?: boolean; onChange: () => void; label: string }) {
  return (
    <input
      type="checkbox"
      aria-label={aria}
      checked={checked}
      ref={(el) => {
        if (el) el.indeterminate = partial && !checked;
      }}
      onClick={(e) => e.stopPropagation()}
      onChange={onChange}
      className="h-4 w-4 cursor-pointer rounded border-slate-300 align-middle"
    />
  );
}

export function MovementsPanel() {
  useResolveLogos();
  const params = useSearchParams();
  const [q, setQ] = useState("");
  // Filtros de varios valores (en el móvil se pueden marcar varios; en el ordenador, uno): vacío = todos.
  const [kinds, setKinds] = useState<string[]>([]);
  const [cats, setCats] = useState<string[]>(params.get("categoria") ? [params.get("categoria") as string] : []);
  // Eventos: ids de los previstos; «__any» = cualquier evento.
  const [events, setEvents] = useState<string[]>([]);
  const kind = kinds.length === 1 ? kinds[0] : "all";
  const category = cats.length === 1 ? cats[0] : "all";
  const setKind = (v: string) => setKinds(v === "all" ? [] : [v]);
  const setCategory = (v: string) => setCats(v === "all" ? [] : [v]);
  const [sheet, setSheet] = useState<null | "filters" | "sort" | "cats">(null);
  const [status, setStatus] = useState<Status>(params.get("revisar") === "1" ? "revisar" : "all");
  // «Por revisar» mira todo el historial (no solo el periodo elegido): es lo que cuenta el aviso de Inicio.
  const { data, error, loading } = useFinance<List>(status === "revisar" ? "transactions?all=1" : "transactions");
  const [group, setGroup] = useState<Group>("none");
  const [sort, setSort] = useState<Sort>(SORTS[0].value);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectionMode, setSelectionMode] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [shown, setShown] = useState(PAGE);
  // Detalle a pantalla completa (capa sobre la lista): por id, para mostrar siempre los datos al día.
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [reclassifying, setReclassifying] = useState(false);

  // Agrupación y orden: se recuerdan en este navegador.
  useEffect(() => {
    setGroup(readLocal<Group>("crs-finance:mov-group", "bucket"));
    setSort(readLocal<Sort>("crs-finance:mov-sort", SORTS[0].value));
  }, []);
  useEffect(() => writeLocal("crs-finance:mov-group", group), [group]);
  useEffect(() => writeLocal("crs-finance:mov-sort", sort), [sort]);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(t);
  }, [toast]);
  useEffect(() => setShown(PAGE), [q, kinds, cats, events, status, group, sort, data?.from, data?.to]);

  const rows = useMemo(() => {
    if (!data) return [];
    const needle = fold(q.trim());
    // Traspasos entre tus cuentas: se ven una sola vez (la mitad que sale; si no está, la que entra), en gris y con
    // «De Santander a Revolut». No cuentan como gasto ni como ingreso.
    const byId = new Map(data.items.map((t) => [t.id, t]));
    const halves = new Map<string, Item[]>();
    for (const t of data.items) if (t.kind === "interna" && t.transferPairId) (halves.get(t.transferPairId) ?? halves.set(t.transferPairId, []).get(t.transferPairId)!).push(t);
    // Las mitades sin pareja guardada se emparejan aquí: misma cantidad con signo contrario, en otra cuenta, a 3 días
    // como mucho (la recarga de Revolut y su cargo en Santander).
    const loose = new Map<string, Item>();
    const single = data.items.filter((t) => t.kind === "interna" && !t.transferPairId);
    const used = new Set<string>();
    const dayDiff = (a: string, b: string) => Math.abs(new Date(`${a}T00:00:00Z`).getTime() - new Date(`${b}T00:00:00Z`).getTime()) / 86_400_000;
    for (const t of single) {
      if (t.amount >= 0 || used.has(t.id)) continue;
      const m = single.find((x) => !used.has(x.id) && x.id !== t.id && x.amount > 0 && x.accountId !== t.accountId && Math.abs(x.amount + t.amount) < 0.005 && dayDiff(x.date, t.date) <= 3);
      if (m) { used.add(t.id); used.add(m.id); loose.set(t.id, m); loose.set(m.id, t); }
    }
    const transfer = (t: Item): Item | null => {
      if (t.kind !== "interna" || t.declined) return t;
      const pair = t.transferPairId ? (halves.get(t.transferPairId) ?? []).filter((x) => x.id !== t.id) : [];
      const other = pair[0] ?? (t.transferPairId ? byId.get(t.transferPairId) : undefined) ?? loose.get(t.id);
      if (other && other.kind === "interna") {
        // Solo una de las dos mitades: la que sale (o, si las dos entran o salen, la primera por id).
        const keep = t.amount < 0 && other.amount >= 0 ? true : t.amount >= 0 && other.amount < 0 ? false : t.id < other.id;
        if (!keep) return null;
        const from = t.amount < 0 ? t : other, to = t.amount < 0 ? other : t;
        return { ...t, alias: `De ${from.account} a ${to.account}` };
      }
      return { ...t, alias: t.amount < 0 ? `De ${t.account} a otra cuenta tuya` : `A ${t.account} desde otra cuenta tuya` };
    };
    const out = data.items.map((t) => (!kinds.length || kinds.includes("interna") ? transfer(t) : t)).filter((t): t is Item => !!t).filter((t) =>
      (!kinds.length || (kinds.includes(t.kind) && !t.declined)) &&
      (!cats.length || cats.includes(t.category)) &&
      (!events.length || (!!t.plannedId && (events.includes("__any") || events.includes(t.plannedId)))) &&
      (status === "all" || (status === "revisar" ? isReview(t) : status === "usuario" ? t.source === "usuario" : status === "debe" ? (t.owed?.pending ?? 0) > 0 : t.extraordinary)) &&
      (!needle || fold(`${t.description} ${t.counterparty ?? ""} ${t.alias ?? ""} ${t.subcategory ?? ""} ${t.note ?? ""} ${t.account} ${Math.abs(t.amount).toFixed(2).replace(".", ",")}`).includes(needle)));
    const v = (t: Item): string | number => (sort.key === "date" ? t.date : sort.key === "abs" ? Math.abs(t.amount) : sort.key === "amount" ? t.amount : fold(label(t)));
    return [...out].sort((a, b) => {
      const x = v(a), y = v(b);
      const c = typeof x === "string" && typeof y === "string" ? x.localeCompare(y, "es") : (x as number) - (y as number);
      return c === 0 ? b.date.localeCompare(a.date) : c * sort.dir;
    });
  }, [data, q, kinds, cats, events, status, sort]);

  const groups = useMemo(() => {
    if (group === "none") return [{ key: "all", title: "", rows }];
    const keyOf = (t: Item) => (group === "bucket" ? t.bucket : group === "category" ? t.category : group === "kind" ? t.kind : t.accountId);
    const titleOf = (k: string, t: Item) =>
      group === "bucket" ? data?.bucketLabels[k] ?? k : group === "category" ? categoryOf(k).label : group === "kind" ? KIND_LABEL[k as Kind] : t.account;
    const map = new Map<string, { key: string; title: string; rows: Item[] }>();
    for (const t of rows) {
      const k = keyOf(t);
      if (!map.has(k)) map.set(k, { key: k, title: titleOf(k, t), rows: [] });
      map.get(k)!.rows.push(t);
    }
    const list = [...map.values()];
    if (group === "bucket") list.sort((a, b) => (sort.key === "date" && sort.dir === 1 ? a.key.localeCompare(b.key) : b.key.localeCompare(a.key)));
    else if (group === "kind") list.sort((a, b) => KINDS.indexOf(a.key as Kind) - KINDS.indexOf(b.key as Kind));
    else if (group === "category") list.sort((a, b) => Math.abs(sums(b.rows).expenses) - Math.abs(sums(a.rows).expenses) || b.rows.length - a.rows.length);
    else list.sort((a, b) => a.title.localeCompare(b.title, "es"));
    return list;
  }, [rows, group, sort, data]);

  const total = useMemo(() => sums(rows), [rows]);
  const allIds = rows.map((t) => t.id);
  const allSelected = allIds.length > 0 && allIds.every((id) => selected.has(id));
  const toggle = (ids: string[], on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  // Al cambiar los datos o los filtros, la selección se queda solo con lo que sigue a la vista.
  useEffect(() => {
    setSelected((prev) => {
      const visible = new Set(rows.map((t) => t.id));
      const next = new Set([...prev].filter((id) => visible.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [rows]);

  const reclassify = async () => {
    setReclassifying(true);
    try {
      await fapi("reclassify", {});
      refreshFinance();
      requestClassify();
    } finally {
      setReclassifying(false);
    }
  };

  // Filas a pintar: por páginas de 150 (los grupos plegados no cuentan).
  let budget = shown;
  const painted = groups.map((g) => {
    const open = !collapsed.has(g.key);
    const take = open ? g.rows.slice(0, Math.max(0, budget)) : [];
    budget -= take.length;
    return { ...g, open, visible: take };
  });
  const hiddenCount = groups.reduce((s, g) => s + (collapsed.has(g.key) ? 0 : g.rows.length), 0) - (shown - Math.max(0, budget));
  const filters = kinds.length + cats.length + events.length + Number(status !== "all");
  const clearFilters = () => { setStatus("all"); setKinds([]); setCats([]); setEvents([]); };
  // Eventos con movimientos en lo que se ve (para el filtro «Eventos»).
  const eventList = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of data?.items ?? []) if (t.plannedId && t.plannedTitle) m.set(t.plannedId, t.plannedTitle);
    return [...m].map(([id, title]) => ({ id, title })).sort((a, b) => a.title.localeCompare(b.title, "es"));
  }, [data]);
  const toggleIn = (xs: string[], v: string) => (xs.includes(v) ? xs.filter((x) => x !== v) : [...xs, v]);
  const STATUS_LABEL: Record<Exclude<Status, "all">, string> = { revisar: "Por revisar", debe: "Te deben", extra: "Extraordinarios", usuario: "Corregidos por mí" };
  // Chips de lo que está filtrado (se quitan de un toque).
  const chips: { key: string; label: string; off: () => void }[] = [
    ...(status !== "all" ? [{ key: "s", label: STATUS_LABEL[status], off: () => setStatus("all") }] : []),
    ...kinds.map((k) => ({ key: `k:${k}`, label: KIND_LABEL[k as Kind] ?? k, off: () => setKinds((x) => x.filter((y) => y !== k)) })),
    ...cats.map((c) => ({ key: `c:${c}`, label: categoryOf(c).label, off: () => setCats((x) => x.filter((y) => y !== c)) })),
    ...events.map((e) => ({ key: `e:${e}`, label: e === "__any" ? "En un evento o proyecto" : eventList.find((x) => x.id === e)?.title ?? "Evento", off: () => setEvents((x) => x.filter((y) => y !== e)) })),
  ];

  const rowCells = (t: Item) => (
    <>
      <td className="w-10 px-3 py-2.5"><Check checked={selected.has(t.id)} onChange={() => toggle([t.id], !selected.has(t.id))} label="Seleccionar" /></td>
      <td className="whitespace-nowrap px-3 py-2.5 text-slate-500">{shortDay(t.date)}</td>
      <td className="max-w-[28rem] px-3 py-2.5">
        <span className="flex items-center gap-1.5">
          {t.kind === "interna" && !t.declined && <ArrowLeftRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
          {t.extraordinary && <span className="shrink-0 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700">Extra</span>}
          {t.declined
            ? <span className="truncate font-medium text-slate-400 line-through" title={t.description}>{t.description}</span>
            : <span className="truncate font-medium text-slate-900" title={t.description}>{label(t)}</span>}
          {t.declined && <span className="shrink-0 text-xs text-slate-500">Rechazado</span>}
          {t.plannedTitle && <span className="shrink-0 text-xs font-medium text-indigo-700">{t.plannedTitle}</span>}
          {t.pending && <span className="shrink-0 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">Retenido</span>}
        </span>
        {t.note ? <span className="block truncate text-xs text-slate-500">{t.note}</span> : (t.alias || t.counterparty) ? <span className="block truncate text-xs text-slate-400">{t.description}</span> : null}
      </td>
      <td className="whitespace-nowrap px-3 py-2.5">
        <QuickEdit t={t} onMore={() => setViewingId(t.id)} onDone={setToast} />
        {t.subcategory && <span className="ml-1 text-xs text-slate-500">· {t.subcategory}</span>}
        {isReview(t) && <span className="ml-1.5 text-xs text-amber-700">revisar</span>}
      </td>
      <td className="whitespace-nowrap px-3 py-2.5 text-slate-500">{t.account}</td>
      <td className="whitespace-nowrap px-3 py-2.5 text-right"><Amount t={t} /></td>
    </>
  );

  const groupHeader = (g: (typeof painted)[number], mobile: boolean) => {
    const s = sums(g.rows);
    const ids = g.rows.map((t) => t.id);
    const all = ids.every((id) => selected.has(id));
    const some = ids.some((id) => selected.has(id));
    const flip = () => setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(g.key)) next.delete(g.key);
      else next.add(g.key);
      return next;
    });
    const body = (
      <div className="flex items-center gap-3">
        {(!mobile || selectionMode) && <Check checked={all} partial={some} onChange={() => toggle(ids, !all)} label={`Seleccionar ${g.title}`} />}
        <button type="button" onClick={flip} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${g.open ? "" : "-rotate-90"}`} />
          <span className="truncate font-semibold text-slate-900">{g.title}</span>
          <span className="shrink-0 text-xs text-slate-400">{g.rows.length}</span>
        </button>
        <span className="flex shrink-0 items-center gap-3 text-xs tabular-nums">
          {s.income ? <span className="text-emerald-700">+{eur(s.income, 2)}</span> : null}
          {s.expenses ? <span className="text-slate-700">−{eur(s.expenses, 2)}</span> : null}
          {!mobile && s.income && s.expenses ? <b className={s.net >= 0 ? "text-emerald-700" : "text-red-700"}>{eur(s.net, 2)}</b> : null}
        </span>
      </div>
    );
    return mobile ? (
      <li key={`h:${g.key}`} className="sticky top-0 z-10 bg-slate-50 px-4 py-2 text-sm">{body}</li>
    ) : (
      <tr key={`h:${g.key}`} className="bg-slate-50/80">
        <td colSpan={6} className="px-3 py-2 text-sm">{body}</td>
      </tr>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Móvil: buscador siempre a la vista, filtros y ordenar (hojas desde abajo) y los filtros activos en chips. */}
      <div className="mb-2 flex shrink-0 items-center gap-1.5 md:hidden" role="toolbar" aria-label="Buscar y filtrar movimientos">
        <div className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-full bg-slate-100 px-3.5">
          <Search className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar movimientos" aria-label="Buscar movimientos"
            className="h-10 min-w-0 flex-1 bg-transparent text-[15px] text-slate-900 outline-none placeholder:text-slate-400 [&::-webkit-search-cancel-button]:hidden" />
          {q && <button type="button" onClick={() => setQ("")} aria-label="Borrar búsqueda" className="-mr-1 flex h-7 w-7 items-center justify-center rounded-full text-slate-500"><X className="h-4 w-4" /></button>}
        </div>
        <button type="button" onClick={() => setSheet("filters")} aria-label={filters ? `Filtros (${filters})` : "Filtros"} className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-700 active:bg-slate-100">
          <SlidersHorizontal className="h-5 w-5" />
          {filters > 0 && <span className="absolute right-0 top-0 flex h-4 min-w-4 items-center justify-center rounded-full bg-blue-600 px-1 text-[10px] font-semibold text-white">{filters}</span>}
        </button>
        <button type="button" onClick={() => setSheet("sort")} aria-label="Ordenar" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-700 active:bg-slate-100">
          <ArrowDownUp className="h-5 w-5" />
        </button>
      </div>
      {(chips.length > 0 || data) && (
        <div className="-mx-1 mb-2 flex shrink-0 gap-1.5 overflow-x-auto px-1 pb-1 md:hidden [scrollbar-width:none]">
          {data && <span className="flex h-8 shrink-0 items-center rounded-full bg-slate-50 px-3 text-[13px] text-slate-600">{data.label}</span>}
          {chips.map((c) => (
            <button key={c.key} type="button" onClick={c.off} className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-blue-50 pl-3 pr-2 text-[13px] font-medium text-blue-700">
              {c.label}<X className="h-3.5 w-3.5" aria-label="Quitar" />
            </button>
          ))}
        </div>
      )}
      <Sheet open={sheet === "filters"} onOpenChange={(o) => setSheet(o ? "filters" : null)}>
        <SheetContent side="bottom" className="mx-auto flex max-h-[88dvh] w-full max-w-xl flex-col gap-0 rounded-t-3xl p-0">
          <div className="flex items-center justify-between px-5 pb-2 pt-5">
            <SheetTitle>Filtros</SheetTitle>
            {filters > 0 && <button type="button" onClick={clearFilters} className="text-sm font-medium text-blue-700">Limpiar</button>}
          </div>
          <SheetDescription className="sr-only">Elige qué movimientos ver</SheetDescription>
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pb-4">
            {data && (
              <FilterSection title="Periodo"><PeriodPicker view={data.view} label={data.label} /></FilterSection>
            )}
            {data && data.accounts.filter((a) => a.included).length > 1 && (
              <FilterSection title="Cuentas"><AccountChips accounts={data.accounts.filter((a) => a.included)} view={data.view} /></FilterSection>
            )}
            <FilterSection title="Tipo">
              {KINDS.map((k) => <Chip key={k} on={kinds.includes(k)} onClick={() => setKinds((x) => toggleIn(x, k))}>{KIND_LABEL[k]}</Chip>)}
            </FilterSection>
            <FilterSection title="Categoría">
              {cats.map((c) => <Chip key={c} on onClick={() => setCats((x) => x.filter((y) => y !== c))}>{categoryOf(c).label}</Chip>)}
              <button type="button" onClick={() => setSheet("cats")} className="flex h-9 items-center rounded-full border border-dashed border-slate-300 px-3.5 text-sm font-medium text-slate-600">
                {cats.length ? "Añadir otra" : "Elegir categorías"}
              </button>
            </FilterSection>
            {eventList.length > 0 && (
              <FilterSection title="Eventos y proyectos">
                <Chip on={events.includes("__any")} onClick={() => setEvents((x) => toggleIn(x, "__any"))}>Cualquiera</Chip>
                {eventList.map((e) => <Chip key={e.id} on={events.includes(e.id)} onClick={() => setEvents((x) => toggleIn(x, e.id))}>{e.title}</Chip>)}
              </FilterSection>
            )}
            <FilterSection title="Estado">
              {(["revisar", "debe", "extra", "usuario"] as const).map((k) => <Chip key={k} on={status === k} onClick={() => setStatus(status === k ? "all" : k)}>{STATUS_LABEL[k]}</Chip>)}
            </FilterSection>
          </div>
          <div className="border-t border-slate-100 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
            <button type="button" onClick={() => setSheet(null)} className="w-full rounded-2xl bg-blue-600 py-3.5 text-[15px] font-semibold text-white active:bg-blue-700">
              Ver {rows.length} {rows.length === 1 ? "movimiento" : "movimientos"}
            </button>
          </div>
        </SheetContent>
      </Sheet>
      <Sheet open={sheet === "cats"} onOpenChange={(o) => setSheet(o ? "cats" : "filters")}>
        <SheetContent side="bottom" className="mx-auto flex max-h-[88dvh] w-full max-w-xl flex-col gap-0 rounded-t-3xl p-0">
          <div className="flex items-center justify-between px-5 pb-2 pt-5">
            <SheetTitle>Categorías</SheetTitle>
            <button type="button" onClick={() => setSheet("filters")} className="text-sm font-semibold text-blue-700">Listo</button>
          </div>
          <SheetDescription className="sr-only">Marca las categorías que quieres ver</SheetDescription>
          <ul className="min-h-0 flex-1 overflow-y-auto px-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {SELECTABLE_CATEGORIES.map((c) => {
              const on = cats.includes(c.key);
              return (
                <li key={c.key}>
                  <button type="button" onClick={() => setCats((x) => toggleIn(x, c.key))} aria-pressed={on} className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left active:bg-slate-50">
                    <CategoryIcon category={c.key} size="sm" variant="glossy" />
                    <span className="min-w-0 flex-1 truncate text-[15px] text-slate-900">{c.label}</span>
                    {on && <CheckIcon className="h-5 w-5 shrink-0 text-blue-600" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </SheetContent>
      </Sheet>
      <Sheet open={sheet === "sort"} onOpenChange={(o) => setSheet(o ? "sort" : null)}>
        <SheetContent side="bottom" className="mx-auto w-full max-w-xl gap-0 rounded-t-3xl px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-5">
          <SheetTitle className="px-2">Ordenar</SheetTitle>
          <SheetDescription className="sr-only">Cómo ordenar y agrupar los movimientos</SheetDescription>
          <ul className="mt-2">
            {SORTS.map((o) => {
              const on = o.value.key === sort.key && o.value.dir === sort.dir;
              return (
                <li key={o.label}>
                  <button type="button" onClick={() => { setSort(o.value); setSheet(null); }} className="flex w-full items-center rounded-xl px-2 py-3 text-left text-[15px] text-slate-900 active:bg-slate-50">
                    <span className="flex-1">{o.label}</span>{on && <CheckIcon className="h-5 w-5 text-blue-600" />}
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 px-2 text-xs font-medium text-slate-500">Agrupar por</p>
          <div className="mt-2 flex flex-wrap gap-2 px-2">
            {GROUPS.map((o) => <Chip key={o.value} on={group === o.value} onClick={() => setGroup(o.value as Group)}>{o.label}</Chip>)}
          </div>
          <button type="button" onClick={() => { setSelectionMode((v) => !v); setSelected(new Set()); setSheet(null); }} className="mt-4 flex w-full items-center gap-2 rounded-xl px-2 py-3 text-left text-[15px] font-medium text-slate-700 active:bg-slate-50">
            <CheckSquare2 className="h-5 w-5" /> {selectionMode ? "Terminar selección" : "Seleccionar movimientos"}
          </button>
        </SheetContent>
      </Sheet>
      <div className="hidden md:block"><TableToolbar
        search={q}
        onSearchChange={setQ}
        searchPlaceholder="Buscar concepto, comercio, nota o importe..."
        extra={data ? <PeriodPicker view={data.view} label={data.label} /> : null}
        filters={{
          groups: [
            { key: "status", label: "Estado", value: status, allLabel: "Todos", options: [{ value: "revisar", label: "Por revisar" }, { value: "usuario", label: "Corregidos por mí" }, { value: "extra", label: "Extraordinarios" }] },
            { key: "kind", label: "Tipo", value: kind, allLabel: "Todos los tipos", allIcon: ListFilter, options: KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] })) },
            { key: "category", label: "Categoría", value: category, allLabel: "Todas las categorías", allIcon: ListFilter, options: SELECTABLE_CATEGORIES.map((c) => ({ value: c.key, label: c.label })) },
          ],
          onChange: (key, value) => (key === "status" ? setStatus(value as Status) : key === "kind" ? setKind(value) : setCategory(value)),
          onClear: clearFilters,
        }}
        group={{ value: group, options: GROUPS, onChange: (v) => setGroup(v as Group) }}
        sort={{ value: sort, options: SORTS, onChange: (v) => v && setSort(v), textKeys: ["text"] }}
      /></div>
      {data && <div className="hidden pb-3 md:block"><AccountChips accounts={data.accounts.filter((a) => a.included)} view={data.view} /></div>}

      {data && (
        <div className="amount-block hidden flex-wrap items-center gap-x-5 gap-y-1 pb-3 text-sm text-slate-600 md:flex">
          <span>{rows.length === data.items.length ? `${rows.length} movimientos` : `${rows.length} de ${data.items.length} movimientos`}</span>
          <span>Ingresos <b className="tabular-nums text-emerald-700">{eur(total.income, 2)}</b></span>
          <span>Gastos <b className="tabular-nums text-slate-900">{eur(total.expenses, 2)}</b></span>
          <span>Neto <b className={`tabular-nums ${total.net >= 0 ? "text-emerald-700" : "text-red-700"}`}>{eur(total.net, 2)}</b></span>
          {total.saved ? <span>A ahorro <b className="tabular-nums text-slate-900">{eur(total.saved, 2)}</b></span> : null}
          {filters > 0 && <button type="button" onClick={clearFilters} className="text-xs font-medium text-blue-700 hover:underline">Quitar filtros</button>}
          {status === "revisar" && rows.length > 0 && (
            <button type="button" onClick={() => void reclassify()} disabled={reclassifying} className="ml-auto inline-flex items-center gap-1.5 text-sm font-medium text-blue-700 hover:underline disabled:opacity-50">
              {reclassifying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Volver a intentarlo con la IA
            </button>
          )}
        </div>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}

      <div className={`${panel} flex min-h-0 flex-1 flex-col max-md:-mx-3 max-md:rounded-none max-md:border-x-0 max-md:shadow-none`}>
        {!data ? <SkeletonList rows={10} /> : rows.length === 0 ? (
          <p className="p-10 text-center text-sm text-slate-500">{q ? "Nada coincide con la búsqueda." : status === "revisar" ? "No hay nada por revisar. 👌" : filters ? "Ningún movimiento cumple los filtros." : "No hay movimientos en este periodo."}</p>
        ) : (
          <div className={`min-h-0 flex-1 overflow-auto ${loading ? "opacity-70" : ""}`}>
            {/* Gastos previstos, en azul y arriba (los de la categoría filtrada, si hay filtro) */}
            {status === "all" && !q && (kind === "all" || kind === "gasto") && (
              <PlannedList className="px-3 pb-2 md:px-4" items={(data.planned ?? []).filter((x) => category === "all" || x.category === category)} />
            )}
            {/* Ordenador: tabla */}
            <table className="hidden w-full text-sm md:table">
              <thead className="sticky top-0 z-10 bg-white shadow-[0_1px_0_#f1f5f9]">
                <tr>
                  <th className={`${th} w-10`}><Check checked={allSelected} partial={selected.size > 0} onChange={() => (allSelected ? setSelected(new Set()) : toggle(allIds, true))} label="Seleccionar todo" /></th>
                  <th className={th}>Fecha</th>
                  <th className={th}>Concepto</th>
                  <th className={th}>Categoría</th>
                  <th className={th}>Cuenta</th>
                  <th className={`${th} text-right`}>Importe</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {painted.map((g) => (
                  <Fragment key={g.key}>
                    {group !== "none" && groupHeader(g, false)}
                    {g.visible.map((t) => (
                      <tr key={t.id} onClick={() => setViewingId(t.id)} className={`cursor-pointer hover:bg-slate-50 ${selected.has(t.id) ? "bg-blue-50/60" : ""} ${t.excluded ? "opacity-50" : ""}`}>
                        {rowCells(t)}
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
            {/* Móvil: filas */}
            <ul className="divide-y divide-slate-100 md:hidden">
              {painted.map((g) => (
                <Fragment key={g.key}>
                  {group !== "none" && groupHeader(g, true)}
                  {g.visible.map((t) => (
                    <li key={t.id} className={`flex items-center gap-3 px-4 py-3 ${selected.has(t.id) ? "bg-blue-50/60" : t.kind === "interna" || t.refundOf ? "bg-slate-50" : ""}`}>
                      {selectionMode && <Check checked={selected.has(t.id)} onChange={() => toggle([t.id], !selected.has(t.id))} label="Seleccionar" />}
                      <MovementRowButton t={t} onClick={() => setViewingId(t.id)} />
                    </li>
                  ))}
                </Fragment>
              ))}
            </ul>
            {hiddenCount > 0 && (
              <button type="button" onClick={() => setShown((n) => n + PAGE * 2)} className="m-3 flex h-10 w-[calc(100%-1.5rem)] items-center justify-center rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50">
                Ver más ({hiddenCount})
              </button>
            )}
          </div>
        )}
        {selected.size > 0 && <BulkBar ids={[...selected]} onClear={() => { setSelected(new Set()); setSelectionMode(false); }} onDone={setToast} />}
      </div>
      {toast && (
        <div role="status" className="pointer-events-none fixed inset-x-0 bottom-24 z-50 mx-auto w-fit rounded-xl bg-slate-900 px-4 py-2.5 text-sm text-white shadow-lg md:bottom-8">{toast}</div>
      )}
      <MovementDetailSheet item={data?.items.find((t) => t.id === viewingId) ?? null} items={data?.items} onClose={() => setViewingId(null)} />
    </div>
  );
}

/** Sección de la hoja de filtros: título pequeño y sus opciones en chips. */
function FilterSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-xs font-semibold text-slate-500">{title}</h3>
      <div className="flex flex-wrap gap-2">{children}</div>
    </section>
  );
}

/** Opción en forma de chip: marcada, en azul. */
function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on}
      className={`flex h-9 items-center gap-1 rounded-full px-3.5 text-sm font-medium transition-colors ${on ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-700 active:bg-slate-200"}`}>
      {on && <CheckIcon className="h-3.5 w-3.5" aria-hidden="true" />}{children}
    </button>
  );
}
