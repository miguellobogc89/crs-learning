// lib/trading/detectores/rango.ts
// Detector de rango del día (ver rango-core.ts): velas diarias de cada moneda de CENTINELA, decisión diaria guardada en
// trading_detector_signals (detector «rango», mercado = moneda) y su nota al terminar el día.
import "server-only";
import { prisma } from "@/lib/prisma";
import { dailyBars, tickers } from "../kamikaze/market";
import { BIG_COINS } from "../kamikaze/roster";
import { classifyRange, decideRanges, RANGE_EXTRA, rangeOf, RANGE_VERSION, type DayBar } from "./rango-core";

const DETECTOR = "rango";
const DAY = 86_400_000;

/** Velas diarias de Yahoo (sesiones ya cerradas). */
async function yahooBars(symbol: string, today: string): Promise<DayBar[]> {
  const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=2y&includePrePost=false`, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; Crussader/1.0)", Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Yahoo ${res.status} para ${symbol}`);
  const j = (await res.json()) as { chart: { result?: { timestamp?: number[]; indicators: { quote: { open: (number | null)[]; high: (number | null)[]; low: (number | null)[]; close: (number | null)[] }[] } }[] } };
  const r = j.chart.result?.[0];
  const q = r?.indicators.quote[0];
  if (!r?.timestamp || !q) return [];
  const out: DayBar[] = [];
  r.timestamp.forEach((t, i) => {
    const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i];
    const day = new Date(t * 1000).toISOString().slice(0, 10);
    if (o && h && l && c && o > 0 && l > 0 && day < today && (!out.length || out[out.length - 1].day !== day)) out.push({ day, o, h, l, c });
  });
  return out;
}

export async function runRange(): Promise<Record<string, { decided: number; scored: number; today: string | null }>> {
  const market = await tickers();
  const today = new Date(Math.floor(Date.now() / DAY) * DAY).toISOString().slice(0, 10);
  const out: Record<string, { decided: number; scored: number; today: string | null }> = {};
  for (const coin of [...BIG_COINS, ...RANGE_EXTRA.map((x) => x.key)]) {
    try {
      const extra = RANGE_EXTRA.find((x) => x.key === coin);
      let bars: DayBar[];
      if (extra) bars = await yahooBars(extra.yahoo, today);
      else {
        const t = market.find((x) => x.base === coin && x.pair.endsWith("EUR")) ?? market.find((x) => x.base === coin);
        if (!t) continue;
        bars = (await dailyBars(t.pair, 600))
          .map((b) => ({ day: new Date(b.t).toISOString().slice(0, 10), o: b.o, h: b.h, l: b.l, c: b.c }))
          .filter((b) => b.day < today && b.o > 0);
      }
      const all = decideRanges(bars).slice(-400);
      const have = new Set(
        (await prisma.$queryRaw<{ day: string }[]>`SELECT day::text AS day FROM trading_detector_signals WHERE detector = ${DETECTOR} AND market = ${coin}`).map((r) => r.day),
      );
      let decided = 0;
      for (const d of all) {
        if (have.has(d.day) || d.day > today) continue;
        await prisma.$executeRaw`INSERT INTO trading_detector_signals (detector, market, day, version, state, horizon, inputs, rebuilt)
          VALUES (${DETECTOR}, ${coin}, ${d.day}::date, ${RANGE_VERSION}, ${d.state}, 1, ${JSON.stringify({ pred: d.pred, lo: d.lo, hi: d.hi })}::jsonb, ${d.day !== today})
          ON CONFLICT DO NOTHING`;
        decided++;
      }
      const byDay = new Map(bars.map((b) => [b.day, b]));
      const pending = await prisma.$queryRaw<{ day: string; state: string; inputs: { lo: number; hi: number } }[]>`
        SELECT day::text AS day, state, inputs FROM trading_detector_signals WHERE detector = ${DETECTOR} AND market = ${coin} AND score IS NULL`;
      let scored = 0;
      for (const p of pending) {
        const b = byDay.get(p.day);
        if (!b) continue;
        const real = rangeOf(b);
        const got = classifyRange(real, p.inputs.lo, p.inputs.hi);
        const rank = { estrecho: 0, normal: 1, ancho: 2 } as const;
        const big = Math.abs(rank[got] - rank[p.state as keyof typeof rank]) === 2;
        await prisma.$executeRaw`UPDATE trading_detector_signals SET score = ${JSON.stringify({ real, got, hit: got === p.state, big })}::jsonb, scored_at = now()
          WHERE detector = ${DETECTOR} AND market = ${coin} AND day = ${p.day}::date`;
        scored++;
      }
      out[coin] = { decided, scored, today: all.find((d) => d.day === today)?.state ?? null };
    } catch (e) {
      console.error("[rango]", coin, e);
      out[coin] = { decided: -1, scored: 0, today: null };
    }
  }
  return out;
}
