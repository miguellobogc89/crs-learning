// lib/trading/semaforo.ts
// SEMÁFORO (11/12/2026): agente que dice cada día en qué mercado estamos, para que los demás agentes sepan si toca
// operar. No compra ni vende: decide una vez al empezar el día (UTC), con los cierres diarios ya terminados, y guarda
// la decisión con todos sus datos en trading_market_signals. Pasada una semana, otra tarea rellena qué pasó después y
// si acertó, para poder medirlo y mejorarlo.
//
// Detector «H v1» (lab: regla «detectores»): índice de las monedas a partes iguales (las 40 de más volumen y las
// grandes). «flojo» si el índice está por debajo de su media de 20 días y ayer no subió más de un 2 %: se permiten
// cortos (con el stop ×2 gana los 6 años 2021-2026). «fuerte» si está por encima de su media y sube en 7 días: se
// permitirían largos (aún no lo sigue ninguno). «lateral» en lo demás: ni una cosa ni otra.
//
// «H v2» (13/12/2026, lab: regla «semaforo2»): además, no da cortos si la volatilidad de la última semana se ha
// disparado (más de 1,5 veces la de 60 días): suele ser el rebote tras un desplome. En 6 años: +14 % → +17 % al año
// y 5 de 6 años en positivo en vez de 4; aguanta con umbrales de 1,3 a 1,75.
//
// «H v3» (13/12/2026, lab: regla «semaforo2&posicion», funding de Binance desde 2020): tampoco da cortos si el funding
// medio de las monedas en los 3 días anteriores es negativo: mucha gente ya está en corto pagando por estarlo y suele
// venir un rebote que la barre. En 6 años: +14 % → +19 % al año y 6 de 6 años en positivo; aguanta midiéndolo de
// cuatro formas. Aquí se usa el funding de Kraken (perpetuos PF_): solo importa el signo.
import "server-only";
import { prisma } from "@/lib/prisma";
import { attackDays } from "./lab/swarm";
import { dailyCloses } from "./kamikaze/market";
import type { Ticker } from "./kamikaze/logic";
import { BIG_COINS } from "./kamikaze/roster";
import { scoreDays, type ScoreState } from "./semaforo-score";

const DAY = 86_400_000;
/** H v2: sin cortos si la volatilidad de 7 días pasa de 1,5 veces la de 60. */
const VOL_MAX = 1.5;
export const SEMAFORO_DETECTOR = "H v3";
export type MarketState = "flojo" | "lateral" | "fuerte";

export type MarketSignal = {
  day: string;
  decided_at: Date;
  detector: string;
  state: MarketState;
  allow_shorts: boolean;
  allow_longs: boolean;
  reason: string | null;
  inputs: SignalInputs;
  rebuilt: boolean;
  fwd: { d1: number; d3: number; d7: number } | null;
  label: string | null;
  correct: boolean | null;
  evaluated_at: Date | null;
};

export type SignalInputs = {
  /** Índice frente a su media de 20 días, ayer y en 3 y 7 días (en tanto por uno). */
  vsMa20: number;
  ret1: number;
  ret3: number;
  ret7: number;
  /** Volatilidad diaria del índice en 20 días (desviación de los cambios diarios). */
  vol20: number;
  /** Funding medio de las monedas en los 3 días anteriores (Kraken, por periodo). Null si no hay datos. */
  fund3?: number | null;
  /** Cuántas monedas tienen funding. */
  fundCoins?: number;
  /** Volatilidad de 7 días frente a la de 60 (sin contar ayer, como en el laboratorio). Null si faltan datos. */
  volRatio?: number | null;
  /** Parte de las monedas que subieron ayer. */
  breadthUp: number;
  /** Cuántas monedas forman el índice ayer. */
  coins: number;
  /** Bitcoin: cambio ayer y en 7 días, y la fase del detector antiguo (el freno de los demás agentes). */
  btcRet1: number | null;
  btcRet7: number | null;
  btcPhase: "ataque" | "defensa" | null;
};

const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);
const todayTs = () => Math.floor(Date.now() / DAY) * DAY;

/** Las monedas del índice: las 40 de más volumen y las grandes (como en el laboratorio). */
function universe(market: Ticker[]) {
  const pool = market.filter((t) => t.price > 0 && t.volume24h > 0).sort((a, b) => b.volume24h - a.volume24h);
  return [...pool.slice(0, 40), ...pool.filter((t) => BIG_COINS.includes(t.base))].filter((t, i, all) => all.findIndex((x) => x.base === t.base) === i);
}

export type MarketIndex = { level: Map<number, number>; breadthUp: Map<number, number>; coins: Map<number, number>; btc: Map<number, number>; funding: Map<string, [number, number][]> };

/** Historial de funding de Kraken (PF_<moneda>USD; Bitcoin es XBT): [hora, tasa] ordenados. */
async function krakenFunding(base: string): Promise<[number, number][] | null> {
  try {
    const sym = `PF_${base === "BTC" ? "XBT" : base}USD`;
    const res = await fetch(`https://futures.kraken.com/derivatives/api/v3/historical-funding-rates?symbol=${sym}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    const j = (await res.json()) as { rates?: { timestamp: string; relativeFundingRate: number }[] };
    if (!j.rates?.length) return null;
    return j.rates.map((x) => [Date.parse(x.timestamp), Number(x.relativeFundingRate) || 0] as [number, number]).sort((a, b) => a[0] - b[0]);
  } catch {
    return null;
  }
}

/** Funding medio de las monedas entre d−3 días y d (cada moneda pesa igual). */
function fundingBefore(funding: Map<string, [number, number][]>, d: number): { fund3: number | null; coins: number } {
  const means: number[] = [];
  for (const rows of funding.values()) {
    let sum = 0, n = 0;
    for (const [t, r] of rows) if (t >= d - 3 * DAY && t < d) { sum += r; n++; }
    if (n) means.push(sum / n);
  }
  return { fund3: means.length >= 5 ? means.reduce((a, v) => a + v, 0) / means.length : null, coins: means.length };
}

/** Cierres diarios ya terminados de cada moneda → índice a partes iguales (nivel al cierre de cada día). */
export async function loadIndex(market: Ticker[], days: number): Promise<MarketIndex> {
  const today = todayTs();
  const pick = universe(market);
  const ratios = new Map<number, number[]>();
  const btc = new Map<number, number>();
  const funding = new Map<string, [number, number][]>();
  for (let i = 0; i < pick.length; i += 8) {
    await Promise.all(
      pick.slice(i, i + 8).map(async (t) => {
        const cs = (await dailyCloses(t.pair, days + 1).catch(() => [])).filter((b) => b.t < today);
        if (t.base === "BTC") for (const b of cs) btc.set(b.t, b.c);
        const f = await krakenFunding(t.base);
        if (f) funding.set(t.base, f);
        for (let j = 1; j < cs.length; j++) {
          if (cs[j].t - cs[j - 1].t !== DAY || !(cs[j - 1].c > 0)) continue;
          (ratios.get(cs[j].t) ?? ratios.set(cs[j].t, []).get(cs[j].t)!).push(cs[j].c / cs[j - 1].c);
        }
      }),
    );
  }
  const level = new Map<number, number>();
  const breadthUp = new Map<number, number>();
  const coins = new Map<number, number>();
  let x = 1;
  for (const d of [...ratios.keys()].sort((a, b) => a - b)) {
    const r = ratios.get(d)!;
    if (r.length < 5) continue;
    x *= r.reduce((a, v) => a + v, 0) / r.length;
    level.set(d, x);
    breadthUp.set(d, r.filter((v) => v > 1).length / r.length);
    coins.set(d, r.length);
  }
  return { level, breadthUp, coins, btc, funding };
}

/** La decisión del día `d` (medianoche UTC) con lo que se sabía al empezarlo: cierres hasta el día anterior. */
function decide(ix: MarketIndex, d: number, btcPhase: "ataque" | "defensa" | null) {
  const L = (k: number) => ix.level.get(d - k * DAY);
  const last = L(1);
  const prevs = Array.from({ length: 20 }, (_, i) => L(i + 2));
  if (!last || prevs.some((v) => !v) || !L(4) || !L(8)) return null;
  const ma = prevs.reduce<number>((a, v) => a + (v ?? 0), 0) / 20;
  const ret1 = last / L(2)! - 1;
  const ret3 = last / L(4)! - 1;
  const ret7 = last / L(8)! - 1;
  const logs = Array.from({ length: 20 }, (_, i) => Math.log(L(i + 1)! / L(i + 2)!));
  const mean = logs.reduce((a, v) => a + v, 0) / logs.length;
  const vol20 = Math.sqrt(logs.reduce((a, v) => a + (v - mean) ** 2, 0) / logs.length);
  const sd = (n: number) => {
    const xs: number[] = [];
    for (let i = 1; i <= n; i++) {
      const a = L(i + 1), b = L(i + 2);
      if (!a || !b) return null;
      xs.push(Math.log(a / b));
    }
    const m = xs.reduce((a, v) => a + v, 0) / xs.length;
    return Math.sqrt(xs.reduce((a, v) => a + (v - m) ** 2, 0) / xs.length);
  };
  const s7 = sd(7), s60 = sd(60);
  const volRatio = s7 === null || s60 === null || s60 === 0 ? null : s7 / s60;
  const fb = fundingBefore(ix.funding, d);
  const b1 = ix.btc.get(d - DAY), b2 = ix.btc.get(d - 2 * DAY), b8 = ix.btc.get(d - 8 * DAY);
  const inputs: SignalInputs = {
    vsMa20: last / ma - 1,
    ret1,
    ret3,
    ret7,
    vol20,
    volRatio,
    fund3: fb.fund3,
    fundCoins: fb.coins,
    breadthUp: ix.breadthUp.get(d - DAY) ?? 0,
    coins: ix.coins.get(d - DAY) ?? 0,
    btcRet1: b1 && b2 ? b1 / b2 - 1 : null,
    btcRet7: b1 && b8 ? b1 / b8 - 1 : null,
    btcPhase,
  };
  const below = inputs.vsMa20 < 0;
  const wild = volRatio !== null && volRatio >= VOL_MAX;
  const crowded = fb.fund3 !== null && fb.fund3 < 0;
  const state: MarketState = below && ret1 < 0.02 && !wild && !crowded ? "flojo" : !below && ret7 > 0 ? "fuerte" : "lateral";
  const pct = (v: number) => `${v >= 0 ? "+" : ""}${(v * 100).toFixed(1).replace(".", ",")} %`;
  const reason =
    state === "flojo"
      ? `Mercado flojo: el índice está ${pct(inputs.vsMa20)} frente a su media de 20 días y ayer ${pct(ret1)}.`
      : below && ret1 < 0.02 && crowded && !wild
        ? `El mercado está bajo su media de 20 días (${pct(inputs.vsMa20)}), pero el funding de 3 días es negativo: mucha gente ya está en corto y suele venir un rebote. No es día de cortos.`
      : below && ret1 < 0.02 && wild
        ? `El mercado está bajo su media de 20 días (${pct(inputs.vsMa20)}), pero la volatilidad de la semana se ha disparado (×${volRatio!.toFixed(1).replace(".", ",")} la normal): suele ser rebote, no es día de cortos.`
      : below
        ? `Ayer el mercado subió ${pct(ret1)}: aunque sigue bajo su media de 20 días (${pct(inputs.vsMa20)}), no es día de cortos.`
        : state === "fuerte"
          ? `Mercado fuerte: el índice está ${pct(inputs.vsMa20)} sobre su media de 20 días y ${pct(ret7)} en 7 días.`
          : `Mercado sin dirección clara: ${pct(inputs.vsMa20)} frente a su media de 20 días y ${pct(ret7)} en 7 días.`;
  return { state, allowShorts: state === "flojo", allowLongs: state === "fuerte", reason, inputs };
}

async function btcPhases(market: Ticker[]): Promise<Map<string, boolean>> {
  const pair = market.find((t) => t.base === "BTC" && t.pair.endsWith("EUR"))?.pair ?? "BTCEUR";
  return attackDays(await dailyCloses(pair, 300).catch(() => []));
}
const phaseOf = (m: Map<string, boolean>, d: number) => {
  const v = m.get(dayKey(d));
  return v === undefined ? null : v ? "ataque" : "defensa";
};

async function save(d: number, r: NonNullable<ReturnType<typeof decide>>, rebuilt: boolean) {
  await prisma.$executeRaw`INSERT INTO trading_market_signals (day, detector, state, allow_shorts, allow_longs, reason, inputs, rebuilt)
    VALUES (${dayKey(d)}::date, ${SEMAFORO_DETECTOR}, ${r.state}, ${r.allowShorts}, ${r.allowLongs}, ${r.reason}, ${JSON.stringify(r.inputs)}::jsonb, ${rebuilt})
    ON CONFLICT (day) DO NOTHING`;
}

async function read(day: string): Promise<MarketSignal | null> {
  const rows = await prisma.$queryRaw<MarketSignal[]>`SELECT day::text AS day, decided_at, detector, state, allow_shorts, allow_longs, reason, inputs, rebuilt, fwd, label, correct, evaluated_at
    FROM trading_market_signals WHERE day = ${day}::date`;
  return rows[0] ?? null;
}

/** La señal de hoy: la guardada, o la decide ahora (una sola vez al día) y la guarda. Null si no hay datos. */
export async function semaforoToday(market: Ticker[]): Promise<MarketSignal | null> {
  const d = todayTs();
  const have = await read(dayKey(d));
  if (have) return have;
  const [ix, phases] = await Promise.all([loadIndex(market, 75), btcPhases(market)]);
  const r = decide(ix, d, phaseOf(phases, d));
  if (!r) return null;
  await save(d, r, false);
  return read(dayKey(d));
}

/**
 * Rellena las decisiones de los últimos `days` días que falten, como se habrían tomado cada mañana (solo con los
 * cierres anteriores). Marcadas «rebuilt»: las monedas del índice son las de hoy, no las de entonces.
 */
export async function backfillSignals(market: Ticker[], days: number): Promise<number> {
  const today = todayTs();
  const [ix, phases] = await Promise.all([loadIndex(market, days + 75), btcPhases(market)]);
  const have = new Set((await prisma.$queryRaw<{ day: string }[]>`SELECT day::text AS day FROM trading_market_signals`).map((r) => r.day));
  let n = 0;
  for (let d = today - days * DAY; d < today; d += DAY) {
    if (have.has(dayKey(d))) continue;
    const r = decide(ix, d, phaseOf(phases, d));
    if (!r) continue;
    await save(d, r, true);
    n++;
  }
  return n;
}

/**
 * Qué pasó después de cada decisión (cuando ya ha pasado una semana): cambio del índice ese día y en 3 y 7 días, el
 * tipo de mercado a toro pasado (índice del día −7 al +7, como en el laboratorio) y si acertó: con cortos permitidos,
 * acierta si no fue subida; con cortos frenados, acierta si fue subida.
 */
export async function evaluateSignals(market: Ticker[]): Promise<number> {
  const today = todayTs();
  const pending = await prisma.$queryRaw<{ day: string; allow_shorts: boolean }[]>`SELECT day::text AS day, allow_shorts FROM trading_market_signals
    WHERE evaluated_at IS NULL AND day <= ${dayKey(today - 7 * DAY)}::date AND day >= ${dayKey(today - 60 * DAY)}::date`;
  if (!pending.length) return 0;
  const ix = await loadIndex(market, 75);
  // Nivel a la apertura del día x = cierre del día anterior.
  const open = (x: number) => ix.level.get(x - DAY);
  let n = 0;
  for (const p of pending) {
    const d = Date.parse(`${p.day}T00:00:00Z`);
    const o0 = open(d), o1 = open(d + DAY), o3 = open(d + 3 * DAY), o7 = open(d + 7 * DAY), om7 = open(d - 7 * DAY);
    if (!o0 || !o1 || !o3 || !o7 || !om7) continue;
    const c = (o7 / om7 - 1) * 100;
    const label = c <= -15 ? "caída fuerte" : c <= -5 ? "caída" : c < 5 ? "lateral" : c < 15 ? "subida" : "subida fuerte";
    const rising = label.startsWith("subida");
    const correct = p.allow_shorts ? !rising : rising;
    const fwd = { d1: o1 / o0 - 1, d3: o3 / o0 - 1, d7: o7 / o0 - 1 };
    await prisma.$executeRaw`UPDATE trading_market_signals SET fwd = ${JSON.stringify(fwd)}::jsonb, label = ${label}, correct = ${correct}, evaluated_at = now()
      WHERE day = ${p.day}::date`;
    n++;
  }
  return n;
}

/**
 * Guarda la nota de cada día (ver semaforo-score.ts) cuando el día ya ha terminado: estimación, lo que pasó, error y
 * si entró en el margen. Recalcula los que falten; los ya guardados no cambian.
 */
export async function scoreSignals(): Promise<number> {
  const rows = await prisma.$queryRaw<{ day: string; state: ScoreState; ret1: number | null; scored: boolean }[]>`
    SELECT day::text AS day, state, (inputs->>'ret1')::float AS ret1, score IS NOT NULL AS scored FROM trading_market_signals ORDER BY day`;
  const scored = new Set(rows.filter((r) => r.scored).map((r) => r.day));
  let n = 0;
  for (const s of scoreDays(rows)) {
    if (s.err === null || scored.has(s.day)) continue;
    await prisma.$executeRaw`UPDATE trading_market_signals SET score = ${JSON.stringify({ normal: s.normal, est: s.est, real: s.real, err: s.err, hit: s.hit })}::jsonb
      WHERE day = ${s.day}::date AND score IS NULL`;
    n++;
  }
  return n;
}

/** Todas las decisiones, de la más reciente a la más antigua (para la pantalla de administración). */
export async function listSignals(limit = 120): Promise<MarketSignal[]> {
  return prisma.$queryRaw<MarketSignal[]>`SELECT day::text AS day, decided_at, detector, state, allow_shorts, allow_longs, reason, inputs, rebuilt, fwd, label, correct, evaluated_at
    FROM trading_market_signals ORDER BY day DESC LIMIT ${limit}`;
}
