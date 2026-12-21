"use client";
// Deudas (21/12/2026): lo que te deben, por persona o combinación tal como la escribiste al dividir un gasto («Javi»,
// «Luis o Javi»…), con los préstamos que hiciste; y, aparte, lo que debes tú. Solo lo pendiente. Al tocar a alguien
// sube su detalle y cada deuda se «Resuelve»: te la pagó (Bizum, transferencia o efectivo) o no era una deuda.
import { useEffect, useState } from "react";
import { ArrowLeftRight, Banknote, ChevronRight, Loader2, Smartphone } from "lucide-react";
import type { debtIncomingView, debtsView } from "@/lib/finance/service";
import { eur } from "@/components/trading/format";
import { ErrorNote } from "@/components/trading/ui";
import { SkeletonList } from "@/components/trading/skeletons";
import { errorText, fapi, longDay, refreshFinance, useFinance } from "./api";
import { BottomSheet, MovementDetailSheet } from "./movement-detail";
import type { List } from "./movement-edit";

type View = Awaited<ReturnType<typeof debtsView>>;
type Debtor = View["theyOwe"][number];
type Debt = Debtor["items"][number];
type Incoming = Awaited<ReturnType<typeof debtIncomingView>>["items"][number];

const initials = (name: string) => name.split(/\s+/).filter((w) => /^[a-záéíóúñ]/i.test(w) && !/^(o|y|e)$/i.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";

function Avatar({ name, tone = "blue", big = false }: { name: string; tone?: "blue" | "orange"; big?: boolean }) {
  return <span className={`flex shrink-0 items-center justify-center rounded-full font-semibold ${big ? "h-12 w-12 text-base" : "h-9 w-9 text-xs"} ${tone === "blue" ? "bg-blue-50 text-blue-700" : "bg-orange-50 text-orange-700"}`} aria-hidden="true">{initials(name)}</span>;
}

export function DebtsPanel() {
  const { data, error } = useFinance<View>("debts");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [jumpId, setJumpId] = useState<string | null>(null);
  const all = useFinance<List>(jumpId ? "transactions?all=1" : null);
  if (error && !data) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <SkeletonList rows={4} />;
  const empty = !data.theyOwe.length && !data.youOwe.length;
  const person = data.theyOwe.find((d) => d.key === openKey) ?? null;

  return (
    <div className="pb-6">
      <p className="text-sm font-medium text-slate-500">Te deben</p>
      <p className="amount mt-0.5 text-4xl font-semibold tabular-nums tracking-tight text-slate-900">{eur(data.totalTheyOwe, 2)}</p>
      {data.totalYouOwe > 0 && <p className="amount mt-1 text-sm text-orange-700">Y tú debes {eur(data.totalYouOwe, 2)}</p>}

      {empty && <p className="mt-8 text-center text-sm text-slate-500">Nadie te debe nada. Cuando dividas un gasto («Dividir con alguien» en un movimiento) o prestes dinero, saldrá aquí.</p>}

      {data.theyOwe.length > 0 && (
        <ul className="mt-5 divide-y divide-slate-100 border-t border-slate-100">
          {data.theyOwe.map((d) => {
            const shared = d.items.filter((i) => i.kind === "compartido").length;
            const loans = d.items.filter((i) => i.kind === "prestamo").length;
            return (
              <li key={d.key}>
                <button type="button" onClick={() => setOpenKey(d.key)} className="flex w-full items-center gap-3 py-3.5 text-left active:bg-slate-50">
                  <Avatar name={d.name} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold text-slate-900">{d.name}</span>
                    <span className="block truncate text-xs text-slate-500">
                      {[shared ? (shared === 1 ? "1 gasto compartido" : `${shared} gastos compartidos`) : "", loans ? "préstamo" : ""].filter(Boolean).join(" · ")} · desde el {longDay(d.items[d.items.length - 1]?.date)}
                    </span>
                  </span>
                  <b className="amount shrink-0 text-[15px] font-semibold tabular-nums text-slate-900">{eur(d.total, 2)}</b>
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {data.youOwe.length > 0 && (
        <>
          <p className="mt-6 text-sm font-medium text-slate-500">Debes tú</p>
          <ul className="mt-1 divide-y divide-slate-100 border-t border-slate-100">
            {data.youOwe.map((d) => (
              <li key={d.key}>
                <button type="button" disabled={!d.lastId} onClick={() => d.lastId && setJumpId(d.lastId)} className="flex w-full items-center gap-3 py-3.5 text-left active:bg-slate-50">
                  <Avatar name={d.name} tone="orange" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold text-slate-900">{d.name}</span>
                    <span className="block truncate text-xs text-slate-500">Préstamo · {longDay(d.last)}</span>
                  </span>
                  <b className="amount shrink-0 text-[15px] font-semibold tabular-nums text-orange-700">{eur(d.total, 2)}</b>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <PersonSheet person={person} onClose={() => setOpenKey(null)} onOpenMovement={setJumpId} />
      {jumpId && <MovementDetailSheet item={all.data?.items.find((t) => t.id === jumpId) ?? null} items={all.data?.items} onClose={() => setJumpId(null)} />}
    </div>
  );
}

/** El detalle de una persona: lo que te debe, cada deuda con su «Resolver». */
function PersonSheet({ person, onClose, onOpenMovement }: { person: Debtor | null; onClose: () => void; onOpenMovement: (id: string) => void }) {
  const [resolving, setResolving] = useState<Debt | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => { if (!toast) return; const t = window.setTimeout(() => setToast(null), 4000); return () => window.clearTimeout(t); }, [toast]);
  return (
    <>
      <BottomSheet open={!!person && !resolving} onClose={onClose} title={person?.name ?? "Deuda"} subtitle={person ? `Te debe ${eur(person.total, 2)}` : undefined} tall>
        {person && (
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <div className="flex items-center gap-3">
              <Avatar name={person.name} big />
              <span className="min-w-0 flex-1">
                <span className="block text-xs text-slate-500">Te debe</span>
                <span className="amount block text-2xl font-semibold tabular-nums text-slate-900">{eur(person.total, 2)}</span>
              </span>
            </div>
            {toast && <p className="mt-3 text-sm text-emerald-700">{toast}</p>}
            <ul className="mt-4 divide-y divide-slate-100 border-y border-slate-100">
              {person.items.map((i) => (
                <li key={`${i.kind}-${i.id}`} className="py-3">
                  <button type="button" onClick={() => onOpenMovement(i.id)} className="flex w-full items-center gap-3 text-left">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] text-slate-900">{i.title}</span>
                      <span className="block truncate text-xs text-slate-500">
                        {i.kind === "prestamo" ? "Préstamo" : "Gasto compartido"} · {longDay(i.date)}{i.pending < i.total - 0.005 ? ` · de ${eur(i.total, 2)}` : ""}
                      </span>
                    </span>
                    <span className="amount shrink-0 text-[15px] font-semibold tabular-nums text-slate-900">{eur(i.pending, 2)}</span>
                  </button>
                  <button type="button" onClick={() => setResolving(i)} className="mt-2 rounded-full bg-blue-50 px-3.5 py-1.5 text-sm font-semibold text-blue-700 active:bg-blue-100">Resolver</button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </BottomSheet>
      {person && resolving && (
        <ResolveSheet person={person} debt={resolving} onClose={() => setResolving(null)}
          onDone={(text) => { setResolving(null); setToast(text); refreshFinance(); }}
          onOpenMovement={(id) => { setResolving(null); onOpenMovement(id); }} />
      )}
    </>
  );
}

/**
 * Resolver una deuda: «Me lo ha pagado» (Bizum o transferencia: eliges el ingreso de la lista; efectivo: el importe)
 * o «No era una deuda» (un gasto compartido deja de estar dividido; un préstamo se abre para cambiarlo).
 */
function ResolveSheet({ person, debt, onClose, onDone, onOpenMovement }: {
  person: Debtor; debt: Debt; onClose: () => void; onDone: (text: string) => void; onOpenMovement: (id: string) => void;
}) {
  const [step, setStep] = useState<"menu" | "how" | "bizum" | "transferencia" | "cash">("menu");
  const [cash, setCash] = useState(String(debt.pending).replace(".", ","));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const listing = step === "bizum" || step === "transferencia";
  const incoming = useFinance<{ items: Incoming[] }>(listing ? `debts/incoming?type=${step}&person=${encodeURIComponent(person.name)}` : null);
  const run = async (fn: () => Promise<unknown>, text: string) => {
    setBusy(true); setErr(null);
    try { await fn(); onDone(text); } catch (e) { setErr(errorText(e)); setBusy(false); }
  };
  const pick = (t: Incoming) => run(
    () => (debt.kind === "prestamo" ? fapi("debt/loan-repay", { id: t.id, name: person.name }) : fapi("transaction/refund", { id: t.id, refundOf: debt.id })),
    `Pagado con ${step === "bizum" ? "un Bizum" : "una transferencia"} de ${eur(t.amount, 2)}`,
  );
  const payCash = () => {
    const t = cash.trim().replace(/\s|€/g, "");
    const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
    if (!Number.isFinite(n) || n <= 0) { setErr("Escribe cuánto te dio"); return; }
    // Se suma a lo que ya te hubiera dado en efectivo de esta deuda (como mucho, lo que falta).
    void run(() => fapi("debt/cash", { id: debt.id, add: Math.round(Math.min(n, debt.pending) * 100) / 100 }), `Pagado en efectivo: ${eur(Math.min(n, debt.pending), 2)}`);
  };
  const notDebt = () => (debt.kind === "prestamo"
    ? onOpenMovement(debt.id)
    : void run(() => fapi("transaction/owed", { id: debt.id, amount: null }), "Ya no cuenta como deuda"));
  const option = "flex w-full items-center gap-3 rounded-xl px-1 py-3 text-left active:bg-slate-50";
  const title = step === "menu" ? "Resolver" : step === "how" ? "¿Cómo te lo pagó?" : step === "cash" ? "En efectivo" : step === "bizum" ? "¿Qué Bizum fue?" : "¿Qué transferencia fue?";

  return (
    <BottomSheet open onClose={onClose} title={title} subtitle={`${debt.title} · ${eur(debt.pending, 2)} · ${person.name}`} tall={listing}>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {step === "menu" && (
          <ul className="divide-y divide-slate-100">
            <li><button type="button" onClick={() => setStep("how")} className={option}>
              <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold text-slate-900">Me lo ha pagado</span><span className="block text-xs text-slate-500">Por Bizum, transferencia o en efectivo</span></span>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
            </button></li>
            <li><button type="button" onClick={notDebt} disabled={busy} className={option}>
              <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold text-slate-900">No era una deuda</span>
                <span className="block text-xs text-slate-500">{debt.kind === "prestamo" ? "Abre el movimiento para cambiar qué es" : "Deja de estar dividido: el gasto es entero tuyo"}</span></span>
              {busy ? <Loader2 className="h-4 w-4 animate-spin text-slate-400" /> : <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />}
            </button></li>
          </ul>
        )}
        {step === "how" && (
          <ul className="divide-y divide-slate-100">
            {([["bizum", Smartphone, "Bizum", "Elige el Bizum que te hizo"], ["transferencia", ArrowLeftRight, "Transferencia", "Elige la transferencia que te hizo"], ["cash", Banknote, "Efectivo", "Sin movimiento en el banco"]] as const).map(([k, Icon, label, hint]) => (
              <li key={k}><button type="button" onClick={() => setStep(k)} className={option}>
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] bg-slate-100 text-slate-600" aria-hidden="true"><Icon className="h-5 w-5" /></span>
                <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold text-slate-900">{label}</span><span className="block text-xs text-slate-500">{hint}</span></span>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
              </button></li>
            ))}
          </ul>
        )}
        {listing && (
          !incoming.data ? <SkeletonList rows={4} /> : !incoming.data.items.length ? (
            <p className="py-6 text-center text-sm text-slate-500">No encuentro {step === "bizum" ? "Bizums" : "transferencias"} recibidos sin asignar en los últimos 4 meses.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {incoming.data.items.map((t) => (
                <li key={t.id}><button type="button" disabled={busy} onClick={() => void pick(t)} className={option}>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] text-slate-900">{t.title}</span>
                    <span className="block truncate text-xs text-slate-500">{longDay(t.date)}{t.match ? ` · menciona a ${person.name}` : ""}</span>
                  </span>
                  <span className={`amount shrink-0 text-[15px] font-semibold tabular-nums ${t.match ? "text-emerald-700" : "text-slate-900"}`}>+{eur(t.amount, 2)}</span>
                </button></li>
              ))}
            </ul>
          )
        )}
        {step === "cash" && (
          <form onSubmit={(e) => { e.preventDefault(); payCash(); }} className="space-y-3">
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-slate-800">¿Cuánto te dio?</span>
              <span className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-100">
                <input inputMode="decimal" value={cash} onChange={(e) => { setCash(e.target.value); setErr(null); }} className="min-w-0 flex-1 bg-transparent py-3 text-base tabular-nums text-slate-900 outline-none" />
                <span className="text-base text-slate-400">€</span>
              </span>
            </label>
            <button type="submit" disabled={busy} className="w-full rounded-xl bg-blue-600 py-3 text-sm font-semibold text-white active:bg-blue-700 disabled:opacity-60">{busy ? "Guardando…" : "Me lo ha pagado"}</button>
          </form>
        )}
        {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
      </div>
    </BottomSheet>
  );
}
