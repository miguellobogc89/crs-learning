"use client";
import type { getPortfolio } from "@/lib/trading/agents/copy";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Bot, Briefcase, ChevronRight, Flame, History, TrendingUp, ListChecks, Loader2, Pencil, RotateCcw, ShieldCheck, Wallet, X } from "lucide-react";
import type { accountDetail, PositionView } from "@/lib/trading/accounts";
import { PATTERN_LIBRARY } from "@/lib/trading/library";
import { refreshTrading, useTradingRefresh, useWarmStart } from "./navigation";
import { ErrorNote } from "./ui";
import { CarteraSkeleton } from "./skeletons";
import { CopiesPanel } from "./copies-panel";
import { PortfolioBalance, PortfolioColumns, PortfolioOpportunities } from "./portfolio-layout";
import { withLivePoint } from "./equity-chart";
import { AssetIcon } from "./asset-icon";
import { OpenAccount } from "./open-account";
import { PATTERN_SHORT, api, dayFmt, errorText, eur, eur0, field, ghost, int, num, panel, primary, th, tone } from "./format";

type Detail = Awaited<ReturnType<typeof accountDetail>>;
type VirtualPortfolio = Awaited<ReturnType<typeof getPortfolio>>;
type Instruments = {
  items: { symbol: string; name: string; sector: string | null; isIndex: boolean; active: boolean; lastCandle: string | null; lastError: string | null }[];
  canManage: boolean;
};

export function PortfolioPanel({ onOpenChart }: { onOpenChart: (symbol: string) => void }) {
  const [data, setData] = useState<Detail | null>(null);
  const [portfolio, setPortfolio] = useState<VirtualPortfolio | null>(null);
  const [chartPeriod, setChartPeriod] = useState<"7d" | "all">("7d");
  const [refreshing, setRefreshing] = useState(false);
  useWarmStart<Detail>("account", setData);
  useWarmStart<VirtualPortfolio>("portfolio", setPortfolio);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [account, totals] = await Promise.all([api<Detail>("account"), api<VirtualPortfolio>("portfolio")]);
      setData(account);
      setPortfolio(totals);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useTradingRefresh(load);


  if (!data || !portfolio)
    return error ? (
      <ErrorNote>{error}</ErrorNote>
    ) : (
      <CarteraSkeleton />
    );

  const s = data.summary;
  if (!s.opened) return <OpenAccount />;
  const total = portfolio.total;
  const points = withLivePoint(portfolio.equity, total.equity);
  const cutoff = Date.parse(points.at(-1)?.day ?? "") - 6 * 86_400_000;
  const recent = points.filter(({ day }) => new Date(day).getTime() >= cutoff);
  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  return (
    <div className="space-y-5">
      {error && <ErrorNote>{error}</ErrorNote>}
      <PortfolioBalance
        title="Dinero virtual"
        total={total.equity}
        available={total.available}
        working={total.invested + total.reserved}
        opportunities={s.invested}
        earned={total.equity - total.initialCapital}
        returnPct={total.returnPct}
        points={chartPeriod === "7d" ? recent : points}
        initial={total.initialCapital}
        periods={[{ key: "7d", label: "7 días" }, { key: "all", label: "Todo" }]}
        period={chartPeriod}
        onPeriodChange={setChartPeriod}
        refreshing={refreshing}
        onRefresh={() => void refresh()}
        note="Evolución diaria de tu cartera virtual, incluidas las copias de agentes."
        empty="La gráfica se completará cuando haya dos lecturas de patrimonio."
      />

      {/* La cartera virtual es solo para copiar agentes y probarlos: sin operativa propia. */}
      <CopiesPanel data={portfolio} />

    </div>
  );
}

export function UniversePanel({ onSelect }: { onSelect?: (symbol: string) => void }) {
  const onChanged = refreshTrading;
  const [data, setData] = useState<Instruments | null>(null);
  const [symbol, setSymbol] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<Instruments>("instruments").then(setData).catch((e) => setMsg(errorText(e))), []);
  useEffect(() => {
    void load();
  }, [load]);
  const run = async (body: unknown, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await api("instruments", body);
      setMsg(ok);
      await load();
      refreshTrading();
    } catch (e) {
      setMsg(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  if (!data) return null;
  const canManage = data.canManage;
  return (
    <section className={panel}>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <div>
          <h2 className="flex items-center gap-2 text-[15px] font-semibold text-slate-900">
                <ListChecks className="h-5 w-5 text-blue-600" /> Valores que se siguen
              </h2>
          <p className="text-xs text-slate-500">
            {data.items.filter((i) => i.active).length} activos. Símbolos de Yahoo Finance: «.MC» para la Bolsa de Madrid (p. ej. CIE.MC).
          </p>
        </div>
        {canManage && (
          <div className="flex items-center gap-2">
            <input className={`${field} w-36`} placeholder="Símbolo" value={symbol} onChange={(e) => setSymbol(e.target.value)} />
            <button type="button" className={ghost} disabled={busy || !symbol.trim()} onClick={() => run({ op: "add", symbol }, `${symbol.toUpperCase()} añadido; se descargará en la próxima actualización`)}>
              Añadir
            </button>
          </div>
        )}
      </header>
      {msg && <p className="border-b border-slate-100 px-4 py-2 text-sm text-slate-600">{msg}</p>}
      <div className="grid gap-px bg-slate-100 sm:grid-cols-2 lg:grid-cols-4">
        {data.items.map((i) => (
          <div key={i.symbol} className={`flex items-center justify-between gap-2 bg-white px-3 py-2 text-sm ${i.active ? "" : "opacity-50"}`}>
            <button
              type="button"
              onClick={() => onSelect?.(i.symbol)}
              disabled={!onSelect}
              aria-label={`Ver gráfico y figuras de ${i.name}`}
              className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg py-1 text-left enabled:cursor-pointer enabled:hover:text-blue-700 disabled:cursor-default"
            >
              <AssetIcon symbol={i.symbol} name={i.name} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-slate-800">{i.name}</span>
                <span className="block text-xs text-slate-500">
                  {i.symbol} · {i.lastError ? <span className="text-red-600">error</span> : i.lastCandle ? dayFmt(i.lastCandle) : "sin datos"}
                </span>
              </span>
              {onSelect && <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />}
            </button>
            {canManage && !i.isIndex && (
              <button
                type="button"
                className="text-xs text-blue-700 hover:underline disabled:opacity-50"
                disabled={busy}
                onClick={() => run({ op: "toggle", symbol: i.symbol, active: !i.active }, i.active ? `${i.symbol} desactivado` : `${i.symbol} activado`)}
              >
                {i.active ? "Quitar" : "Activar"}
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

/** Página de reglas: ajustes de la cartera y reinicio. */
