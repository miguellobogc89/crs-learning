"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ShellMeta } from "./shell";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { api, errorText } from "./format";
import { useTradingRefresh } from "./navigation";
import { UniversePanel } from "./portfolio-panel";
import { MarketPanel } from "./market-panel";
import { NewsPanel } from "./news-panel";
import { LibraryPanel } from "./library-panel";
import { ErrorNote, LoadingCard, PageTabs } from "./ui";
import { PulsePanel } from "./pulse-panel";
import { SemaforoHistory } from "./semaforo-history";
import { MarketCharts } from "./market-charts";
import { RangeHistory, VolatilityHistory } from "./volatility-history";
import type { Overview } from "./trading-workspace";

// Mercado (9/12/2026): el resumen del mercado y, en pestañas, el buscador de valores, noticias y aprende
// (antes «Valores» era otra entrada del menú).
type MarketTab = "resumen" | "valores" | "noticias" | "aprende";
const BASE = "/trading/mercado";
const TABS: { key: MarketTab; label: string }[] = [
  { key: "resumen", label: "Resumen" },
  { key: "valores", label: "Valores" },
  { key: "noticias", label: "Noticias" },
  { key: "aprende", label: "Aprende" },
];

export function MarketsPanel() {
  const router = useRouter();
  const params = useSearchParams();
  const requested = params.get("tab");
  const active: MarketTab = TABS.some((t) => t.key === requested) ? (requested as MarketTab) : "resumen";
  const symbol = active === "valores" ? params.get("symbol") : null;
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // El análisis completo solo se consulta al abrir el gráfico. Noticias y Aprende no dependen de él.
  const loadOverview = useCallback(async () => {
    if (!symbol) return;
    setLoading(true);
    setError(null);
    try {
      setOverview(await api<Overview>("overview"));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, [symbol]);
  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);
  useTradingRefresh(loadOverview);

  const openChart = (selected: string) => {
    router.push(`${BASE}?tab=valores&symbol=${encodeURIComponent(selected)}`);
  };
  const backToValues = () => router.push(`${BASE}?tab=valores`);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <PageTabs label="Vistas de Mercado" value={active} href={(k) => (k === "resumen" ? BASE : `${BASE}?tab=${k}`)} tabs={TABS.map((t) => ({ value: t.key, label: t.label }))} />

      <div className="pb-1 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain">
        {active === "resumen" ? (
          <PulsePanel
            tabs={null}
            lead={
              <>
                <MarketCharts />
                <SemaforoHistory />
                <VolatilityHistory />
                <RangeHistory />
              </>
            }
          />
        ) : active === "noticias" ? (
          <NewsPanel />
        ) : active === "aprende" ? (
          <LibraryPanel />
        ) : symbol ? (
          <div className="space-y-4">
            <ShellMeta title={symbol.replace(/-EUR$/, "")} back={{ href: `${BASE}?tab=valores`, label: "Valores" }} />
            <button
              type="button"
              onClick={backToValues}
              className="inline-flex items-center gap-2 text-sm font-semibold text-blue-700 hover:text-blue-900"
            >
              <ArrowLeft className="h-4 w-4" /> Volver a valores
            </button>
            {error && <ErrorNote>{error}</ErrorNote>}
            {loading && !overview ? (
              <LoadingCard />
            ) : overview && overview.instrumentsWithData === 0 ? (
              <div className="rounded-2xl bg-white p-6 text-sm text-slate-600">
                Aún no hay cotizaciones guardadas para mostrar gráficos y figuras.
              </div>
            ) : overview ? (
              <MarketPanel data={overview} symbol={symbol} onSymbol={openChart} />
            ) : !error ? (
              <LoadingCard />
            ) : null}
          </div>
        ) : (
          <UniversePanel onSelect={openChart} />
        )}
      </div>
    </div>
  );
}
