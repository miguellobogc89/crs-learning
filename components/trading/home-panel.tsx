"use client";
// Inicio: tú contra los agentes, en una tabla con el estilo de Oportunidades. La actividad de los
// agentes vive en su propia sección («Actividad»).
import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Bitcoin, Bot, User } from "lucide-react";
import type { getPortfolio } from "@/lib/trading/agents/copy";
import type { TradingStatus } from "./navigation";
import type { getAgents } from "@/lib/trading/agents/service";
import { api, eur, errorText, pct } from "./format";
import { useTradingRefresh, useWarmStart } from "./navigation";
import { OpenAccount } from "./open-account";
import { AVATAR, cap, ErrorNote, LoadingCard, PILL, ReturnPill } from "./ui";
import { DataTable, Money, Segmented, sinceText, type Col, type TableSort } from "./table";
import { ActivityPanel } from "./activity-panel";
import { SummaryPanel } from "./summary-panel";
import { MarketOverviewPanel } from "./market-overview-panel";
import { AgentSheet } from "./agent-sheet";
import { MirrorModal } from "./mirror-modal";
import { TableToolbar } from "@/components/ui/table-toolbar";

type Portfolio = Awaited<ReturnType<typeof getPortfolio>>;
type Agents = Awaited<ReturnType<typeof getAgents>> & { canCopy?: boolean };

export { AGENT_DOT } from "./ui";

/** Patrimonio en la cabecera de Inicio, consultado desde el estado ligero del módulo. */
export function HomeBalance() {
  const [status, setStatus] = useState<TradingStatus | null>(null);
  const load = useCallback(() => {
    api<TradingStatus>("status").then(setStatus).catch(() => undefined);
  }, []);
  useEffect(() => { load(); }, [load]);
  useTradingRefresh(load);

  if (!status?.opened) return null;
  return (
    <div className="flex flex-wrap items-center justify-end gap-3" aria-label="Mi patrimonio virtual">
      <span className="whitespace-nowrap text-2xl font-bold tracking-tight tabular-nums text-slate-950 sm:text-3xl">
        {eur(status.equity, 2)}
      </span>
      <ReturnPill value={status.returnPct} big />
    </div>
  );
}

export const ago = (iso: string) => {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 60) return `hace ${Math.max(1, mins)} min`;
  if (mins < 24 * 60) return `hace ${Math.round(mins / 60)} h`;
  return new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", timeZone: "Europe/Madrid" }).format(new Date(iso));
};

type View = "resumen" | "operadores" | "actividad" | "mercado";
const VIEW_URL: Record<View, string> = {
  resumen: "/trading/inicio",
  operadores: "/trading/inicio?vista=operadores",
  actividad: "/trading/inicio?vista=actividad",
  mercado: "/trading/inicio?vista=mercado",
};

export function HomePanel() {
  // Inicio es solo el Resumen: Operadores, Actividad y Mercado sobraban (04/12/2026).
  return <SummaryPanel tabs={null} />;
}
