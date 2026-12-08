// lib/trading/lab/neutral.ts
// Laboratorio de dos estrategias que no apuestan a la dirección del mercado (sirven en ataque y en defensa):
//
// 1) Reversión entre muchas monedas: cada H horas ordena las monedas por lo que se han movido en las últimas H
//    horas; compra las k que más han caído y pone en corto las k que más han subido, mitad y mitad del dinero
//    (exposición total 1×, sin apalancamiento). Se rehace en cada revisión; los costes van por lo que se cambia.
//    Para comparar, la versión «impulso» hace lo contrario (compra las que suben).
//
// 2) Cobro de funding (carry): cuando el funding de una moneda está alto de forma sostenida, compra la moneda al
//    contado y abre un corto igual en futuros: el precio se compensa y se cobra el funding. Sale cuando el
//    funding baja. Capital por posición: el contado más un 20 % de garantía del futuro.
//
// Código puro: recibe velas y funding; no descarga nada.

const HOUR = 3_600_000;

export type Bar = { t: number; c: number };

export type ReversalVariant = { key: string; name: string; everyH: number; k: number; feePct: number; mode: "reversion" | "impulso" };

export function simulateReversal(series: Map<string, Bar[]>, v: ReversalVariant, from: number, to: number) {
  const price = new Map<string, Map<number, number>>();
  for (const [b, bars] of series) price.set(b, new Map(bars.map((x) => [x.t, x.c])));
  const coins = [...series.keys()];
  let eq = 1, peak = 1, maxDd = 0, turnoverTotal = 0, rebalances = 0;
  let weights = new Map<string, number>();
  const monthly = new Map<string, number>();
  const start = Math.ceil(from / (v.everyH * HOUR)) * v.everyH * HOUR;
  for (let t = start; t + v.everyH * HOUR <= to; t += v.everyH * HOUR) {
    // Rendimiento de la cartera actual en este tramo (de t − H a t).
    if (weights.size) {
      let r = 0;
      for (const [b, w] of weights) {
        const p0 = price.get(b)?.get(t - v.everyH * HOUR), p1 = price.get(b)?.get(t);
        if (p0 && p1) r += w * (p1 / p0 - 1);
      }
      const before = eq;
      eq *= 1 + r;
      const m = new Date(t).toISOString().slice(0, 7);
      monthly.set(m, (monthly.get(m) ?? 0) + Math.log(eq / before));
    }
    // Nueva cartera: ranking por el movimiento de las últimas H horas.
    const ranked: { b: string; r: number }[] = [];
    for (const b of coins) {
      const p0 = price.get(b)?.get(t - v.everyH * HOUR), p1 = price.get(b)?.get(t);
      if (p0 && p1) ranked.push({ b, r: p1 / p0 - 1 });
    }
    const next = new Map<string, number>();
    if (ranked.length >= 2 * v.k + 2) {
      ranked.sort((a, c) => a.r - c.r);
      const losers = ranked.slice(0, v.k), winners = ranked.slice(-v.k);
      const longs = v.mode === "reversion" ? losers : winners;
      const shorts = v.mode === "reversion" ? winners : losers;
      for (const x of longs) next.set(x.b, 0.5 / v.k);
      for (const x of shorts) next.set(x.b, -0.5 / v.k);
    }
    let turnover = 0;
    for (const b of new Set([...weights.keys(), ...next.keys()])) turnover += Math.abs((next.get(b) ?? 0) - (weights.get(b) ?? 0));
    eq *= 1 - turnover * (v.feePct / 100);
    turnoverTotal += turnover;
    rebalances++;
    weights = next;
    peak = Math.max(peak, eq);
    maxDd = Math.max(maxDd, 1 - eq / peak);
  }
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const months = [...monthly.values()];
  return {
    key: v.key,
    name: v.name,
    returnPct: r2((eq - 1) * 100),
    maxDrawdownPct: r2(maxDd * 100),
    rebalances,
    costesPct: r2(turnoverTotal * v.feePct),
    mesesPositivosPct: months.length ? r2((months.filter((x) => x > 0).length / months.length) * 100) : null,
  };
}

/** Funding por moneda: lista (t, tasa del periodo) ordenada. */
export type FundingSeries = Map<string, { t: number; rate: number }[]>;

export type CarryVariant = { key: string; name: string; entryApr: number; exitApr: number; maxPos: number; spotFeePct: number; perpFeePct: number };

export function simulateCarry(funding: FundingSeries, v: CarryVariant, from: number, to: number) {
  // Todas las liquidaciones de funding en orden.
  const events: { t: number; base: string; rate: number }[] = [];
  for (const [base, list] of funding) for (const x of list) if (x.t >= from - 4 * 24 * HOUR && x.t < to) events.push({ t: x.t, base, rate: x.rate });
  events.sort((a, b) => a.t - b.t);
  const hist = new Map<string, { t: number; rate: number }[]>();
  const apr = (base: string, t: number, days: number) => {
    const xs = (hist.get(base) ?? []).filter((x) => x.t > t - days * 24 * HOUR);
    if (!xs.length) return null;
    const span = days * 24 * HOUR;
    return (xs.reduce((s, x) => s + x.rate, 0) / span) * 365 * 24 * HOUR * 100; // % anual
  };
  let eq = 1, peak = 1, maxDd = 0, trades = 0, investedHours = 0, lastT = from, costs = 0, collected = 0;
  const pos = new Map<string, { notional: number }>();
  const fee = (v.spotFeePct + v.perpFeePct) / 100;
  for (const e of events) {
    (hist.get(e.base) ?? hist.set(e.base, []).get(e.base)!).push({ t: e.t, rate: e.rate });
    if (e.t < from) continue;
    if (pos.size) investedHours += (e.t - lastT) / HOUR; // tiempo con alguna posición abierta
    lastT = e.t;
    // Cobro (o pago) del funding de esta liquidación: el corto cobra si es positivo.
    const p = pos.get(e.base);
    if (p) {
      const got = p.notional * e.rate;
      eq += got;
      collected += got;
      // Salida si el funding del último día ya no compensa.
      const a1 = apr(e.base, e.t, 1);
      if (a1 !== null && a1 < v.exitApr) {
        const c = p.notional * fee;
        eq -= c;
        costs += c;
        pos.delete(e.base);
      }
    } else if (pos.size < v.maxPos) {
      const a3 = apr(e.base, e.t, 3);
      if (a3 !== null && a3 > v.entryApr) {
        // Capital por posición: 1/maxPos del total; nocional = capital / 1,2 (contado + 20 % de garantía).
        const notional = eq / v.maxPos / 1.2;
        const c = notional * fee;
        eq -= c;
        costs += c;
        pos.set(e.base, { notional });
        trades++;
      }
    }
    peak = Math.max(peak, eq);
    maxDd = Math.max(maxDd, 1 - eq / peak);
  }
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const hours = (to - from) / HOUR;
  return {
    key: v.key,
    name: v.name,
    returnPct: r2((eq - 1) * 100),
    maxDrawdownPct: r2(maxDd * 100),
    trades,
    fundingCobradoPct: r2(collected * 100),
    costesPct: r2(costs * 100),
    tiempoInvertidoPct: r2((investedHours / hours) * 100),
  };
}

export const REVERSAL_VARIANTS: ReversalVariant[] = [
  { key: "rev-4h-3", name: "Reversión cada 4 h · 3+3 monedas · órdenes limitadas (0,02 %)", everyH: 4, k: 3, feePct: 0.02, mode: "reversion" },
  { key: "rev-4h-3-t", name: "Reversión cada 4 h · 3+3 · a mercado (0,07 %)", everyH: 4, k: 3, feePct: 0.07, mode: "reversion" },
  { key: "rev-8h-5", name: "Reversión cada 8 h · 5+5 · limitadas", everyH: 8, k: 5, feePct: 0.02, mode: "reversion" },
  { key: "rev-24h-5", name: "Reversión cada 24 h · 5+5 · limitadas", everyH: 24, k: 5, feePct: 0.02, mode: "reversion" },
  { key: "imp-24h-5", name: "Impulso cada 24 h · 5+5 · limitadas (al revés, para comparar)", everyH: 24, k: 5, feePct: 0.02, mode: "impulso" },
  { key: "imp-4h-3", name: "Impulso cada 4 h · 3+3 · limitadas (al revés, para comparar)", everyH: 4, k: 3, feePct: 0.02, mode: "impulso" },
];

export const CARRY_VARIANTS: CarryVariant[] = [
  { key: "carry-20-kr", name: "Funding > 20 %/año · sale < 5 % · 5 a la vez · comisiones de Kraken", entryApr: 20, exitApr: 5, maxPos: 5, spotFeePct: 0.25, perpFeePct: 0.05 },
  { key: "carry-10-kr", name: "Funding > 10 %/año · sale < 0 % · 5 a la vez · comisiones de Kraken", entryApr: 10, exitApr: 0, maxPos: 5, spotFeePct: 0.25, perpFeePct: 0.05 },
  { key: "carry-20-bar", name: "Funding > 20 %/año · sale < 5 % · 5 a la vez · contado barato (0,1 %)", entryApr: 20, exitApr: 5, maxPos: 5, spotFeePct: 0.1, perpFeePct: 0.05 },
  { key: "carry-30-kr", name: "Funding > 30 %/año · sale < 10 % · 3 a la vez · comisiones de Kraken", entryApr: 30, exitApr: 10, maxPos: 3, spotFeePct: 0.25, perpFeePct: 0.05 },
];
