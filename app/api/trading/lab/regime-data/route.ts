// Datos para la nota del mercado cripto (skill crypto-regime-analyzer), 10/12/2026: cierres diarios de Binance (pares
// USDT) de las monedas grandes desde mediados de 2020 y funding de Kraken (media diaria, en equivalente a 8 h). Se
// guardan en trading_lab_results «regimen-datos»; la nota de cada día se calcula fuera con la skill y vuelve como
// «regimen-diario», que lee el laboratorio (…/lab/swarm?regla=regimen). Con sesión o con CRON_SECRET.
import { isOfficialDeployment, notOfficial } from "@/lib/app/official";
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const DAY = 86_400_000;
// Las 12 grandes de los agentes y otras del top por capitalización con historial en Binance (sin monedas estables).
const COINS = ["BTC", "ETH", "SOL", "XRP", "BNB", "ADA", "DOGE", "AVAX", "LINK", "DOT", "LTC", "TRX", "BCH", "XLM", "UNI", "AAVE", "NEAR", "ICP", "HBAR", "ALGO", "FET", "INJ", "SHIB", "ATOM"];

async function dailyCloses(pair: string, from: number, to: number): Promise<[number, number][]> {
  const out: [number, number][] = [];
  let start = from;
  while (start < to) {
    const q = new URLSearchParams({ symbol: pair, interval: "1d", startTime: String(start), limit: "1000" });
    const res = await fetch(`https://data-api.binance.vision/api/v3/klines?${q}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`Binance ${res.status} ${pair}`);
    const rows = (await res.json()) as unknown[][];
    if (!rows.length) break;
    for (const k of rows) out.push([Number(k[0]), Number(k[4])]);
    start = Number(rows[rows.length - 1][0]) + DAY;
    if (rows.length < 1000) break;
  }
  // Solo días cerrados.
  return out.filter(([t]) => t + DAY <= to);
}

/** Funding de Kraken por día: media de las tasas horarias × 8 (equivalente a una tasa de 8 h como la de Binance). */
async function dailyFunding(base: string): Promise<[string, number][]> {
  const sym = `PF_${base === "BTC" ? "XBT" : base}USD`;
  const res = await fetch(`https://futures.kraken.com/derivatives/api/v3/historical-funding-rates?symbol=${sym}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (!res.ok) return [];
  const j = (await res.json()) as { rates?: { timestamp: string; relativeFundingRate: number }[] };
  const byDay = new Map<string, number[]>();
  for (const r of j.rates ?? []) {
    const d = r.timestamp.slice(0, 10);
    const v = Number(r.relativeFundingRate);
    if (!Number.isFinite(v)) continue;
    (byDay.get(d) ?? byDay.set(d, []).get(d)!).push(v);
  }
  return [...byDay.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([d, xs]) => [d, (xs.reduce((s, x) => s + x, 0) / xs.length) * 8]);
}

export async function GET(req: Request) {
  const cron = !!process.env.CRON_SECRET && req.headers.get("authorization") === `Bearer ${process.env.CRON_SECRET}`;
  if (!cron && !(await auth())?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (cron && !isOfficialDeployment()) return notOfficial();
  const to = Math.floor(Date.now() / DAY) * DAY;
  const from = Date.parse("2020-06-01T00:00:00Z");
  const closes: Record<string, [number, number][]> = {};
  const funding: Record<string, [string, number][]> = {};
  const failed: string[] = [];
  for (let i = 0; i < COINS.length; i += 6) {
    await Promise.all(
      COINS.slice(i, i + 6).map(async (base) => {
        try {
          const c = await dailyCloses(`${base}USDT`, from, to);
          if (c.length) closes[base] = c;
          else failed.push(base);
        } catch {
          failed.push(base);
        }
        funding[base] = await dailyFunding(base).catch(() => []);
      }),
    );
  }
  const summary = {
    to: new Date(to).toISOString(),
    coins: Object.keys(closes),
    failed,
    days: Object.fromEntries(Object.entries(closes).map(([b, c]) => [b, c.length])),
    fundingDays: Object.fromEntries(Object.entries(funding).map(([b, f]) => [b, f.length])),
  };
  await prisma.$executeRaw`INSERT INTO trading_lab_results (name, params, result) VALUES ('regimen-datos', ${JSON.stringify({ from: "2020-06-01" })}::jsonb, ${JSON.stringify({ ...summary, closes, funding })}::jsonb)`;
  return NextResponse.json(summary);
}
