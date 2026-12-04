"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { ActivityPanel } from "./activity-panel";
import { PageTabs } from "./ui";
import type { getOverview } from "@/lib/trading/service";
import { CarteraPanel } from "./cartera-panel";
import { AgentsPanel } from "./agents-panel";
import { FaroPanel } from "./faro-panel";
import { HomePanel } from "./home-panel";
import { IntegrationsPanel } from "./integrations-panel";
import { MarketsPanel } from "./markets-panel";
import { PortfolioPanel } from "./portfolio-panel";
import { PushSettingsPanel } from "./push-settings";
import { ShellMeta } from "./shell";
import { VIRTUAL_PORTFOLIO_TITLE, isFittedTab, type TradingTab } from "./tabs";

export type Overview = Awaited<ReturnType<typeof getOverview>> & { canManage: boolean };

export function TradingWorkspace({ tab, virtual = false }: { tab: TradingTab; virtual?: boolean }) {
  const router = useRouter();
  let body: React.ReactNode = null;
  if (tab === "inicio") body = <HomePanel />;
  else if (tab === "oportunidades") body = <FaroPanel />;
  else if (tab === "cartera") {
    body = virtual ? (
      <>
        <ShellMeta title={VIRTUAL_PORTFOLIO_TITLE} />
        <PortfolioPanel onOpenChart={(symbol) => router.push(`/trading/mercados?${new URLSearchParams({ tab: "valores", symbol })}`)} />
      </>
    ) : <CarteraPanel />;
  }
  else if (tab === "agentes") body = <AgentsHub />;
  else if (tab === "mercados") body = <MarketsPanel />;
  else if (tab === "integraciones") body = <IntegrationsPanel />;
  else if (tab === "notificaciones") body = <PushSettingsPanel />;

  const fitted = isFittedTab(tab);
  return (
    <div className={fitted ? "flex h-full min-h-0 flex-col gap-4" : "space-y-4"}>
      {fitted ? <div className="min-h-0 flex-1">{body}</div> : body}
    </div>
  );
}

/** Agentes: los agentes (con su clasificación) y, en otra pestaña, lo que han ido haciendo (Actividad). */
function AgentsHub() {
  const params = useSearchParams();
  const view = params.get("vista") === "actividad" ? "actividad" : "agentes";
  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <PageTabs
        label="Vistas de Agentes"
        value={view}
        href={(v) => (v === "actividad" ? "/trading/agentes?vista=actividad" : "/trading/agentes")}
        tabs={[
          { value: "agentes", label: "Agentes" },
          { value: "actividad", label: "Actividad" },
        ]}
      />
      <div className="min-h-0 flex-1">{view === "actividad" ? <ActivityPanel /> : <AgentsPanel />}</div>
    </div>
  );
}
