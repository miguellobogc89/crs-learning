// lib/trading/detectores/volatilidad.ts
// Detector de volatilidad (ver volatilidad-core.ts): datos de cada mercado, decisión diaria guardada en
// trading_detector_signals (detector «volatilidad») y nota cuando ya han pasado sus H días.
import "server-only";
import { prisma } from "@/lib/prisma";
import { tickers } from "../kamikaze/market";
import { loadIndex } from "../semaforo";
import { classify, decideAll, realizedFrom, VOL_MARKETS, VOL_VERSION, type VolMarket } from "./volatilidad-core";

const DETECTOR = "volatilidad";
const DAY = 86_400_000;
const YAHOO: Record<Exclude<VolMarket, "cripto">, string> = {
  sp500: "^GSPC", nasdaq: "^IXIC", dax: "^GDAXI", ibex: "^IBEX", nikkei: "^N225", ftse: "^FTSE", cac: "^FCHI", eurostoxx: "^STOXX50E",
  hangseng: "^HSI", oro: "GC=F", petroleo: "CL=F", plata: "SI=F", bonos: "TLT", eurusd: "EURUSD=X",
};

export async function yahooDaily(symbol: string): Promise<{ day: string; c: number }[]> {
  const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=5y&includePrePost=false`, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; Crussader/1.0)", Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Yahoo ${res.status} para ${symbol}`);
  const j = (await res.json()) as { chart: { result?: { timestamp?: number[]; indicators: { quote: { close: (number | null)[] }[] } }[] } };
  const r = j.chart.result?.[0];
  if (!r?.timestamp) return [];
  const today = new Date().toISOString().slice(0, 10);
  const out: { day: string; c: number }[] = [];
  r.timestamp.forEach((t, i) => {
    const c = r.indicators.quote[0].close[i];
    const day = new Date(t * 1000).toISOString().slice(0, 10);
    // Solo sesiones ya cerradas (la de hoy, si existe, aún puede moverse).
    if (c !== null && c > 0 && day < today) out.push({ day, c });
  });
  return out.filter((x, i) => i === 0 || x.day !== out[i - 1].day);
}

async function closesOf(market: VolMarket): Promise<{ day: string; c: number }[]> {
  if (market === "cripto") {
    const ix = await loadIndex(await tickers(), 999);
    return [...ix.level.entries()].sort((a, b) => a[0] - b[0]).map(([t, c]) => ({ day: new Date(t).toISOString().slice(0, 10), c }));
  }
  return yahooDaily(YAHOO[market]);
}

/** Guarda las decisiones que falten (las pasadas, marcadas «rebuilt») y puntúa las que ya pueden puntuarse. */
export async function runVolatility(): Promise<Record<string, { decided: number; scored: number; today: string | null }>> {
  const out: Record<string, { decided: number; scored: number; today: string | null }> = {};
  const vix = new Map((await yahooDaily("^VIX").catch(() => [])).map((x) => [x.day, x.c]));
  const today = new Date(Math.floor(Date.now() / DAY) * DAY).toISOString().slice(0, 10);
  for (const m of VOL_MARKETS) {
    try {
      const closes = await closesOf(m.key);
      const all = decideAll(closes, m.horizon, m.year, m.key === "nasdaq" ? vix : undefined).slice(-420);
      const have = new Set(
        (await prisma.$queryRaw<{ day: string }[]>`SELECT day::text AS day FROM trading_detector_signals WHERE detector = ${DETECTOR} AND market = ${m.key}`).map((r) => r.day),
      );
      let decided = 0;
      for (const d of all) {
        if (have.has(d.day) || d.day > today) continue;
        await prisma.$executeRaw`INSERT INTO trading_detector_signals (detector, market, day, version, state, horizon, inputs, rebuilt)
          VALUES (${DETECTOR}, ${m.key}, ${d.day}::date, ${VOL_VERSION}, ${d.state}, ${m.horizon}, ${JSON.stringify({ pred: d.pred, lo: d.lo, hi: d.hi })}::jsonb, ${d.day !== today})
          ON CONFLICT DO NOTHING`;
        decided++;
      }
      // Nota: con lo guardado (previsión y tercios del día), cuando ya han pasado sus H días.
      const pending = await prisma.$queryRaw<{ day: string; state: string; inputs: { lo: number; hi: number } }[]>`
        SELECT day::text AS day, state, inputs FROM trading_detector_signals WHERE detector = ${DETECTOR} AND market = ${m.key} AND score IS NULL`;
      let scored = 0;
      for (const p of pending) {
        const real = realizedFrom(closes, p.day, m.horizon);
        if (real === null) continue;
        const got = classify(real, p.inputs.lo, p.inputs.hi);
        const rank = { tranquilo: 0, normal: 1, agitado: 2 } as const;
        const big = Math.abs(rank[got] - rank[p.state as keyof typeof rank]) === 2;
        await prisma.$executeRaw`UPDATE trading_detector_signals SET score = ${JSON.stringify({ real, got, hit: got === p.state, big })}::jsonb, scored_at = now()
          WHERE detector = ${DETECTOR} AND market = ${m.key} AND day = ${p.day}::date`;
        scored++;
      }
      out[m.key] = { decided, scored, today: all.find((d) => d.day === today)?.state ?? null };
    } catch (e) {
      console.error("[volatilidad]", m.key, e);
      out[m.key] = { decided: -1, scored: 0, today: null };
    }
  }
  return out;
}

export type VolRow = { day: string; state: string; pred: number; lo: number; hi: number; real: number | null; got: string | null; hit: boolean | null; big: boolean | null };

export async function listVolatility(market: VolMarket, limit = 420): Promise<VolRow[]> {
  return listDetector(DETECTOR, market, limit);
}

/** Decisiones guardadas de cualquier detector del equipo en un mercado, de la más antigua a la más reciente. */
export async function listDetector(detector: string, market: string, limit = 420): Promise<VolRow[]> {
  const rows = await prisma.$queryRaw<{ day: string; state: string; inputs: { pred: number; lo: number; hi: number }; score: { real: number; got: string; hit: boolean; big: boolean } | null }[]>`
    SELECT day::text AS day, state, inputs, score FROM trading_detector_signals WHERE detector = ${detector} AND market = ${market} ORDER BY day DESC LIMIT ${limit}`;
  return rows.reverse().map((r) => ({ day: r.day, state: r.state, ...r.inputs, real: r.score?.real ?? null, got: r.score?.got ?? null, hit: r.score?.hit ?? null, big: r.score?.big ?? null }));
}

/** Estado del detector de volatilidad de cripto para hoy (la última decisión guardada que no sea del futuro). */
export async function cryptoVolState(): Promise<"tranquilo" | "normal" | "agitado" | null> {
  const r = await prisma.$queryRaw<{ state: string }[]>`
    SELECT state FROM trading_detector_signals WHERE detector = 'volatilidad' AND market = 'cripto' AND day <= current_date ORDER BY day DESC LIMIT 1`;
  const st = r[0]?.state;
  return st === "tranquilo" || st === "normal" || st === "agitado" ? st : null;
}

/** Factor de volumen de un agente con «volSizing» (V v1): ×1,2 normal o tranquilo, ×0,6 agitado; ×1 si no hay dato. */
export async function volumeFactor(volSizing: string | undefined): Promise<number> {
  if (volSizing !== "V v1") return 1;
  const st = await cryptoVolState().catch(() => null);
  return st === null ? 1 : st === "agitado" ? 0.6 : 1.2;
}
