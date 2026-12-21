"use client";
// Deudas (21/12/2026): lo que te deben, por persona o combinación tal como la escribiste al dividir un gasto («Javi»,
// «Luis o Javi»…), con los préstamos que hiciste (Palma); y, aparte, lo que debes tú. Solo lo pendiente. Cada gasto
// abre su movimiento, donde se enlaza el Bizum que te lo paga o se marca «Lo asumo yo».
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import type { debtsView } from "@/lib/finance/service";
import { eur } from "@/components/trading/format";
import { ErrorNote } from "@/components/trading/ui";
import { SkeletonList } from "@/components/trading/skeletons";
import { longDay, useFinance } from "./api";
import { MovementDetailSheet } from "./movement-detail";
import type { List } from "./movement-edit";

type View = Awaited<ReturnType<typeof debtsView>>;

const initials = (name: string) => name.split(/\s+/).filter((w) => /^[a-záéíóúñ]/i.test(w) && !/^(o|y|e)$/i.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";

export function DebtsPanel() {
  const { data, error } = useFinance<View>("debts");
  const [open, setOpen] = useState<string | null>(null);
  const [jumpId, setJumpId] = useState<string | null>(null);
  const all = useFinance<List>(jumpId ? "transactions?all=1" : null);
  if (error && !data) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <SkeletonList rows={4} />;
  const empty = !data.theyOwe.length && !data.youOwe.length;

  return (
    <div className="pb-6">
      <p className="text-sm font-medium text-slate-500">Te deben</p>
      <p className="amount mt-0.5 text-4xl font-semibold tabular-nums tracking-tight text-slate-900">{eur(data.totalTheyOwe, 2)}</p>
      {data.totalYouOwe > 0 && <p className="amount mt-1 text-sm text-orange-700">Y tú debes {eur(data.totalYouOwe, 2)}</p>}

      {empty && <p className="mt-8 text-center text-sm text-slate-500">Nadie te debe nada. Cuando dividas un gasto («Dividir con alguien» en un movimiento) o prestes dinero, saldrá aquí.</p>}

      {data.theyOwe.length > 0 && (
        <ul className="mt-5 divide-y divide-slate-100 border-t border-slate-100">
          {data.theyOwe.map((d) => {
            const isOpen = open === d.key;
            const shared = d.items.filter((i) => i.kind === "compartido").length;
            const loans = d.items.filter((i) => i.kind === "prestamo").length;
            return (
              <li key={d.key}>
                <button type="button" onClick={() => setOpen(isOpen ? null : d.key)} aria-expanded={isOpen} className="flex w-full items-center gap-3 py-3.5 text-left active:bg-slate-50">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-50 text-xs font-semibold text-blue-700" aria-hidden="true">{initials(d.name)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold text-slate-900">{d.name}</span>
                    <span className="block truncate text-xs text-slate-500">
                      {[shared ? (shared === 1 ? "1 gasto compartido" : `${shared} gastos compartidos`) : "", loans ? "préstamo" : ""].filter(Boolean).join(" · ")} · desde el {longDay(d.items[d.items.length - 1]?.date)}
                    </span>
                  </span>
                  <b className="amount shrink-0 text-[15px] font-semibold tabular-nums text-slate-900">{eur(d.total, 2)}</b>
                  <ChevronDown className={`h-4 w-4 shrink-0 text-slate-300 transition-transform ${isOpen ? "rotate-180" : ""}`} aria-hidden="true" />
                </button>
                {isOpen && (
                  <ul className="mb-3 ml-12 divide-y divide-slate-100">
                    {d.items.map((i) => (
                      <li key={`${i.kind}-${i.id}`}>
                        <button type="button" onClick={() => setJumpId(i.id)} className="flex w-full items-center gap-3 py-2.5 text-left">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm text-slate-900">{i.title}</span>
                            <span className="block truncate text-xs text-slate-500">
                              {longDay(i.date)}{i.pending < i.total - 0.005 ? ` · de ${eur(i.total, 2)}, faltan` : ""}
                            </span>
                          </span>
                          <span className="amount shrink-0 text-sm font-semibold tabular-nums text-slate-900">{eur(i.pending, 2)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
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
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-orange-50 text-xs font-semibold text-orange-700" aria-hidden="true">{initials(d.name)}</span>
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

      {jumpId && <MovementDetailSheet item={all.data?.items.find((t) => t.id === jumpId) ?? null} items={all.data?.items} onClose={() => setJumpId(null)} />}
    </div>
  );
}
