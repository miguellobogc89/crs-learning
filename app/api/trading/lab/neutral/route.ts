// Laboratorio de estrategias neutrales (no apuestan a la dirección): ?estrategia=reversion | carry, ?dias=365,
// ?hasta=AAAA-MM-DD. Reversión: velas de 1 h (USDT) de unas 20 monedas grandes. Carry: funding de los futuros de
// Binance (ficheros mensuales públicos de data.binance.vision, con historial desde 2020).
import { inflateRawSync } from "node:zlib";
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { CARRY_VARIANTS, REVERSAL_VARIANTS, simulateCarry, simulateReversal, type Bar, type FundingSeries } from "@/lib/trading/lab/neutral";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const HOUR = 3_600_000;
const COINS = ["BTC", "ETH", "BNB", "XRP", "ADA", "SOL", "DOGE", "DOT", "LTC", "LINK", "TRX", "AVAX", "ATOM", "XLM", "ETC", "BCH", "FIL", "NEAR", "UNI", "AAVE", "ALGO"];

async function closes(pair: string, from: number, to: number): Promise<Bar[]> {
  const out: Bar[] = [];
  let start = from;
  while (start < to) {
    const q = new URLSearchParams({ symbol: pair, interval: "1h", startTime: String(start), limit: "1000" });
    const res = await fetch(`https://data-api.binance.vision/api/v3/klines?${q}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`Binance ${res.status} ${pair}`);
    const rows = (await res.json()) as unknown[][];
    if (!rows.length) break;
    for (const k of rows) out.push({ t: Number(k[0]), c: Number(k[4]) });
    start = Number(rows[rows.length - 1][0]) + HOUR;
    if (rows.length < 1000) break;
  }
  return out.filter((b) => b.t < to);
}

/** Descomprime el único fichero de un .zip (lee el directorio central para saber dónde está y cuánto ocupa). */
function unzipFirst(buf: Buffer): string {
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("zip sin directorio");
  const cd = buf.readUInt32LE(eocd + 16);
  const method = buf.readUInt16LE(cd + 10);
  const size = buf.readUInt32LE(cd + 20);
  const local = buf.readUInt32LE(cd + 42);
  const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
  const data = buf.subarray(start, start + size);
  return (method === 8 ? inflateRawSync(data) : data).toString("utf8");
}

async function binanceFunding(base: string, from: number, to: number) {
  const out: { t: number; rate: number }[] = [];
  const d = new Date(Date.UTC(new Date(from).getUTCFullYear(), new Date(from).getUTCMonth(), 1));
  const months: string[] = [];
  while (d.getTime() < to) {
    months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  await Promise.all(months.map(async (m) => {
    const sym = `${base}USDT`;
    try {
      const res = await fetch(`https://data.binance.vision/data/futures/um/monthly/fundingRate/${sym}/${sym}-fundingRate-${m}.zip`, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
      if (!res.ok) return;
      const csv = unzipFirst(Buffer.from(await res.arrayBuffer()));
      for (const line of csv.split("\n")) {
        const [t, , rate] = line.split(",");
        const tt = Number(t), rr = Number(rate);
        if (Number.isFinite(tt) && Number.isFinite(rr) && tt > 1e12) out.push({ t: tt, rate: rr });
      }
    } catch {
      /* mes sin datos */
    }
  }));
  return out.sort((a, b) => a.t - b.t);
}

export async function GET(req: Request) {
  if (!(await auth())?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  const q = new URL(req.url).searchParams;
  const strategy = q.get("estrategia") === "carry" ? "carry" : "reversion";
  const days = Math.min(365, Math.max(30, Number(q.get("dias")) || 365));
  const until = q.get("hasta") && /^\d{4}-\d{2}-\d{2}$/.test(q.get("hasta")!) ? Date.parse(`${q.get("hasta")}T00:00:00Z`) + 24 * HOUR : Date.now();
  const to = Math.floor(Math.min(until, Date.now()) / HOUR) * HOUR;
  const from = to - days * 24 * HOUR;

  let results: unknown[];
  const coinsUsed: string[] = [];
  if (strategy === "reversion") {
    const series = new Map<string, Bar[]>();
    for (let i = 0; i < COINS.length; i += 7) {
      await Promise.all(COINS.slice(i, i + 7).map(async (b) => {
        try {
          const bars = await closes(`${b}USDT`, from - 2 * 24 * HOUR, to);
          if (bars.length > 100) { series.set(b, bars); coinsUsed.push(b); }
        } catch {
          /* sin datos */
        }
      }));
    }
    results = REVERSAL_VARIANTS.map((v) => simulateReversal(series, v, from, to));
  } else {
    const funding: FundingSeries = new Map();
    for (let i = 0; i < COINS.length; i += 7) {
      await Promise.all(COINS.slice(i, i + 7).map(async (b) => {
        const list = await binanceFunding(b, from - 5 * 24 * HOUR, to);
        if (list.length > 30) { funding.set(b, list); coinsUsed.push(b); }
      }));
    }
    results = CARRY_VARIANTS.map((v) => simulateCarry(funding, v, from, to));
  }
  const summary = { estrategia: strategy, from: new Date(from).toISOString(), to: new Date(to).toISOString(), hasta: q.get("hasta"), coins: coinsUsed, results };
  await prisma.$executeRaw`INSERT INTO trading_lab_results (name, params, result) VALUES (${`neutral-${strategy}`}, ${JSON.stringify({ dias: days, hasta: q.get("hasta") })}::jsonb, ${JSON.stringify(summary)}::jsonb)`;
  return NextResponse.json(summary);
}
