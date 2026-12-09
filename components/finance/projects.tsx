"use client";
// Proyectos (09/12/2026). Como un evento, pero sin fecha de fin: agrupan los gastos de varios meses (la reforma,
// montar un negocio) hasta que se cierran. Sus gastos siguen contando en su categoría y en su mes; el proyecto solo los
// junta: lo de este mes frente al presupuesto mensual (opcional), el total y mes a mes. Los cargos de los comercios
// que marques (Vercel, Anthropic…) entran solos cada mes.
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronDown, ChevronRight, FolderKanban, Pencil, Plus } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { categoryOf } from "@/lib/finance/categories";
import type { planView } from "@/lib/finance/service";
import { eur } from "@/components/trading/format";
import { errorText, fapi, longDay, refreshFinance, useFinance } from "./api";
import { CategoryIcon } from "./category-icon";
import { CategoryPicker } from "./category-picker";
import { BottomSheet, IncludeSheet, MovementDetailSheet, Row, TextSheet, type PlannedItem } from "./movement-detail";
import type { List } from "./movement-edit";
import { aboveKeyboard, useKeyboardInset } from "./use-keyboard-inset";

export type Project = Awaited<ReturnType<typeof planView>>["projects"][number];

const todayIso = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString().slice(0, 10);
};
/** Nombre del mes (de nómina) que empieza en «start»: del 25 de noviembre al 24 de diciembre es «diciembre». */
const monthName = (start: string, withYear = false) => {
  const d = new Date(`${start.slice(0, 7)}-15T12:00:00Z`);
  if (Number(start.slice(8, 10)) > 15) d.setUTCMonth(d.getUTCMonth() + 1);
  const t = d.toLocaleDateString("es-ES", { month: "long", ...(withYear || d.getUTCFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}), timeZone: "UTC" });
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const parseAmount = (raw: string) => {
  const t = raw.trim().replace(/\s|€/g, "");
  if (!t) return 0;
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
};
/** Para «Incluir gastos»: el proyecto como un previsto (fecha de hoy, para que salgan arriba los gastos recientes). */
export const asPlanned = (p: { id: string; title: string; category: string }): PlannedItem => ({ id: p.id, title: p.title, amount: 0, date: todayIso(), category: p.category });

/** El icono del tipo de proyecto con la marca de carpeta (agrupa gastos). */
function ProjectIcon({ category }: { category: string }) {
  return (
    <span className="relative">
      <CategoryIcon category={category} />
      <span className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-indigo-600 ring-2 ring-white" aria-hidden="true"><FolderKanban className="h-2.5 w-2.5 text-white" /></span>
    </span>
  );
}

// ── Nuevo proyecto ─────────────────────────────────────────────────────────────────────────────

/** «Nuevo proyecto»: nombre, tipo, presupuesto al mes (opcional) y desde cuándo. Sube desde abajo. */
export function ProjectFormSheet({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated?: (p: { id: string; title: string; category: string }) => void }) {
  const [step, setStep] = useState<"form" | "type">("form");
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayIso());
  const [category, setCategory] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const startY = useRef<number | null>(null);
  const inset = useKeyboardInset(open);
  useEffect(() => {
    if (!open) return;
    setStep("form"); setErr(null); setBusy(false); setTitle(""); setAmount(""); setDate(todayIso()); setCategory(null);
  }, [open]);

  const save = async () => {
    const value = parseAmount(amount);
    if (!title.trim()) { setErr("Ponle un nombre: «Crussader», «Reforma del baño»…"); return; }
    if (value === null) { setErr("Escribe el presupuesto o déjalo vacío"); return; }
    if (!category) { setErr("Elige el tipo de proyecto"); return; }
    setBusy(true); setErr(null);
    try {
      const fields = { title: title.trim(), amount: value, date, category };
      const res = await fapi<{ id?: string }>("project", fields);
      refreshFinance();
      onClose();
      if (res?.id) onCreated?.({ id: res.id, title: fields.title, category });
    } catch (e) {
      setErr(errorText(e));
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="bottom" showCloseButton={false} onOpenAutoFocus={(e) => e.preventDefault()} style={aboveKeyboard(inset, step === "type")}
        className={`gap-0 overflow-hidden rounded-t-3xl border-slate-200 bg-white p-0 sm:mx-auto sm:max-w-lg ${step === "type" ? "data-[side=bottom]:h-[85dvh] max-h-[85dvh]" : "max-h-[90dvh]"}`}>
        <div className="shrink-0 touch-none px-5 pb-2 pt-3"
          onTouchStart={(e) => { startY.current = e.touches[0]?.clientY ?? null; }}
          onTouchEnd={(e) => { if (startY.current !== null && (e.changedTouches[0]?.clientY ?? 0) - startY.current > 70) onClose(); startY.current = null; }}
          onTouchCancel={() => { startY.current = null; }}>
          <div aria-hidden="true" className="mx-auto mb-4 h-1.5 w-11 rounded-full bg-slate-300" />
          <SheetTitle className="text-lg font-semibold text-slate-900">{step === "type" ? "Tipo de proyecto" : "Nuevo proyecto"}</SheetTitle>
          <SheetDescription className="mt-0.5 text-xs text-slate-500">
            {step === "type" ? title || "Nuevo proyecto" : "Junta los gastos de algo que dura varios meses (una reforma, tu negocio). Siguen contando en su categoría; aquí los ves juntos, mes a mes."}
          </SheetDescription>
        </div>

        {step === "type" ? (
          <CategoryPicker current={category ?? ""} kind="gasto" projects onPick={(c) => { setCategory(c.key); setStep("form"); }} />
        ) : (
          <form className="space-y-4 overflow-y-auto px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-slate-800">Nombre</span>
              <input value={title} onChange={(e) => { setTitle(e.target.value); setErr(null); }} placeholder="Crussader, reforma del baño, el máster…" maxLength={80}
                className="w-full rounded-xl border border-slate-200 px-3 py-3 text-base text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" />
            </label>
            <button type="button" onClick={() => setStep("type")} className="flex w-full items-center gap-3 rounded-xl border border-slate-200 px-3 py-2.5 text-left active:bg-slate-50">
              {category ? <CategoryIcon category={category} /> : <span className="h-9 w-9 shrink-0 rounded-[11px] bg-slate-100" aria-hidden="true" />}
              <span className="min-w-0 flex-1">
                <span className="block text-xs text-slate-500">Tipo</span>
                <span className={`block truncate text-[15px] ${category ? "text-slate-900" : "text-slate-400"}`}>{category ? categoryOf(category).label : "Elegir tipo"}</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
            </button>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-slate-800">Presupuesto al mes</span>
                <span className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-100">
                  <input inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setErr(null); }} placeholder="Opcional"
                    className="min-w-0 flex-1 bg-transparent py-3 text-base tabular-nums text-slate-900 outline-none" />
                  <span className="text-base text-slate-400">€</span>
                </span>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-sm font-medium text-slate-800">Empieza</span>
                <input type="date" value={date} onChange={(e) => setDate(e.target.value || todayIso())}
                  className="w-full rounded-xl border border-slate-200 px-3 py-3 text-base text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" />
              </label>
            </div>
            {err && <p className="text-sm text-red-600">{err}</p>}
            <button type="submit" disabled={busy} className="w-full rounded-xl bg-blue-600 py-3 text-sm font-semibold text-white active:bg-blue-700 disabled:opacity-60">
              {busy ? "Guardando…" : "Crear proyecto"}
            </button>
          </form>
        )}
      </SheetContent>
    </Sheet>
  );
}

// ── Inicio: tus proyectos ──────────────────────────────────────────────────────────────────────

/** Lo de este mes frente al presupuesto mensual, o lo gastado en total si no tiene presupuesto. */
const summaryOf = (p: Project) => {
  const since = `desde ${monthName(p.months[p.months.length - 1]?.start ?? p.startDate).toLowerCase()}`;
  return p.closed
    ? `Cerrado · ${eur(p.total, 0)} en total`
    : p.budget !== null
      ? `Este mes, de ${eur(p.budget, 0)} · ${eur(p.total, 0)} ${since}`
      : `Este mes · ${eur(p.total, 0)} ${since}`;
};

function ProjectRow({ p, onOpen }: { p: Project; onOpen: () => void }) {
  const over = p.budget !== null && p.thisMonth > p.budget + 0.005;
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 py-3 text-left active:bg-slate-50">
        <ProjectIcon category={p.category} />
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-[15px] font-semibold ${p.closed ? "text-slate-500" : "text-slate-900"}`}>{p.title}</span>
          <span className={`block truncate text-xs ${over ? "text-amber-700" : "text-slate-500"}`}>{summaryOf(p)}</span>
        </span>
        {!p.closed && <span className={`amount shrink-0 text-[15px] font-semibold tabular-nums ${over ? "text-amber-700" : "text-slate-900"}`}>{eur(p.thisMonth, 0)}</span>}
        <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
      </button>
    </li>
  );
}

/** Inicio: los proyectos abiertos y, plegados, los cerrados. No sale nada si aún no tienes ninguno. */
export function ProjectsSection() {
  const { data } = useFinance<{ projects?: Project[] }>("plan");
  const [openId, setOpenId] = useState<string | null>(null);
  const [showClosed, setShowClosed] = useState(false);
  const projects = data?.projects ?? [];
  if (!projects.length) return null;
  const open = projects.filter((p) => !p.closed);
  const closed = projects.filter((p) => p.closed);
  return (
    <section className="px-1" aria-label="Proyectos">
      <h3 className="text-sm font-medium text-slate-500">Proyectos</h3>
      <ul className="divide-y divide-slate-100">
        {open.map((p) => <ProjectRow key={p.id} p={p} onOpen={() => setOpenId(p.id)} />)}
        {showClosed && closed.map((p) => <ProjectRow key={p.id} p={p} onOpen={() => setOpenId(p.id)} />)}
      </ul>
      {closed.length > 0 && (
        <button type="button" onClick={() => setShowClosed((v) => !v)} className="mt-1 inline-flex items-center gap-1 py-1 text-sm font-semibold text-blue-700">
          {showClosed ? "Ocultar los cerrados" : `Ver ${closed.length === 1 ? "1 cerrado" : `${closed.length} cerrados`}`}
          <ChevronDown className={`h-4 w-4 transition-transform ${showClosed ? "rotate-180" : ""}`} />
        </button>
      )}
      <ProjectDetailSheet id={openId} onClose={() => setOpenId(null)} />
    </section>
  );
}

// ── Detalle de un proyecto ─────────────────────────────────────────────────────────────────────

/**
 * Detalle a pantalla completa (entra desde la derecha): este mes frente al presupuesto, el total, mes a mes con sus
 * gastos, los comercios que entran solos y lo que se edita (nombre, tipo, presupuesto, inicio). Todo se guarda al
 * momento, con «Deshacer».
 */
export function ProjectDetailSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { data } = useFinance<{ projects?: Project[] }>(id ? "plan" : null);
  const p = data?.projects?.find((x) => x.id === id) ?? null;
  const [sheet, setSheet] = useState<null | "type" | "budget" | "date">(null);
  const [including, setIncluding] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState("");
  const [openMonth, setOpenMonth] = useState<string | null>(null);
  const [jumpId, setJumpId] = useState<string | null>(null);
  const all = useFinance<List>(jumpId ? "transactions?all=1" : null);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [dateDraft, setDateDraft] = useState("");
  useEffect(() => { setSheet(null); setEditingName(false); setToast(null); setErr(null); setConfirmDelete(false); setOpenMonth(null); }, [id]);
  useEffect(() => { if (!toast) return; const t = window.setTimeout(() => setToast(null), 5000); return () => window.clearTimeout(t); }, [toast]);
  if (!id) return null;

  type Fields = { title: string; category: string; amount: number; date: string };
  const fieldsOf = (x: Project): Fields => ({ title: x.title, category: x.category, amount: x.budget ?? 0, date: x.startDate });
  const save = async (patch: Partial<Fields>, text: string) => {
    if (!p) return;
    const prev = fieldsOf(p);
    setErr(null);
    try {
      await fapi("project/update", { id: p.id, ...prev, ...patch });
      refreshFinance();
      setToast({ text, undo: () => { setToast(null); void fapi("project/update", { id: p.id, ...prev }).then(refreshFinance); } });
    } catch (e) { setErr(errorText(e)); }
  };
  const saveName = () => {
    setEditingName(false);
    const t = name.trim().slice(0, 80);
    if (p && t && t !== p.title) void save({ title: t }, "Nombre cambiado");
  };
  const toggleMerchant = async (key: string, on: boolean, label: string) => {
    if (!p) return;
    setErr(null);
    try {
      await fapi("project/merchant", { id: p.id, key, on });
      refreshFinance();
      setToast({ text: on ? `Los cargos de ${label} entrarán solos` : `${label} ya no entra solo`, undo: () => { setToast(null); void fapi("project/merchant", { id: p.id, key, on: !on }).then(refreshFinance); } });
    } catch (e) { setErr(errorText(e)); }
  };
  const close = async () => {
    if (!p) return;
    try {
      await fapi("project/close", { id: p.id, closed: !p.closed });
      refreshFinance();
      setToast({ text: p.closed ? "Proyecto reabierto" : "Proyecto cerrado" });
    } catch (e) { setErr(errorText(e)); }
  };
  const remove = async () => {
    if (!p) return;
    try {
      await fapi("project/delete", { id: p.id });
      refreshFinance();
      onClose();
    } catch (e) { setErr(errorText(e)); }
  };
  const over = !!p && p.budget !== null && p.thisMonth > p.budget + 0.005;
  // Desplegado: el mes que tocaste o, si no, el más reciente con gastos.
  const shownMonth = openMonth ?? p?.months.find((m) => m.count > 0)?.start ?? null;

  return (
    <Sheet open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="right" showCloseButton={false} className="gap-0 bg-white p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md">
        <div className="relative flex h-full min-h-0 flex-col pt-[env(safe-area-inset-top)]">
          <SheetTitle className="sr-only">{p?.title ?? "Proyecto"}</SheetTitle>
          <div className="flex h-14 shrink-0 items-center gap-2 px-2">
            <button type="button" onClick={onClose} aria-label="Volver" className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-700 active:bg-slate-100">
              <ArrowLeft className="h-5 w-5" />
            </button>
            <span className="ml-auto mr-3 inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
              <FolderKanban className="h-3.5 w-3.5" /> {p?.closed ? "Proyecto cerrado" : "Proyecto"}
            </span>
          </div>
          {!p ? (
            <p className="px-5 py-10 text-center text-sm text-slate-400">{data ? "Este proyecto ya no existe." : "Cargando…"}</p>
          ) : (
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-20">
            <div className="flex items-center gap-3">
              <ProjectIcon category={p.category} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-slate-800">{p.closed ? "Gastado en total" : "Gastado este mes"}</span>
                <span className="block text-xs text-slate-400">{p.closed ? `Del ${longDay(p.startDate)} al ${longDay(p.closedOn)}` : `${eur(p.total, 2)} desde el ${longDay(p.startDate)}`}</span>
              </span>
              <span className={`amount shrink-0 text-3xl font-semibold tabular-nums tracking-tight ${over ? "text-amber-700" : "text-slate-900"}`}>{eur(p.closed ? p.total : p.thisMonth, 2)}</span>
            </div>
            {editingName ? (
              <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onBlur={saveName}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setEditingName(false); }}
                maxLength={80} aria-label="Nombre del proyecto"
                className="mt-5 w-full rounded-xl border border-blue-300 px-2 py-1 text-2xl font-semibold text-slate-900 outline-none ring-2 ring-blue-100" />
            ) : (
              <button type="button" onClick={() => { setName(p.title); setEditingName(true); }} className="group mt-5 flex max-w-full items-center gap-2 text-left" aria-label="Cambiar el nombre">
                <span className="min-w-0 break-words text-2xl font-semibold text-slate-900">{p.title}</span>
                <Pencil className="h-4 w-4 shrink-0 text-slate-300 group-active:text-blue-600" />
              </button>
            )}
            <SheetDescription className="mt-1 text-sm text-slate-500">Sus gastos siguen contando en su categoría y en su mes; aquí los ves juntos.</SheetDescription>
            {!p.closed && p.budget !== null && (
              <p className={`amount mt-1 text-sm ${over ? "text-amber-700" : "text-slate-600"}`}>
                {over ? `Este mes llevas ${eur(p.thisMonth - p.budget, 2)} más de tu presupuesto (${eur(p.budget, 0)} al mes)` : `Te quedan ${eur(Math.max(0, p.budget - p.thisMonth), 2)} de ${eur(p.budget, 0)} este mes`}
              </p>
            )}

            <ul className="mt-5 divide-y divide-slate-100 border-y border-slate-100">
              <Row onClick={() => setSheet("type")}>
                <CategoryIcon category={p.category} />
                <span className="min-w-0 flex-1 text-[15px] text-slate-800">{categoryOf(p.category).label}</span>
              </Row>
              <Row onClick={() => setSheet("budget")}>
                <span className="w-9 shrink-0 text-center text-xs text-slate-400">Al mes</span>
                <span className="amount min-w-0 flex-1 text-[15px] tabular-nums text-slate-800">{p.budget !== null ? `${eur(p.budget, 2)} de presupuesto` : "Sin presupuesto"}</span>
              </Row>
              <Row onClick={() => { setDateDraft(p.startDate); setSheet("date"); }}>
                <span className="w-9 shrink-0 text-center text-xs text-slate-400">Desde</span>
                <span className="min-w-0 flex-1 text-[15px] text-slate-800">{longDay(p.startDate)}</span>
              </Row>
            </ul>

            <p className="mt-5 text-sm font-medium text-slate-500">Mes a mes</p>
            <ul className="mt-1 divide-y divide-slate-100">
              {p.months.map((m) => {
                const isOpen = shownMonth === m.start;
                const txs = p.txs.filter((t) => t.month === m.start);
                return (
                  <li key={m.start}>
                    <button type="button" disabled={!m.count} onClick={() => setOpenMonth(isOpen ? "" : m.start)} className="flex w-full items-center gap-3 py-3 text-left active:bg-slate-50 disabled:active:bg-transparent">
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] text-slate-900">{monthName(m.start)}</span>
                        <span className="block text-xs text-slate-500">{m.count === 0 ? "Sin gastos" : m.count === 1 ? "1 gasto" : `${m.count} gastos`}</span>
                      </span>
                      <span className={`amount shrink-0 text-[15px] font-semibold tabular-nums ${p.budget !== null && m.amount > p.budget + 0.005 ? "text-amber-700" : "text-slate-900"}`}>{eur(m.amount, 2)}</span>
                      {m.count > 0 ? <ChevronDown className={`h-4 w-4 shrink-0 text-slate-300 transition-transform ${isOpen ? "rotate-180" : ""}`} /> : <span className="w-4 shrink-0" />}
                    </button>
                    {isOpen && txs.length > 0 && (
                      <ul className="mb-2 rounded-xl bg-slate-50 px-3">
                        {txs.map((t) => (
                          <li key={t.id}>
                            <button type="button" onClick={() => setJumpId(t.id)} className="flex w-full items-center gap-3 py-2.5 text-left">
                              <CategoryIcon category={t.category} size="sm" />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm text-slate-900">{t.title}</span>
                                <span className="block truncate text-xs text-slate-500">{longDay(t.date)} · {categoryOf(t.category).label}{t.auto ? " · entra solo" : ""}</span>
                              </span>
                              <span className={`amount shrink-0 text-sm font-semibold tabular-nums ${t.amount < 0 ? "text-emerald-700" : "text-slate-900"}`}>{t.amount < 0 ? `−${eur(-t.amount, 2)}` : eur(t.amount, 2)}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
            <button type="button" onClick={() => setIncluding(true)} className="mt-2 inline-flex items-center gap-1.5 py-1 text-sm font-semibold text-blue-700">
              <Plus className="h-4 w-4" />Incluir gastos
            </button>

            <p className="mt-6 text-sm font-medium text-slate-500">Entran solos cada mes</p>
            <p className="text-xs text-slate-400">Los cargos de estos comercios se incluyen en el proyecto sin hacer nada, hasta que lo cierres.</p>
            {p.merchants.length ? (
              <ul className="mt-1 divide-y divide-slate-100">
                {p.merchants.map((m) => (
                  <li key={m.key}>
                    <label className="flex cursor-pointer items-center gap-3 py-3">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] text-slate-900">{m.label}</span>
                        <span className="block text-xs text-slate-500">{m.count === 0 ? "Aún sin cargos" : m.count === 1 ? "1 gasto en el proyecto" : `${m.count} gastos en el proyecto`}</span>
                      </span>
                      <input type="checkbox" role="switch" checked={m.on} onChange={(e) => void toggleMerchant(m.key, e.target.checked, m.label)} className="peer sr-only" />
                      <span aria-hidden="true" className={`relative h-7 w-12 shrink-0 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 ${m.on ? "bg-blue-600" : "bg-slate-200"}`}>
                        <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${m.on ? "left-[22px]" : "left-0.5"}`} /></span>
                    </label>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-slate-500">Incluye algún gasto y podrás hacer que los de ese comercio entren solos.</p>
            )}

            {err && <p className="mt-4 text-sm text-red-600">{err}</p>}
            <button type="button" onClick={() => void close()} className="mt-6 w-full rounded-xl bg-slate-100 py-3 text-sm font-semibold text-slate-700 active:bg-slate-200">
              {p.closed ? "Reabrir proyecto" : "Cerrar proyecto"}
            </button>
            <button type="button" onClick={() => (confirmDelete ? void remove() : setConfirmDelete(true))}
              className={`mt-3 w-full rounded-xl py-3 text-sm font-semibold ${confirmDelete ? "bg-red-600 text-white" : "text-red-600 active:bg-red-50"}`}>
              {confirmDelete ? "Sí, borrar el proyecto (sus gastos se quedan)" : "Borrar proyecto"}
            </button>
          </div>
          )}

          {toast && (
            <div role="status" className="absolute inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] flex items-center gap-3 rounded-xl bg-slate-900 px-4 py-3 text-sm text-white shadow-lg">
              <span className="min-w-0 flex-1">{toast.text}</span>
              {toast.undo && <button type="button" onClick={toast.undo} className="shrink-0 font-semibold text-blue-300">Deshacer</button>}
            </div>
          )}

          {p && (
            <>
              <BottomSheet open={sheet === "type"} onClose={() => setSheet(null)} title="Tipo de proyecto" subtitle={p.title} tall>
                <CategoryPicker current={p.category} kind="gasto" projects onPick={(c) => { setSheet(null); if (c.key !== p.category) void save({ category: c.key }, `Ahora es ${c.label}`); }} />
              </BottomSheet>
              <TextSheet open={sheet === "budget"} onClose={() => setSheet(null)} title="Presupuesto al mes" initial={p.budget !== null ? String(p.budget).replace(".", ",") : ""} placeholder="0,00"
                onSave={(raw) => {
                  const n = parseAmount(raw);
                  if (n !== null && n !== (p.budget ?? 0)) void save({ amount: n }, n ? "Presupuesto cambiado" : "Sin presupuesto");
                }} />
              <BottomSheet open={sheet === "date"} onClose={() => setSheet(null)} title="Empieza" subtitle={p.title}>
                <div className="space-y-3 px-5 pb-[max(1rem,env(safe-area-inset-bottom))]">
                  <input type="date" value={dateDraft} onChange={(e) => setDateDraft(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-3 text-base text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" />
                  <button type="button" onClick={() => { setSheet(null); if (dateDraft && dateDraft !== p.startDate) void save({ date: dateDraft }, `Ahora empieza el ${longDay(dateDraft)}`); }}
                    className="w-full rounded-xl bg-blue-600 py-3 text-sm font-semibold text-white active:bg-blue-700">Guardar</button>
                </div>
              </BottomSheet>
              <IncludeSheet open={including} onClose={() => setIncluding(false)} planned={asPlanned(p)} />
            </>
          )}
          {jumpId && <MovementDetailSheet item={all.data?.items.find((t) => t.id === jumpId) ?? null} items={all.data?.items} onClose={() => setJumpId(null)} />}
        </div>
      </SheetContent>
    </Sheet>
  );
}
