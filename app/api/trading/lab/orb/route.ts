// Laboratorio de la «regla de la primera vela» (ruptura del rango de apertura de Nueva York).
// ?mercado=cripto (por defecto): BTC y ETH con velas de 1 min de Binance; ?dias=365 o ?hasta=2022-12-31&dias=365.
// ?mercado=qqq: QQQ con velas de 5 min de Yahoo (solo hay ~60 días). Guarda el resultado en trading_lab_results.
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { ORB_VARIANTS, nyOpen, simulateOrb, type OBar, type OrbSession } from "@/lib/trading/lab/orb";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MIN = 60_000;
const DAY = 86_400_000;
/** Ventana de entradas: hasta las 11:30 de NY. Cierre forzoso: 16:00 de NY. */
const ENTRY_MIN = 120;
const EXIT_MIN = 390;

const nyDay = (t: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(t));

async function binanceSession(pair: string, day: string): Promise<OrbSession | null> {
  const open = nyOpen(day);
  const from = open - 30 * MIN;
  const q = new URLSearchParams({ symbol: pair, interval: "1m", startTime: String(from), limit: String(30 + EXIT_MIN + 1) });
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`https://data-api.binance.vision/api/v3/klines?${q}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (!res?.ok) { await new Promise((r) => setTimeout(r, 500 * (attempt + 1))); continue; }
    const rows = (await res.json()) as unknown[][];
    const bars: OBar[] = rows.map((k) => ({ t: Number(k[0]), o: Number(k[1]), h: Number(k[2]), l: Number(k[3]), c: Number(k[4]), v: Number(k[5]) }));
    if (bars.length < 60) return null;
    return { day, open, bars, barMs: MIN, entryUntil: open + ENTRY_MIN * MIN, exitAt: open + EXIT_MIN * MIN };
  }
  return null;
}

async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k]);
    }
  }));
  return out;
}

async function yahooSessions(symbol: string): Promise<OrbSession[]> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=60d&interval=5m&includePrePost=false`;
  const res = await fetch(url, { cache: "no-store", headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Yahoo ${res.status}`);
  const j = (await res.json()) as { chart?: { result?: { timestamp?: number[]; indicators?: { quote?: { open?: (number | null)[]; high?: (number | null)[]; low?: (number | null)[]; close?: (number | null)[]; volume?: (number | null)[] }[] } }[] } };
  const r = j.chart?.result?.[0];
  const ts = r?.timestamp ?? [];
  const qd = r?.indicators?.quote?.[0] ?? {};
  const byDay = new Map<string, OBar[]>();
  ts.forEach((s, i) => {
    const o = qd.open?.[i], h = qd.high?.[i], l = qd.low?.[i], c = qd.close?.[i], v = qd.volume?.[i];
    if (o == null || h == null || l == null || c == null) return;
    const t = s * 1000;
    const d = nyDay(t);
    (byDay.get(d) ?? byDay.set(d, []).get(d)!).push({ t, o, h, l, c, v: v ?? 0 });
  });
  return [...byDay.entries()].map(([day, bars]) => {
    const open = nyOpen(day);
    return { day, open, bars: bars.sort((a, b) => a.t - b.t), barMs: 5 * MIN, entryUntil: open + ENTRY_MIN * MIN, exitAt: open + EXIT_MIN * MIN };
  }).filter((s) => s.bars.length > 20 && s.bars[0].t <= s.open);
}

export async function GET(req: Request) {
  if (!(await auth())?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  const q = new URL(req.url).searchParams;
  const market = q.get("mercado") === "qqq" ? "qqq" : "cripto";
  const opts = market === "qqq"
    ? { costPct: 0.02, riskPerTradePct: 1, maxLeverage: 5 }
    : { costPct: 0.07, riskPerTradePct: 1, maxLeverage: 5 }; // Kraken Futures: 0,05 % comisión + 0,02 % deslizamiento por lado

  const markets: { symbol: string; sessions: OrbSession[] }[] = [];
  let from = "", to = "";
  if (market === "qqq") {
    const sessions = await yahooSessions("QQQ");
    markets.push({ symbol: "QQQ", sessions });
    from = sessions[0]?.day ?? "";
    to = sessions[sessions.length - 1]?.day ?? "";
  } else {
    const days = Math.min(400, Math.max(30, Number(q.get("dias")) || 365));
    const end = q.get("hasta") ? Date.parse(`${q.get("hasta")}T23:59:59Z`) : Date.now() - DAY;
    const list: string[] = [];
    for (let t = end - (days - 1) * DAY; t <= end; t += DAY) {
      const d = new Date(t).toISOString().slice(0, 10);
      const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
      if (wd !== 0 && wd !== 6) list.push(d); // la apertura de Nueva York es de lunes a viernes
    }
    from = list[0];
    to = list[list.length - 1];
    for (const pair of ["BTCUSDT", "ETHUSDT"]) {
      const sessions = (await pool(list, 8, (d) => binanceSession(pair, d))).filter((s): s is OrbSession => !!s);
      markets.push({ symbol: pair, sessions });
    }
  }

  const results = markets.map((m) => ({
    symbol: m.symbol,
    sessions: m.sessions.length,
    variants: ORB_VARIANTS.map((v) => {
      const { list, ...rest } = simulateOrb(m.sessions, v, opts);
      void list;
      return rest;
    }),
  }));
  const summary = { market, from, to, costPerSidePct: opts.costPct, riskPerTradePct: opts.riskPerTradePct, maxLeverage: opts.maxLeverage, results };
  await prisma.$executeRaw`INSERT INTO trading_lab_results (name, params, result) VALUES (${"orb"}, ${JSON.stringify({ mercado: market, dias: q.get("dias"), hasta: q.get("hasta") })}::jsonb, ${JSON.stringify(summary)}::jsonb)`;
  return NextResponse.json(summary);
}
