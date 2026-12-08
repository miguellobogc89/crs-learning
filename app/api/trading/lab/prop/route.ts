// Laboratorio del agente para cuentas de fondeo (Kraken Prop / Breakout): señales de ENJAMBRE sin apalancamiento,
// riesgo fijo y frenos para no romper nunca la prueba (+10 %, −3 % diario, −6 % total). ?dias=365&hasta=AAAA-MM-DD.
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { BIG_COINS } from "@/lib/trading/kamikaze/roster";
import { attackDays, type Funding, type HBar } from "@/lib/trading/lab/swarm";
import { PROP_CONFIGS, PROP_RULES, enjambreSignals, simulateProp } from "@/lib/trading/lab/prop";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const HOUR = 3_600_000;

async function klines(pair: string, from: number, to: number, interval = "1h"): Promise<HBar[]> {
  const step = interval === "1d" ? 24 * HOUR : HOUR;
  const out: HBar[] = [];
  let start = from;
  while (start < to) {
    const q = new URLSearchParams({ symbol: pair, interval, startTime: String(start), limit: "1000" });
    const res = await fetch(`https://data-api.binance.vision/api/v3/klines?${q}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`Binance ${res.status} ${pair}`);
    const rows = (await res.json()) as unknown[][];
    if (!rows.length) break;
    for (const k of rows) out.push({ t: Number(k[0]), o: Number(k[1]), h: Number(k[2]), l: Number(k[3]), c: Number(k[4]) });
    start = Number(rows[rows.length - 1][0]) + step;
    if (rows.length < 1000) break;
  }
  return out.filter((b) => b.t < to);
}

export async function GET(req: Request) {
  if (!(await auth())?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  const q = new URL(req.url).searchParams;
  const days = Math.min(365, Math.max(60, Number(q.get("dias")) || 365));
  const until = q.get("hasta") && /^\d{4}-\d{2}-\d{2}$/.test(q.get("hasta")!) ? Date.parse(`${q.get("hasta")}T00:00:00Z`) + 24 * HOUR : Date.now();
  const to = Math.floor(Math.min(until, Date.now()) / HOUR) * HOUR;
  const from = to - days * 24 * HOUR;

  const series = new Map<string, HBar[]>();
  const failed: string[] = [];
  for (let i = 0; i < BIG_COINS.length; i += 6) {
    await Promise.all(BIG_COINS.slice(i, i + 6).map(async (b) => {
      try {
        const bars = await klines(`${b}USDT`, from - 2 * 24 * HOUR, to);
        if (bars.length > 48) series.set(b, bars);
      } catch {
        failed.push(b);
      }
    }));
  }
  const attack = attackDays(await klines("BTCUSDT", from - 250 * 24 * HOUR, to, "1d"));
  const funding: Funding = new Map();
  for (const base of series.keys()) {
    try {
      const sym = `PF_${base === "BTC" ? "XBT" : base}USD`;
      const res = await fetch(`https://futures.kraken.com/derivatives/api/v3/historical-funding-rates?symbol=${sym}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
      const j = (await res.json()) as { rates?: { timestamp: string; relativeFundingRate: number }[] };
      if (j.rates?.length) funding.set(base, new Map(j.rates.map((r) => [Math.floor(Date.parse(r.timestamp) / HOUR) * HOUR, Number(r.relativeFundingRate) || 0])));
    } catch {
      /* sin funding */
    }
  }
  const signals = enjambreSignals(series, BIG_COINS);
  const fromDay = new Date(from).toISOString().slice(0, 10);
  const results = PROP_CONFIGS.map((c) => simulateProp(series, signals, attack, funding, c, from, to));
  const summary = {
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    hasta: q.get("hasta"),
    reglas: PROP_RULES,
    defenseDays: [...attack.entries()].filter(([d, on]) => d >= fromDay && on === false).length,
    coins: [...series.keys()],
    failed,
    results,
  };
  await prisma.$executeRaw`INSERT INTO trading_lab_results (name, params, result) VALUES (${"fondeo"}, ${JSON.stringify({ dias: days, hasta: q.get("hasta") })}::jsonb, ${JSON.stringify(summary)}::jsonb)`;
  return NextResponse.json(summary);
}
