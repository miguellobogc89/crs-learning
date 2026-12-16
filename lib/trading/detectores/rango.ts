// lib/trading/detectores/rango.ts
// Detector de rango del día (ver rango-core.ts): velas diarias de cada moneda de CENTINELA, decisión diaria guardada en
// trading_detector_signals (detector «rango», mercado = moneda) y su nota al terminar el día.
import "server-only";
import { prisma } from "@/lib/prisma";
import { dailyBars, tickers } from "../kamikaze/market";
import { BIG_COINS } from "../kamikaze/roster";
import { classifyRange, decideRanges, rangeOf, RANGE_VERSION, type DayBar } from "./rango-core";

const DETECTOR = "rango";
const DAY = 86_400_000;

export async function runRange(): Promise<Record<string, { decided: number; scored: number; today: string | null }>> {
  const market = await tickers();
  const today = new Date(Math.floor(Date.now() / DAY) * DAY).toISOString().slice(0, 10);
  const out: Record<string, { decided: number; scored: number; today: string | null }> = {};
  for (const coin of BIG_COINS) {
    try {
      const t = market.find((x) => x.base === coin && x.pair.endsWith("EUR")) ?? market.find((x) => x.base === coin);
      if (!t) continue;
      const bars: DayBar[] = (await dailyBars(t.pair, 600))
        .map((b) => ({ day: new Date(b.t).toISOString().slice(0, 10), o: b.o, h: b.h, l: b.l, c: b.c }))
        .filter((b) => b.day < today && b.o > 0);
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
