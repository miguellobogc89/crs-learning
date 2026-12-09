import { Segmented, Stat } from "./ui";
import type { ReactNode } from "react";
import { RefreshCw, Users } from "lucide-react";
import { block as panel, eur, tone } from "./format";
import { EquityChart } from "./equity-chart";

type Period = { key: string; label: string };

export function PortfolioBalance<T extends string>({
  total, available, working, earned, earnedSince, points, initial, intraday,
  periods, period, onPeriodChange, refreshing, onRefresh, note, empty, setup, venues,
}: {
  /** Etiqueta pequeña sobre el saldo («Saldo total», «Dinero virtual»…). El título de la página ya dice dónde estás. */
  title: string;
  total: number;
  available: number;
  working: number;
  opportunities: number;
  earned: number;
  /** Desglose de la ganancia: agentes y tus operaciones (si se conoce). */
  earnedParts?: { agents: number; own: number };
  /** Desde cuándo cuenta la ganancia (ISO), si no es desde siempre. */
  earnedSince?: string | null;
  returnPct: number | null;
  points: { day: string; equity: number }[];
  initial: number;
  intraday?: boolean;
  periods: (Period & { key: T })[];
  period: T;
  onPeriodChange: (period: T) => void;
  refreshing: boolean;
  onRefresh: () => void;
  /** Aclaración de la gráfica: va en el «i» del periodo, no como texto suelto. */
  note: string;
  empty: string;
  setup?: ReactNode;
  /** Desglose por exchange (Mi cartera). */
  venues?: ReactNode;
}) {
  // Mismo orden y estilo que Inicio: saldo, gráfica, periodo a todo el ancho y, debajo, las cifras.
  const kpis = [
    { label: "Disponible", value: available, tip: "Sin repartir: ni en agentes ni en operaciones tuyas", result: false },
    { label: "En agentes", value: working, tip: "Lo que tienen tus agentes", result: false },
    { label: earnedSince ? `Ganancia · desde ${new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", timeZone: "Europe/Madrid" }).format(new Date(earnedSince))}` : "Ganancia", value: earned, tip: "Resultado de tus agentes, cerrado y abierto, sin contar ingresos", result: true },
  ];

  return (
    <section className={panel}>
      {setup ?? (
        <>
          <div className="flex items-end justify-between gap-3">
            <span className="text-4xl font-bold tracking-tight tabular-nums text-slate-900">{eur(total, 2)}</span>
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              title="Actualizar saldo y gráfica"
              aria-label="Actualizar"
              className="mb-1 flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
            </button>
          </div>
          <div className="mt-4" title={note}>
            <EquityChart points={points} initial={initial} height={170} ranges={false} intraday={intraday} balanceOnly flush empty={empty} />
          </div>
          <div className="mt-3">
            <Segmented full="always" label="Periodo del gráfico" value={period} onChange={onPeriodChange} options={periods.map(({ key, label }) => ({ value: key, label }))} />
          </div>
          <div className="mt-3 grid grid-cols-3 gap-3 sm:gap-2">
            {kpis.map((kpi) => (
              <Stat
                key={kpi.label}
                title={kpi.tip}
                label={kpi.label}
                value={`${kpi.result && kpi.value >= 0 ? "+" : ""}${eur(kpi.value, 2)}`}
                valueClass={kpi.result ? tone(kpi.value) : "text-slate-900"}
              />
            ))}
          </div>
          {venues && <div className="mt-4 border-t border-slate-100 pt-3">{venues}</div>}
        </>
      )}
    </section>
  );
}

export function PortfolioColumns({ opportunities, agents }: { opportunities: ReactNode; agents: ReactNode }) {
  // En móvil, tus agentes arriba (gestionar a mano) y la actividad debajo; en escritorio, actividad a la izquierda.
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
      <div className="order-2 flex min-w-0 flex-col lg:order-1">{opportunities}</div>
      <div className="order-1 min-w-0 lg:order-2 lg:self-start">{agents}</div>
    </div>
  );
}

export function PortfolioAgents({ count, action, children }: { count?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className={`${panel} lg:self-start`}>
      <div className="flex items-center justify-between gap-2 px-1 pb-2">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold text-slate-900">
          <Users className="h-4 w-4 text-slate-500" /> Tus agentes
          {count && <span className="font-normal text-slate-400">· {count}</span>}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function PortfolioOpportunities({ children }: { children: ReactNode }) {
  return <section className={`${panel} flex flex-col`}>{children}</section>;
}
