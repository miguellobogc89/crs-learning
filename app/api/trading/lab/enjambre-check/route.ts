// Contraste de ENJAMBRE x3: simula el periodo que lleva funcionando de verdad (desde el 18/11/2026) con dos fuentes
// de datos —pares en euros/USDC (los del escáner en vivo) y pares USDT— y lo compara operación a operación con lo
// que hizo el agente. Sirve para saber qué fuente reproduce mejor la realidad antes de rehacer las cifras de años.
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { tickers } from "@/lib/trading/kamikaze/market";
import { BIG_COINS } from "@/lib/trading/kamikaze/roster";
import { attackDays, simulateSwarm, type Funding, type HBar, type SwarmVariant } from "@/lib/trading/lab/swarm";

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

export async function GET() {
  if (!(await auth())?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  const account = await prisma.trading_accounts.findFirst({ where: { agent: "enjambre-x3" }, select: { id: true, created_at: true, initial_capital: true } });
  if (!account) return NextResponse.json({ error: "No existe ENJAMBRE x3" }, { status: 404 });
  const from = Math.ceil(account.created_at.getTime() / HOUR) * HOUR;
  const to = Math.floor(Date.now() / HOUR) * HOUR;

  // Lo que hizo de verdad.
  const real = await prisma.trading_positions.findMany({
    where: { account_id: account.id, status: { in: ["abierta", "cerrada"] } },
    select: { symbol: true, created_at: true, entry_price: true, exit_price: true, pnl: true, status: true, exit_reason: true },
    orderBy: { created_at: "asc" },
  });
  const realPnl = real.reduce((s, p) => s + (p.pnl ?? 0), 0);

  // Funding de Kraken (igual para las dos fuentes).
  const funding: Funding = new Map();
  for (const base of BIG_COINS) {
    try {
      const sym = `PF_${base === "BTC" ? "XBT" : base}USD`;
      const res = await fetch(`https://futures.kraken.com/derivatives/api/v3/historical-funding-rates?symbol=${sym}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
      const j = (await res.json()) as { rates?: { timestamp: string; relativeFundingRate: number }[] };
      if (j.rates?.length) funding.set(base, new Map(j.rates.map((r) => [Math.floor(Date.parse(r.timestamp) / HOUR) * HOUR, Number(r.relativeFundingRate) || 0])));
    } catch {
      /* sin funding */
    }
  }

  const market = await tickers();
  const livePairs = new Map<string, string>();
  for (const t of market) if (BIG_COINS.includes(t.base) && !livePairs.has(t.base)) livePairs.set(t.base, t.pair);
  const sources: { name: string; pairOf: (b: string) => string | null; btcDaily: string }[] = [
    { name: "euros/USDC (como el escáner en vivo)", pairOf: (b) => livePairs.get(b) ?? null, btcDaily: livePairs.get("BTC") ?? "BTCEUR" },
    { name: "USDT", pairOf: (b) => `${b}USDT`, btcDaily: "BTCUSDT" },
  ];
  const variants: SwarmVariant[] = [
    { key: "x3", name: "ENJAMBRE x3 sin límite por hora", side: "short", regime: "defensa", coins: BIG_COINS, kraken: true, leverage: 3 },
    { key: "x3-3h", name: "ENJAMBRE x3 máx. 3 por hora", side: "short", regime: "defensa", coins: BIG_COINS, kraken: true, leverage: 3, maxPerHour: 3 },
  ];

  const out = [];
  for (const src of sources) {
    const series = new Map<string, HBar[]>();
    const pairs: Record<string, string | null> = {};
    for (const b of BIG_COINS) {
      const pair = src.pairOf(b);
      pairs[b] = pair;
      if (!pair) continue;
      try {
        const bars = await klines(pair, from - 48 * HOUR, to);
        if (bars.length > 48) series.set(b, bars);
      } catch {
        pairs[b] = `${pair} (sin datos)`;
      }
    }
    const attack = attackDays(await klines(src.btcDaily, from - 250 * 24 * HOUR, to, "1d"));
    const btc = series.get("BTC") ?? [];
    for (const v of variants) {
      const r = simulateSwarm(series, btc, v, from, Number(account.initial_capital) || 1000, attack, funding);
      // Emparejar: misma moneda y entrada a menos de 2 h.
      const used = new Set<number>();
      let matched = 0, sameSign = 0;
      for (const p of real) {
        const base = p.symbol.replace(/-EUR$/, "");
        const at = p.created_at.getTime();
        const k = r.list.findIndex((s, i) => !used.has(i) && s.base === base && Math.abs(s.openedAt - at) <= 2 * HOUR);
        if (k >= 0) {
          used.add(k);
          matched++;
          if (p.pnl !== null && Math.sign(r.list[k].pct) === Math.sign(p.pnl)) sameSign++;
        }
      }
      out.push({
        source: src.name,
        variant: v.name,
        returnPct: r.returnPct,
        maxDrawdownPct: r.maxDrawdownPct,
        trades: r.list.length,
        matchedWithReal: matched,
        onlyReal: real.length - matched,
        onlySimulated: r.list.length - matched,
        sameResultSign: sameSign,
        pairs,
      });
    }
  }
  const summary = {
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    real: { trades: real.length, open: real.filter((p) => p.status === "abierta").length, pnlEur: Math.round(realPnl * 100) / 100, returnPct: Math.round((realPnl / (Number(account.initial_capital) || 1000)) * 10_000) / 100 },
    results: out,
  };
  await prisma.$executeRaw`INSERT INTO trading_lab_results (name, params, result) VALUES (${"enjambre-contraste"}, ${"{}"}::jsonb, ${JSON.stringify(summary)}::jsonb)`;
  return NextResponse.json(summary);
}
