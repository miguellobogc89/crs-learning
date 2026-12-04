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

/**
 * Inicio: solo el Resumen (cómo va tu dinero, la rentabilidad, lo abierto y lo último). Lo que antes eran pestañas
 * de Inicio vive en su sitio: Operadores en Agentes, Actividad en Agentes → Actividad y Mercado en Mercados →
 * Panorama. Los enlaces antiguos (?vista=…) llevan allí.
 */
const MOVED: Record<string, string> = {
  operadores: "/trading/agentes",
  actividad: "/trading/agentes?vista=actividad",
  mercado: "/trading/mercados?tab=panorama",
};

export function HomePanel() {
  const router = useRouter();
  const params = useSearchParams();
  const moved = MOVED[params.get("vista") ?? ""];
  useEffect(() => {
    if (moved) router.replace(moved);
  }, [moved, router]);
  if (moved) return <LoadingCard />;
  return <SummaryPanel tabs={null} />;
}
