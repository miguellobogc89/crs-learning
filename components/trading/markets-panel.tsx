"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { api, errorText } from "./format";
import { useTradingRefresh } from "./navigation";
import { UniversePanel } from "./portfolio-panel";
import { MarketPanel } from "./market-panel";
import { NewsPanel } from "./news-panel";
import { LibraryPanel } from "./library-panel";
import { ErrorNote, LoadingCard, PageTabs } from "./ui";
import { MarketOverviewPanel } from "./market-overview-panel";
import type { Overview } from "./trading-workspace";

type MarketTab = "panorama" | "valores" | "noticias" | "aprende";
const TABS: { key: MarketTab; label: string }[] = [
  { key: "panorama", label: "Panorama" },
  { key: "valores", label: "Valores" },
  { key: "noticias", label: "Noticias" },
  { key: "aprende", label: "Aprende" },
];

export function MarketsPanel() {
  const router = useRouter();
  const params = useSearchParams();
  const requested = params.get("tab");
  const active: MarketTab = TABS.some((t) => t.key === requested) ? (requested as MarketTab) : "panorama";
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
    router.push(`/trading/mercados?tab=valores&symbol=${encodeURIComponent(selected)}`);
  };
  const backToValues = () => router.push("/trading/mercados?tab=valores");

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <PageTabs label="Vistas de Mercados" value={active} href={(k) => `/trading/mercados?tab=${k}`} tabs={TABS.map((t) => ({ value: t.key, label: t.label }))} />

      <div className="pb-1 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain">
        {active === "panorama" ? (
          <MarketOverviewPanel tabs={null} />
        ) : active === "noticias" ? (
          <NewsPanel />
        ) : active === "aprende" ? (
          <LibraryPanel />
        ) : symbol ? (
          <div className="space-y-4">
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
              <div className="rounded-2xl border border-slate-100 bg-white p-6 text-sm text-slate-600">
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
