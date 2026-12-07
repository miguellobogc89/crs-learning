"use client";
// Gastos previstos (23/11/2026). «Añadir gasto»: concepto, importe, fecha (de hoy o futura) y categoría; se guarda
// como previsto y, cuando llega el cargo del banco parecido, se enlaza con él (fase 4). Los previstos se ven en azul
// arriba de las listas (hojas de grupo y categoría, Movimientos) y se cuentan en «Tus grupos» de Inicio. Al tocar
// uno se abre su detalle (la misma pantalla que un movimiento, marcada «Previsto, sin pagar»); deslizando a la
// izquierda aparece la papelera.
import { useEffect, useRef, useState } from "react";
import { CalendarClock, ChevronRight, Repeat2, Trash2, Layers } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { categoryOf, isEventCategory } from "@/lib/finance/categories";
import { eur } from "@/components/trading/format";
import { errorText, fapi, longDay, refreshFinance } from "./api";
import { MerchantLogo } from "./merchant-logo";
import { CategoryIcon } from "./category-icon";
import { CategoryPicker } from "./category-picker";
import { PlannedDetailSheet } from "./movement-detail";
import { aboveKeyboard, useKeyboardInset } from "./use-keyboard-inset";

export type Planned = { id: string; title: string; amount: number; date: string; category: string; total?: number; used?: number };

const todayIso = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString().slice(0, 10);
};

/** Una fila de previsto: al tocarla se abre su detalle; deslizándola a la izquierda aparece la papelera. */
function PlannedRow({ p, onOpen, onDelete }: { p: Planned; onOpen: () => void; onDelete: () => void }) {
  // Con gastos incluidos: se enseña lo que llevas gastado (con o sin importe previsto).
  const spent = (p.used ?? 0) > 0.005;
  const isEvent = spent || (p.total ?? 0) === 0 || p.category.startsWith("ev_");
  const pendingMoney = (p.total ?? 0) > 0 && p.amount > 0.005;
  const [dx, setDx] = useState(0);
  const start = useRef<{ x: number; y: number; base: number } | null>(null);
  const moved = useRef(false);
  const REVEAL = 76;
  return (
    <li className="relative -mx-2 overflow-hidden rounded-xl">
      {/* Detrás: la papelera (se ve al deslizar) */}
      <button type="button" onClick={onDelete} aria-label={`Borrar ${p.title}`} tabIndex={dx ? 0 : -1} aria-hidden={!dx}
        style={{ visibility: dx ? "visible" : "hidden" }}
        className="absolute inset-y-0 right-0 flex w-[76px] items-center justify-center bg-red-600 text-white">
        <Trash2 className="h-5 w-5" />
      </button>
      <button type="button"
        onClick={() => { if (moved.current) { moved.current = false; return; } if (dx) { setDx(0); return; } onOpen(); }}
        onTouchStart={(e) => { const t = e.touches[0]; start.current = { x: t.clientX, y: t.clientY, base: dx }; moved.current = false; }}
        onTouchMove={(e) => {
          const st = start.current; const t = e.touches[0];
          if (!st) return;
          const ddx = t.clientX - st.x;
          if (!moved.current && Math.abs(ddx) < 8) return;
          if (!moved.current && Math.abs(t.clientY - st.y) > Math.abs(ddx)) { start.current = null; return; }
          moved.current = true;
          setDx(Math.max(-REVEAL - 24, Math.min(0, st.base + ddx)));
        }}
        onTouchEnd={() => { if (start.current && moved.current) setDx((v) => (v < -REVEAL / 2 ? -REVEAL : 0)); start.current = null; }}
        style={{ transform: `translateX(${dx}px)` }}
        className="relative flex w-full items-center gap-3 bg-blue-50 px-3 py-3 text-left transition-transform duration-150 ease-out active:bg-blue-100/70">
        {/* Evento (agrupa gastos): marca de paquete. Previsto (falta dinero por llegar): marca de reloj. Pueden ir juntas. */}
        <span className="relative">
          <CategoryIcon category={p.category} />
          {isEvent && <span className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-indigo-600 ring-2 ring-white" aria-hidden="true"><Layers className="h-2.5 w-2.5 text-white" /></span>}
          {pendingMoney && <span className={`absolute flex h-4 w-4 items-center justify-center rounded-full bg-blue-600 ring-2 ring-white ${isEvent ? "-right-1 -top-1" : "-bottom-1 -right-1"}`} aria-hidden="true"><CalendarClock className="h-2.5 w-2.5 text-white" /></span>}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-medium text-slate-900">{p.title}</span>
          <span className="block truncate text-xs text-blue-700">{spent
            ? `Llevas gastado${(p.total ?? 0) > 0 ? (p.amount > 0.005 ? ` · quedan ${eur(p.amount, 0)} de ${eur(p.total ?? 0, 0)}` : ` · previsto ${eur(p.total ?? 0, 0)}`) : ""}`
            : (p.total ?? 0) === 0 ? "Sin gastos todavía" : "Previsto"} · {longDay(p.date)} · {categoryOf(p.category).label}</span>
        </span>
        {/* Con gastos, lo que llevas gastado (pase lo que pase con lo previsto); si no, lo previsto. */}
        <span className={`amount shrink-0 text-[15px] font-semibold tabular-nums ${spent ? ((p.total ?? 0) > 0 && (p.used ?? 0) > (p.total ?? 0) + 0.005 ? "text-amber-700" : "text-slate-900") : "text-blue-700"}`}>
          {spent ? eur(-(p.used ?? 0), 2) : (p.total ?? 0) === 0 ? eur(0, 2) : eur(-p.amount, 2)}
        </span>
      </button>
    </li>
  );
}

/** Previstos en azul, del más lejano al más cercano (van arriba de la lista). Se tocan para editarlos y se borran
 *  deslizando a la izquierda o desde su detalle, siempre con «Deshacer». */
export type Repeat = { id: string; title: string; amount: number; date: string; category: string; txId?: string; thisMonth?: boolean; logo?: string | null };

/** Lo que se repite el mes que viene: en azul como los previstos; al tocarlo se abre el detalle de su último cargo. */
function RepeatRow({ r, onOpen }: { r: Repeat; onOpen?: () => void }) {
  return (
    <li className="-mx-2 overflow-hidden rounded-xl">
      <button type="button" onClick={onOpen} disabled={!onOpen}
        className="flex w-full items-center gap-3 bg-blue-50 px-3 py-3 text-left active:bg-blue-100/70 disabled:cursor-default">
        <span className="relative">
          <MerchantLogo domain={r.logo} category={r.category} />
          <span className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-blue-600 ring-2 ring-white" aria-hidden="true">
            <Repeat2 className="h-2.5 w-2.5 text-white" />
          </span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-medium text-slate-900">{r.title}</span>
          <span className="block truncate text-xs text-blue-700">{r.thisMonth ? "Previsto este mes, sin cobrar" : `Se repite · ${longDay(r.date)}`} · {categoryOf(r.category).label}</span>
        </span>
        <span className="amount shrink-0 text-[15px] font-semibold tabular-nums text-blue-700">{eur(-r.amount, 2)}</span>
      </button>
    </li>
  );
}

/** Lo cancelado del periodo: gris, tachado, «Cancelado» y el ahorro en verde. */
export type CancelledItem = { key: string; title: string; amount: number; category: string; logo?: string | null };

export function PlannedList({ items, repeats = [], cancelled = [], onOpenRepeat, className = "" }: { items: Planned[]; repeats?: Repeat[]; cancelled?: CancelledItem[]; onOpenRepeat?: (txId: string) => void; className?: string }) {
  const [editing, setEditing] = useState<Planned | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  useEffect(() => { if (!toast) return; const t = window.setTimeout(() => setToast(null), 5000); return () => window.clearTimeout(t); }, [toast]);
  const remove = async (p: Planned) => {
    setEditing(null);
    setHidden((h) => new Set(h).add(p.id));
    try {
      await fapi("planned/delete", { id: p.id });
      refreshFinance();
      setToast({ text: `«${p.title}» borrado`, undo: () => {
        setToast(null);
        void fapi("planned", { title: p.title, amount: p.total ?? p.amount, date: p.date, category: p.category }).then(refreshFinance);
      } });
    } catch (e) {
      setHidden((h) => { const n = new Set(h); n.delete(p.id); return n; });
      setToast({ text: errorText(e) });
    }
  };
  const shown = items.filter((p) => !hidden.has(p.id));
  return (
    <>
      {(shown.length > 0 || repeats.length > 0 || cancelled.length > 0) && (
        <section className={className} aria-label="Gastos previstos">
          <ul className="space-y-1.5">
            {/* Del más lejano al más cercano: previstos y lo que se repite, juntos por fecha. */}
            {[...shown.map((p) => ({ date: p.date, el: <PlannedRow key={p.id} p={p} onOpen={() => setEditing(p)} onDelete={() => void remove(p)} /> })),
              ...repeats.map((r) => ({ date: r.date, el: <RepeatRow key={r.id} r={r} onOpen={r.txId && onOpenRepeat ? () => onOpenRepeat(r.txId as string) : undefined} /> }))]
              .sort((a, b) => b.date.localeCompare(a.date)).map((x) => x.el)}
            {cancelled.map((c) => (
              <li key={c.key} className="flex items-center gap-3 px-1 py-2.5">
                <span className="opacity-50 grayscale"><MerchantLogo domain={c.logo} category={c.category} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] text-slate-400 line-through">{c.title}</span>
                  <span className="block truncate text-xs text-slate-400">Cancelado · {categoryOf(c.category).label}</span>
                </span>
                <span className="amount shrink-0 text-[15px] font-semibold tabular-nums text-emerald-700">−{eur(c.amount, 2)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <PlannedDetailSheet item={editing} onClose={() => setEditing(null)} onDelete={(p) => void remove(p)} />
      {toast && (
        <div role="status" className="fixed inset-x-4 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-md items-center gap-3 rounded-xl bg-slate-900 px-4 py-3 text-sm text-white shadow-lg md:bottom-6">
          <span className="min-w-0 flex-1">{toast.text}</span>
          {toast.undo && <button type="button" onClick={toast.undo} className="shrink-0 font-semibold text-blue-300">Deshacer</button>}
        </div>
      )}
    </>
  );
}

/** «Añadir gasto»: hoja que sube desde abajo; la categoría se elige con el selector de categorías. */
export function AddExpenseSheet({ open, onClose, editing = null, onDelete, defaultDate, asEvent = false, onCreated }: { open: boolean; onClose: () => void; editing?: Planned | null; onDelete?: () => void; defaultDate?: string; asEvent?: boolean; onCreated?: (p: Planned) => void }) {
  const [step, setStep] = useState<"form" | "category">("form");
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayIso());
  const [category, setCategory] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const startY = useRef<number | null>(null);
  const inset = useKeyboardInset(open);
  useEffect(() => {
    if (!open) return;
    setStep("form"); setErr(null); setBusy(false); setConfirmDelete(false);
    setTitle(editing?.title ?? ""); setAmount(editing ? String(editing.total ?? editing.amount).replace(".", ",") : "");
    setDate(editing?.date ?? defaultDate ?? todayIso()); setCategory(editing?.category ?? null);
  }, [open, editing]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    const t = amount.trim().replace(/\s|€/g, "");
    const value = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
    if (!title.trim()) { setErr("Ponle un nombre: «Cena de empresa», «Zapatos»…"); return; }
    // En un evento el importe es opcional (sin importe, solo agrupa sus gastos).
    const isEvent = asEvent || (!!editing && isEventCategory(editing.category));
    if (isEvent && !t) { /* sin importe */ } else if (!Number.isFinite(value) || value <= 0) { setErr("Escribe el importe"); return; }
    if (!category) { setErr("Elige la categoría"); return; }
    setBusy(true); setErr(null);
    try {
      const fields = { title: title.trim(), amount: isEvent && !t ? 0 : Math.round(value * 100) / 100, date, category };
      const res = await fapi<{ id?: string }>(editing ? "planned/update" : "planned", editing ? { id: editing.id, ...fields } : fields);
      refreshFinance();
      onClose();
      if (!editing && res?.id) onCreated?.({ id: res.id, ...fields, total: fields.amount, used: 0 });
    } catch (e) {
      setErr(errorText(e));
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="bottom" showCloseButton={false} onOpenAutoFocus={(e) => e.preventDefault()} style={aboveKeyboard(inset, step === "category")}
        className={`gap-0 overflow-hidden rounded-t-3xl border-slate-200 bg-white p-0 sm:mx-auto sm:max-w-lg ${step === "category" ? "data-[side=bottom]:h-[85dvh] max-h-[85dvh]" : "max-h-[90dvh]"}`}>
        <div className="shrink-0 touch-none px-5 pb-2 pt-3"
          onTouchStart={(e) => { startY.current = e.touches[0]?.clientY ?? null; }}
          onTouchEnd={(e) => { if (startY.current !== null && (e.changedTouches[0]?.clientY ?? 0) - startY.current > 70) onClose(); startY.current = null; }}
          onTouchCancel={() => { startY.current = null; }}>
          <div aria-hidden="true" className="mx-auto mb-4 h-1.5 w-11 rounded-full bg-slate-300" />
          <SheetTitle className="text-lg font-semibold text-slate-900">{step === "category" ? "Selecciona una categoría" : editing ? "Gasto previsto" : asEvent ? "Nuevo evento" : "Añadir gasto"}</SheetTitle>
          <SheetDescription className="mt-0.5 text-xs text-slate-500">
            {step === "category" ? title || "Gasto previsto" : editing ? "Aún sin pagar. Cuando llegue el cargo del banco, se enlazará con él." : asEvent ? "Lo que piensas gastar en algo concreto (una cena, un viaje, las compras de Navidad). Luego incluyes en él sus gastos." : "Con fecha futura queda como previsto. Cuando llegue el cargo del banco, se enlazará con él."}
          </SheetDescription>
        </div>

        {step === "category" ? (
          <CategoryPicker current={category ?? ""} kind="gasto" events={asEvent || (!!editing && isEventCategory(editing.category))} movement={{ description: title, counterparty: null, amount: -1 }}
            onPick={(c) => { setCategory(c.key); setStep("form"); }} />
        ) : (
          <form className="space-y-4 overflow-y-auto px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-slate-800">Concepto</span>
              <input value={title} onChange={(e) => { setTitle(e.target.value); setErr(null); }} placeholder="Cena de empresa, zapatos, veterinario…" maxLength={80}
                className="w-full rounded-xl border border-slate-200 px-3 py-3 text-base text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-slate-800">{asEvent || (!!editing && isEventCategory(editing.category)) ? "Presupuesto" : "Importe"}</span>
                <span className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-100">
                  <input inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setErr(null); }} placeholder={asEvent || (!!editing && isEventCategory(editing.category)) ? "Opcional" : "0,00"}
                    className="min-w-0 flex-1 bg-transparent py-3 text-base tabular-nums text-slate-900 outline-none" />
                  <span className="text-base text-slate-400">€</span>
                </span>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-slate-800">Fecha</span>
                <input type="date" value={date} onChange={(e) => setDate(e.target.value || todayIso())}
                  className="w-full rounded-xl border border-slate-200 px-3 py-3 text-base text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" />
              </label>
            </div>
            <button type="button" onClick={() => setStep("category")} className="flex w-full items-center gap-3 rounded-xl border border-slate-200 px-3 py-2.5 text-left active:bg-slate-50">
              {category ? <CategoryIcon category={category} /> : <span className="h-9 w-9 shrink-0 rounded-[11px] bg-slate-100" aria-hidden="true" />}
              <span className="min-w-0 flex-1">
                <span className="block text-xs text-slate-500">Categoría</span>
                <span className={`block truncate text-[15px] ${category ? "text-slate-900" : "text-slate-400"}`}>{category ? categoryOf(category).label : "Elegir categoría"}</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
            </button>
            {err && <p className="text-sm text-red-600">{err}</p>}
            <button type="submit" disabled={busy} className="w-full rounded-xl bg-blue-600 py-3 text-sm font-semibold text-white active:bg-blue-700 disabled:opacity-60">
              {busy ? "Guardando…" : editing ? "Guardar cambios" : asEvent ? "Guardar evento" : date > todayIso() ? "Guardar como previsto" : "Guardar gasto"}
            </button>
            {editing && onDelete && (
              <button type="button" onClick={() => (confirmDelete ? onDelete() : setConfirmDelete(true))}
                className={`w-full rounded-xl py-3 text-sm font-semibold ${confirmDelete ? "bg-red-600 text-white" : "text-red-600 active:bg-red-50"}`}>
                {confirmDelete ? "Sí, borrar este previsto" : "Borrar previsto"}
              </button>
            )}
          </form>
        )}
      </SheetContent>
    </Sheet>
  );
}
