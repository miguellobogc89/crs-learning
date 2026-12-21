"use client";
import { Suspense } from "react";
import { TradingSkeleton } from "@/components/trading/skeletons";
import { AccountsPanel } from "./accounts-panel";
import { ConnectionsPanel } from "./connections-panel";
import { DocumentsPanel } from "./documents-panel";
import { ListsPanel } from "./lists-panel";
import { DebtsPanel } from "./debts-panel";
import { CopilotPanel } from "./copilot-panel";
import { HomePanel } from "./home-panel";
import { LabHome } from "./lab-home";
import { MovementsPanel } from "./movements-panel";
import { PlanPanel } from "./plan-panel";
import { SettingsPanel } from "./settings-panel";
import { isFittedTab, type FinanceTab } from "./tabs";

export function FinanceWorkspace({ tab }: { tab: FinanceTab }) {
  const body =
    tab === "inicio" ? <HomePanel />
    : tab === "movimientos" ? <MovementsPanel />
    : tab === "plan" ? <PlanPanel />
    : tab === "copiloto" ? <CopilotPanel />
    : tab === "listas" ? <ListsPanel />
    : tab === "deudas" ? <DebtsPanel />
    : tab === "documentos" ? <DocumentsPanel />
    : tab === "cuentas" ? <AccountsPanel />
    : tab === "conexiones" ? <ConnectionsPanel />
    : tab === "laboratorio" ? <LabHome />
    : <SettingsPanel />;
  const fitted = isFittedTab(tab);
  return (
    <Suspense fallback={<TradingSkeleton />}>
      <div className={fitted ? "flex h-full min-h-0 flex-col" : "space-y-4"}>{fitted ? <div className="min-h-0 flex-1">{body}</div> : body}</div>
    </Suspense>
  );
}
