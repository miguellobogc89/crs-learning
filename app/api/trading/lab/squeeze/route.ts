// Laboratorio del «espejo de ENJAMBRE»: largos apalancados en las rupturas al alza dentro de la defensa.
// ?dias=365 y ?hasta=AAAA-MM-DD para otros años. Compara con ENJAMBRE x5 (como ahora): correlación diaria y
// resultado de repartir 50/50 entre los dos. Velas de 1 h de Binance (pares USDT, con volumen) y funding de Kraken.
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { BIG_COINS } from "@/lib/trading/kamikaze/roster";
import { attackDays, dailyCorrelation, simulateSwarm, type Funding } from "@/lib/trading/lab/swarm";
import { combine, simulateSqueeze, type SqueezeVariant, type VBar } from "@/lib/trading/lab/squeeze";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const HOUR = 3_600_000;

async function klines(pair: string, from: number, to: number, interval = "1h"): Promise<VBar[]> {
  const step = interval === "1d" ? 24 * HOUR : HOUR;
  const out: VBar[] = [];
  let start = from;
  while (start < to) {
    const q = new URLSearchParams({ symbol: pair, interval, startTime: String(start), limit: "1000" });
    const res = await fetch(`https://data-api.binance.vision/api/v3/klines?${q}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`Binance ${res.status} ${pair}`);
    const rows = (await res.json()) as unknown[][];
    if (!rows.length) break;
    for (const k of rows) out.push({ t: Number(k[0]), o: Number(k[1]), h: Number(k[2]), l: Number(k[3]), c: Number(k[4]), v: Number(k[7]) });
    start = Number(rows[rows.length - 1][0]) + step;
    if (rows.length < 1000) break;
  }
  return out.filter((b) => b.t < to);
}

export async function GET(req: Request) {
  if (!(await auth())?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  const q = new URL(req.url).searchParams;
  const days = Math.min(365, Math.max(30, Number(q.get("dias")) || 365));
  const until = q.get("hasta") && /^\d{4}-\d{2}-\d{2}$/.test(q.get("hasta")!) ? Date.parse(`${q.get("hasta")}T00:00:00Z`) + 24 * HOUR : Date.now();
  const to = Math.floor(Math.min(until, Date.now()) / HOUR) * HOUR;
  const from = to - days * 24 * HOUR;
  const warmup = 3 * 24 * HOUR;

  const series = new Map<string, VBar[]>();
  const failed: string[] = [];
  for (let i = 0; i < BIG_COINS.length; i += 6) {
    await Promise.all(BIG_COINS.slice(i, i + 6).map(async (b) => {
      try {
        const bars = await klines(`${b}USDT`, from - warmup, to);
        if (bars.length > 72) series.set(b, bars);
      } catch {
        failed.push(b);
      }
    }));
  }
  const daily = await klines("BTCUSDT", from - 250 * 24 * HOUR, to, "1d");
  const attack = attackDays(daily);
  const funding: Funding = new Map();
  for (const base of series.keys()) {
    try {
      const sym = `PF_${base === "BTC" ? "XBT" : base}USD`;
      const res = await fetch(`https://futures.kraken.com/derivatives/api/v3/historical-funding-rates?symbol=${sym}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
      const j = (await res.json()) as { rates?: { timestamp: string; relativeFundingRate: number }[] };
      if (j.rates?.length) funding.set(base, new Map(j.rates.map((r) => [Math.floor(Date.parse(r.timestamp) / HOUR) * HOUR, Number(r.relativeFundingRate) || 0])));
    } catch {
      /* sin funding de esa moneda */
    }
  }

  const BTC = ["BTC"];
  const v = (key: string, name: string, o: Partial<SqueezeVariant>): SqueezeVariant => ({ key, name, coins: BIG_COINS, leverage: 3, volMult: 1.5, ...o });
  const variants: SqueezeVariant[] = [
    v("btc-1", "Solo BTC · x1 · volumen ×1,5", { coins: BTC, leverage: 1 }),
    v("btc-3", "Solo BTC · x3 · volumen ×1,5", { coins: BTC }),
    v("btc-5", "Solo BTC · x5 · volumen ×1,5", { coins: BTC, leverage: 5 }),
    v("btc-3-novol", "Solo BTC · x3 · sin filtro de volumen", { coins: BTC, volMult: undefined }),
    v("btc-3-fund", "Solo BTC · x3 · volumen + funding negativo", { coins: BTC, fundingNegative: true }),
    v("big-1", "Grandes · x1 · volumen ×1,5", { leverage: 1 }),
    v("big-3", "Grandes · x3 · volumen ×1,5", {}),
    v("big-3-vol2", "Grandes · x3 · volumen ×2", { volMult: 2 }),
    v("big-3-btc", "Grandes · x3 · volumen + BTC también rompe", { btcConfirm: true }),
    v("big-3-fund", "Grandes · x3 · volumen + funding negativo", { fundingNegative: true }),
    v("big-3-run", "Grandes · x3 · volumen + sin llegar tarde (<8 % desde el mínimo)", { maxRunPct: 8 }),
    v("big-3-rapido", "Grandes · x3 · volumen · stop 1 ATR y salida a 24 h", { stopAtr: 1, trailAtr: 2, maxHoldH: 24 }),
  ];
  const ref = simulateSwarm(series, series.get("BTC") ?? [], { key: "enjambre", name: "ENJAMBRE x5 (como ahora)", side: "short", regime: "defensa", coins: BIG_COINS, kraken: true, leverage: 5, maxPerHour: 3 }, from, 1000, attack, funding);
  const results = variants.map((x) => {
    const r = simulateSqueeze(series, attack, funding, x, from);
    return { ...r, daily: undefined, correlationWithEnjambre: dailyCorrelation(r.daily, ref.daily), combinedWithEnjambre: combine(r.daily, ref.daily) };
  });
  const fromDay = new Date(from).toISOString().slice(0, 10);
  const summary = {
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    hasta: q.get("hasta"),
    defenseDays: [...attack.entries()].filter(([d, on]) => d >= fromDay && on === false).length,
    coins: [...series.keys()],
    failed,
    fundingCoins: [...funding.keys()],
    enjambre: { returnPct: ref.returnPct, maxDrawdownPct: ref.maxDrawdownPct, trades: ref.trades },
    results,
  };
  await prisma.$executeRaw`INSERT INTO trading_lab_results (name, params, result) VALUES (${"espejo"}, ${JSON.stringify({ dias: days, hasta: q.get("hasta") })}::jsonb, ${JSON.stringify(summary)}::jsonb)`;
  return NextResponse.json(summary);
}
