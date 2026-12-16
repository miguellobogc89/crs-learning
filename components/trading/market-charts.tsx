"use client";
// Mercado · arriba del todo (16/12/2026): Bitcoin y, a su derecha, el S&P 500, con velas de 1 hora en adelante, para
// ver cómo van los dos (los agentes de cripto se mueven con Bitcoin y, en parte, con la bolsa de EE. UU.).
import { useCallback, useEffect, useState } from "react";
import { CandleChart, type ChartCandle } from "./candle-chart";
import { api, num } from "./format";
import { useTradingRefresh } from "./navigation";

type Interval = "1h" | "4h" | "1d" | "1w";
const IVS: { key: Interval; label: string; bars: number }[] = [
  { key: "1h", label: "1H", bars: 120 },
  { key: "4h", label: "4H", bars: 120 },
  { key: "1d", label: "1D", bars: 180 },
  { key: "1w", label: "1S", bars: 156 },
];

function sma(values: number[], n: number) {
  let sum = 0;
  return values.map((v, i) => {
    sum += v;
    if (i >= n) sum -= values[i - n];
    return i >= n - 1 ? sum / n : null;
  });
}

function Panel({ activo, title, unit }: { activo: "btc" | "sp500"; title: string; unit: string }) {
  const [iv, setIv] = useState<Interval>("1h");
  const [data, setData] = useState<ChartCandle[] | null>(null);
  const [error, setError] = useState(false);
  const load = useCallback(() => {
    setError(false);
    api<ChartCandle[]>(`velas?activo=${activo}&intervalo=${iv}`).then(
      (d) => setData(d),
      () => setError(true),
    );
  }, [activo, iv]);
  useEffect(() => {
    setData(null);
    load();
  }, [load]);
  useTradingRefresh(load);
  useEffect(() => {
    const id = window.setInterval(load, 60_000);
    return () => window.clearInterval(id);
  }, [load]);

  const bars = IVS.find((x) => x.key === iv)!.bars;
  const all = data ?? [];
  const closes = all.map((c) => c.c);
  const start = Math.max(0, all.length - bars);
  const candles = all.slice(start);
  const m50 = sma(closes, 50).slice(start);
  const m200 = sma(closes, 200).slice(start);
  const last = candles[candles.length - 1];
  const first = candles[0];
  const chg = last && first ? (last.c / first.o - 1) * 100 : null;

  return (
    <section className="min-w-0 overflow-hidden rounded-2xl bg-white">
      <header className="flex flex-wrap items-center justify-between gap-2 px-1 pb-2">
        <div className="flex items-baseline gap-2">
          <h2 className="text-[15px] font-semibold text-slate-900">{title}</h2>
          {last && (
            <span className="text-sm tabular-nums text-slate-700">
              {num(last.c, activo === "btc" ? 0 : 2)} {unit}
              {chg !== null && <span className={chg >= 0 ? " text-emerald-600" : " text-red-600"}> {chg >= 0 ? "+" : ""}{num(chg, 2)} %</span>}
            </span>
          )}
        </div>
        <div role="group" aria-label={`Velas de ${title}`} className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-semibold">
          {IVS.map((x) => (
            <button key={x.key} type="button" aria-pressed={iv === x.key} onClick={() => setIv(x.key)} className={`rounded-md px-2.5 py-1 ${iv === x.key ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}>
              {x.label}
            </button>
          ))}
        </div>
      </header>
      {error && !data ? (
        <div className="flex h-[300px] items-center justify-center text-sm text-slate-500">No se pudieron cargar las velas.</div>
      ) : !data ? (
        <div className="h-[300px] animate-pulse rounded-xl bg-slate-50" />
      ) : (
        <CandleChart candles={candles} sma50={m50} sma200={m200} height={300} intraday={iv === "1h" || iv === "4h"} ranges={false} />
      )}
    </section>
  );
}

export function MarketCharts() {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Panel activo="btc" title="Bitcoin" unit="€" />
      <Panel activo="sp500" title="S&P 500" unit="pts" />
    </div>
  );
}
