// lib/trading/lab/swarm5m.ts
// ENJAMBRE (cortos) con velas de 5 minutos (10/12/2026): ¿compensa buscar entradas más a menudo que una vez por hora?
// Misma regla que el escáner en vivo: rango de las 24 velas de 1 h ya cerradas (noiseIdea) y precio de ahora. Lo único
// que cambia entre variantes es cada cuánto se busca (60, 30, 15 o 5 min). Los stops se vigilan en todas con las velas
// de 5 min, así la comparación es limpia. Puro: recibe las velas y devuelve lo que habría pasado.
//  - Venta en corto con orden limitada al precio del escaneo, válida 2 h (como el simulador de 1 h).
//  - Stop a mitad del rango que baja detrás del precio a medio rango; sin objetivo ni límite de tiempo.
//  - Costes de Kraken (0,02 % al entrar, 0,05 % al salir), funding histórico y deslizamiento en las salidas por stop.
//  - Solo en defensa (Detector B, día a día). 10 % del dinero por corto, hasta 10 a la vez, máx. 3 nuevos por hora.
import { noiseIdea } from "../carta";
import type { Funding, HBar } from "./swarm";

const MIN5 = 300_000;
const HOUR = 3_600_000;
const ENTRY_FEE = 0.0002;
const EXIT_FEE = 0.0005;

export type Swarm5mVariant = { name: string; scanMin: number; leverage: number; slippage?: number; maxPerHour?: number; slots?: number; size?: number };

type Pos = { base: string; qty: number; entry: number; stop: number; trail: number; low: number; cost: number };
type Order = { base: string; entry: number; stop: number; trail: number; until: number; budget: number };

export function simulateSwarm5m(series5: Map<string, HBar[]>, coins: string[], variant: Swarm5mVariant, from: number, attack: Map<string, boolean>, funding?: Funding, startCash = 1000) {
  const lev = variant.leverage;
  const slip = variant.slippage ?? 0;
  const slots = variant.slots ?? 10;
  const size = variant.size ?? 0.1;
  const maxPerHour = variant.maxPerHour ?? 3;
  // Índice de cada vela de 5 min y velas de 1 h (agregadas) de cada moneda.
  const idx = new Map<string, Map<number, number>>();
  const hourly = new Map<string, HBar[]>();
  for (const [b, bars] of series5) {
    idx.set(b, new Map(bars.map((x, i) => [x.t, i])));
    const hs: HBar[] = [];
    for (const x of bars) {
      const h = Math.floor(x.t / HOUR) * HOUR;
      const last = hs[hs.length - 1];
      if (last && last.t === h) {
        last.h = Math.max(last.h, x.h);
        last.l = Math.min(last.l, x.l);
        last.c = x.c;
      } else hs.push({ t: h, o: x.o, h: x.h, l: x.l, c: x.c });
    }
    hourly.set(b, hs);
  }
  const hourIdx = new Map<string, Map<number, number>>();
  for (const [b, hs] of hourly) hourIdx.set(b, new Map(hs.map((x, i) => [x.t, i])));
  const barAt = (b: string, t: number) => {
    const i = idx.get(b)?.get(t);
    return i === undefined ? undefined : series5.get(b)![i];
  };
  const times = (series5.get("BTC") ?? [...series5.values()][0]).map((x) => x.t).filter((t) => t >= from);

  let cash = startCash;
  let pos: Pos[] = [];
  let orders: Order[] = [];
  let fundingTotal = 0;
  let peak = startCash, maxDd = 0;
  const trades: { pct: number }[] = [];
  const monthly = new Map<string, { start: number; end: number }>();
  const openedInHour = new Map<number, number>();
  const lastPrice = new Map<string, number>();

  const close = (p: Pos, price: number, stop: boolean) => {
    const px = stop ? price * (1 + slip) : price;
    const got = Math.max(0, p.cost + p.qty * (p.entry - px) - p.qty * px * EXIT_FEE);
    cash += got;
    trades.push({ pct: (got / p.cost - 1) * 100 });
  };

  for (const t of times) {
    // 1) Cortos abiertos: funding de la hora, liquidación, stop y stop que baja.
    const keep: Pos[] = [];
    for (const p of pos) {
      const bar = barAt(p.base, t);
      if (!bar) { keep.push(p); continue; }
      if (t % HOUR === 0) {
        const fr = funding?.get(p.base)?.get(t);
        if (fr !== undefined) {
          const f = p.qty * bar.o * fr;
          cash += f;
          fundingTotal += f;
        }
      }
      const liq = lev > 1 ? p.entry * (1 + 1 / lev - 0.005) : Infinity;
      if (liq < p.stop && bar.h >= liq) close(p, liq, true);
      else if (bar.h >= p.stop) close(p, Math.max(p.stop, bar.o), true);
      else {
        p.low = Math.min(p.low, bar.l);
        p.stop = Math.min(p.stop, p.low + p.trail);
        keep.push(p);
      }
    }
    pos = keep;
    // 2) Órdenes que esperan: se llenan si el precio sube a su nivel; si en la misma vela salta el stop, fuera.
    const waiting: Order[] = [];
    for (const o of orders) {
      const bar = barAt(o.base, t);
      if (bar && bar.h >= o.entry) {
        const p: Pos = { base: o.base, qty: (o.budget * lev * (1 - ENTRY_FEE)) / o.entry, entry: o.entry, stop: o.stop, trail: o.trail, low: o.entry, cost: o.budget };
        if (bar.h >= p.stop) close(p, p.stop, true);
        else pos.push(p);
      } else if (t + MIN5 > o.until) cash += o.budget;
      else waiting.push(o);
    }
    orders = waiting;
    // Valor de la cartera al cierre de la vela.
    for (const b of coins) {
      const bar = barAt(b, t);
      if (bar) lastPrice.set(b, bar.c);
    }
    let equity = cash + orders.reduce((s, o) => s + o.budget, 0);
    for (const p of pos) equity += Math.max(0, p.cost + p.qty * (p.entry - (lastPrice.get(p.base) ?? p.entry)));
    peak = Math.max(peak, equity);
    maxDd = Math.max(maxDd, peak > 0 ? (peak - equity) / peak : 0);
    const m = new Date(t).toISOString().slice(0, 7);
    const mm = monthly.get(m);
    if (!mm) monthly.set(m, { start: equity, end: equity });
    else mm.end = equity;
    // 3) Escaneo al cierre de la vela, cada scanMin minutos y solo en defensa.
    const at = t + MIN5;
    if (at % (variant.scanMin * 60_000) !== 0) continue;
    if (attack.get(new Date(t).toISOString().slice(0, 10)) !== false) continue;
    const hourKey = Math.floor(t / HOUR) * HOUR;
    const busy = new Set([...pos.map((p) => p.base), ...orders.map((o) => o.base)]);
    for (const b of coins) {
      if (pos.length + orders.length >= slots) break;
      if ((openedInHour.get(hourKey) ?? 0) >= maxPerHour) break;
      if (busy.has(b)) continue;
      const bar = barAt(b, t);
      const hi = hourIdx.get(b);
      if (!bar || !hi) continue;
      // Las 24 velas de 1 h ya cerradas en el momento del escaneo, y el precio de ahora.
      const lastClosed = hi.get(Math.floor(at / HOUR) * HOUR - HOUR);
      if (lastClosed === undefined || lastClosed < 23) continue;
      const bars = hourly.get(b)!.slice(lastClosed - 23, lastClosed + 1);
      const price = bar.c;
      const r = noiseIdea(bars, price);
      if (!r || r.entry < price) continue;
      const w = (r.target - r.invalidation) / 1.1;
      const lo = r.invalidation + 0.3 * w;
      const budget = Math.min(cash, equity * size);
      if (budget < 10) break;
      cash -= budget;
      busy.add(b);
      openedInHour.set(hourKey, (openedInHour.get(hourKey) ?? 0) + 1);
      orders.push({ base: b, entry: price, stop: lo + 0.5 * w, trail: 0.5 * w, until: at + 2 * HOUR, budget });
    }
  }
  // Cierre final al último precio.
  for (const p of pos) close(p, lastPrice.get(p.base) ?? p.entry, false);
  for (const o of orders) cash += o.budget;
  const wins = trades.filter((x) => x.pct > 0);
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return {
    variant: variant.name,
    scanMin: variant.scanMin,
    final: r2(cash),
    returnPct: r2((cash / startCash - 1) * 100),
    maxDrawdownPct: r2(maxDd * 100),
    trades: trades.length,
    winRatePct: r2((wins.length / Math.max(1, trades.length)) * 100),
    fundingEur: r2(fundingTotal),
    monthly: [...monthly.entries()].map(([k, v]) => ({ m: k, pct: r2((v.end / v.start - 1) * 100) })),
  };
}
