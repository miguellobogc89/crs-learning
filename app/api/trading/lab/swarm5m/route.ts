// Laboratorio (10/12/2026): ENJAMBRE x3 buscando entradas cada 60, 30, 15 o 5 min, con velas de 5 min de Binance
// (pares USDT) y el deslizamiento real. ?dias=365 y ?hasta=AAAA-MM-DD para 2022. Resultado en trading_lab_results
// «enjambre-5min». Con sesión o con CRON_SECRET.
import { isOfficialDeployment, notOfficial } from "@/lib/app/official";
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { BIG_COINS } from "@/lib/trading/kamikaze/roster";
import { attackDays, type Funding, type HBar } from "@/lib/trading/lab/swarm";
import { simulateSwarm5m, type Swarm5mVariant } from "@/lib/trading/lab/swarm5m";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

async function klines(pair: string, from: number, to: number, interval: "5m" | "1d"): Promise<HBar[]> {
  const step = interval === "1d" ? DAY : 300_000;
  const out: HBar[] = [];
  let start = from;
  while (start < to) {
    const q = new URLSearchParams({ symbol: pair, interval, startTime: String(start), limit: "1000" });
    const res = await fetch(`https://data-api.binance.vision/api/v3/klines?${q}`, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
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
  const cron = !!process.env.CRON_SECRET && req.headers.get("authorization") === `Bearer ${process.env.CRON_SECRET}`;
  if (!cron && !(await auth())?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (cron && !isOfficialDeployment()) return notOfficial();
  const q = new URL(req.url).searchParams;
  const days = Math.min(365, Math.max(14, Number(q.get("dias")) || 365));
  const until = q.get("hasta") && /^\d{4}-\d{2}-\d{2}$/.test(q.get("hasta")!) ? Date.parse(`${q.get("hasta")}T00:00:00Z`) + DAY : Date.now();
  const to = Math.floor(Math.min(until, Date.now()) / HOUR) * HOUR;
  const from = to - days * DAY;
  const t0 = Date.now();
  // Velas de 5 min de las monedas grandes (con 25 h antes para el primer rango de 24 h).
  const series = new Map<string, HBar[]>();
  const failed: string[] = [];
  await Promise.all(
    BIG_COINS.map(async (base) => {
      try {
        const bars = await klines(`${base}USDT`, from - 25 * HOUR, to, "5m");
        if (bars.length > 600) series.set(base, bars);
        else failed.push(base);
      } catch {
        failed.push(base);
      }
    }),
  );
  const daily = await klines("BTCUSDT", from - 250 * DAY, to, "1d");
  const attack = attackDays(daily);
  // Funding histórico de Kraken (solo hay del último año).
  const funding: Funding = new Map();
  await Promise.all(
    [...series.keys()].map(async (base) => {
      try {
        const res = await fetch(`https://futures.kraken.com/derivatives/api/v3/historical-funding-rates?symbol=PF_${base === "BTC" ? "XBT" : base}USD`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
        const j = (await res.json()) as { rates?: { timestamp: string; relativeFundingRate: number }[] };
        if (j.rates?.length) funding.set(base, new Map(j.rates.map((r) => [Math.floor(Date.parse(r.timestamp) / HOUR) * HOUR, Number(r.relativeFundingRate) || 0])));
      } catch {
        // sin funding de esa moneda
      }
    }),
  );
  const downloadSec = Math.round((Date.now() - t0) / 1000);
  const coins = BIG_COINS.filter((b) => series.has(b));
  const RS = 0.0018;
  const variants: Swarm5mVariant[] = [
    { name: "Cada 60 min (como ahora) · sin deslizamiento", scanMin: 60, leverage: 3 },
    { name: "Cada 5 min · sin deslizamiento", scanMin: 5, leverage: 3 },
    { name: "Cada 60 min (como ahora) · deslizamiento real", scanMin: 60, leverage: 3, slippage: RS },
    { name: "Cada 30 min · deslizamiento real", scanMin: 30, leverage: 3, slippage: RS },
    { name: "Cada 15 min · deslizamiento real", scanMin: 15, leverage: 3, slippage: RS },
    { name: "Cada 5 min · deslizamiento real", scanMin: 5, leverage: 3, slippage: RS },
  ];
  const results = variants.map((v) => simulateSwarm5m(series, coins, v, from, attack, funding));
  const summary = {
    until: q.get("hasta"),
    days,
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    coins,
    failed,
    bars: Object.fromEntries([...series.entries()].map(([b, s]) => [b, s.length])),
    downloadSec,
    totalSec: Math.round((Date.now() - t0) / 1000),
    results,
  };
  await prisma.$executeRaw`INSERT INTO trading_lab_results (name, params, result) VALUES ('enjambre-5min', ${JSON.stringify({ days, hasta: q.get("hasta") })}::jsonb, ${JSON.stringify(summary)}::jsonb)`;
  return NextResponse.json(summary);
}
