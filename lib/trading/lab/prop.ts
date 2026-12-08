// lib/trading/lab/prop.ts
// Laboratorio del agente para cuentas de fondeo (Kraken Prop / Breakout): las señales de ENJAMBRE (cortos en
// defensa), pero sin apalancamiento y con la gestión del riesgo pensada para no romper nunca las reglas:
// riesgo fijo por operación, pocas posiciones a la vez, freno diario y frenos por caída total.
//
// Reglas de la prueba (1-Step Classic): objetivo +10 %, pérdida diaria máx. 3 % y caída máx. 6 % (fija, sobre el
// saldo inicial). Se comprueban con el peor precio de cada vela (el máximo, en cortos). Se simulan pruebas que
// empiezan cada semana; las aprobadas siguen 90 días como cuenta fondeada (mismas reglas, retiradas mensuales del
// beneficio, el 80 % para el trader).

import { noiseIdea } from "../carta";
import type { Funding, HBar } from "./swarm";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const FEE = 0.0007; // Kraken Futures: 0,05 % + 0,02 % de deslizamiento por lado

export type PropConfig = {
  key: string;
  name: string;
  /** % del saldo inicial que se arriesga en cada operación (distancia al stop × tamaño). */
  riskPct: number;
  maxOpen: number;
  /** Deja de abrir en el día si lleva esta pérdida (en % del saldo inicial). */
  dailyStopPct: number;
  /** Con la cuenta a −X % del inicio, arriesga la mitad. */
  halveAtPct?: number;
  /** Con la cuenta a −X % del inicio, deja de abrir para siempre. */
  stopAtPct?: number;
  /** Exposición total máxima en veces el saldo (1 = sin apalancamiento). */
  maxExposure?: number;
};

export const PROP_RULES = { target: 0.1, dailyLoss: 0.03, maxDrawdown: 0.06 };

type Signal = { base: string; entry: number; stop: number; trail: number };
type Pos = { base: string; qty: number; entry: number; stop: number; trail: number; low: number };

/** Señales de ENJAMBRE por hora (al cierre de la vela), igual que el laboratorio y el escáner. */
export function enjambreSignals(series: Map<string, HBar[]>, coins: string[]) {
  const out = new Map<number, Signal[]>();
  for (const b of coins) {
    const bars = series.get(b);
    if (!bars) continue;
    for (let i = 23; i < bars.length; i++) {
      const win = bars.slice(i - 23, i + 1);
      const price = win[win.length - 1].c;
      const r = noiseIdea(win, price);
      if (!r || r.entry < price) continue;
      const w = (r.target - r.invalidation) / 1.1;
      const lo = r.invalidation + 0.3 * w;
      const stop = lo + 0.5 * w;
      if (!(stop > price)) continue;
      const t = bars[i].t;
      (out.get(t) ?? out.set(t, []).get(t)!).push({ base: b, entry: price, stop, trail: 0.5 * w });
    }
  }
  return out;
}

type RunResult = { outcome: "aprobada" | "suspendida" | "parada" | "sin terminar"; days: number; payouts: number; breached: boolean };

function run(
  start: number, end: number, mode: "prueba" | "fondeada", c: PropConfig,
  ctx: { series: Map<string, HBar[]>; idx: Map<string, Map<number, number>>; signals: Map<number, Signal[]>; attack: Map<string, boolean>; funding: Funding },
): RunResult {
  let bal = 1; // saldo realizado (1 = saldo inicial)
  const pos: Pos[] = [];
  let dayKey = "", dayStart = 1, dayStopped = false, stoppedForGood = false, payouts = 0, lastPayout = start;
  const barAt = (b: string, t: number) => {
    const i = ctx.idx.get(b)?.get(t);
    return i === undefined ? null : ctx.series.get(b)![i];
  };
  for (let t = start; t < end; t += HOUR) {
    const dk = new Date(t).toISOString().slice(0, 10);
    // Valor al empezar la hora (para el día nuevo).
    const markNow = () => bal + pos.reduce((s, p) => s + p.qty * (p.entry - (barAt(p.base, t - HOUR)?.c ?? p.entry)), 0);
    if (dk !== dayKey) { dayKey = dk; dayStart = markNow(); dayStopped = false; }
    // 1) Peor momento de la vela: ¿rompe las reglas?
    let worst = bal;
    for (const p of pos) {
      const bar = barAt(p.base, t);
      if (!bar) { worst += p.qty * (p.entry - p.low); continue; }
      const adverse = bar.h >= p.stop ? Math.max(p.stop, bar.o) : bar.h;
      worst += p.qty * (p.entry - adverse) - p.qty * adverse * FEE;
    }
    if (worst <= 1 - PROP_RULES.maxDrawdown || worst <= dayStart - PROP_RULES.dailyLoss) {
      return { outcome: "suspendida", days: (t - start) / DAY, payouts, breached: true };
    }
    // 2) Gestión: stops, funding y stop que baja detrás del precio.
    for (let k = pos.length - 1; k >= 0; k--) {
      const p = pos[k];
      const bar = barAt(p.base, t);
      if (!bar) continue;
      const fr = ctx.funding.get(p.base)?.get(t);
      if (fr !== undefined) bal += p.qty * bar.o * fr; // el corto cobra si es positivo
      if (bar.h >= p.stop) {
        const exit = Math.max(p.stop, bar.o);
        bal += p.qty * (p.entry - exit) - p.qty * exit * FEE;
        pos.splice(k, 1);
        continue;
      }
      p.low = Math.min(p.low, bar.l);
      p.stop = Math.min(p.stop, p.low + p.trail);
    }
    const equity = bal + pos.reduce((s, p) => s + p.qty * (p.entry - (barAt(p.base, t)?.c ?? p.entry)), 0);
    if (mode === "prueba" && equity >= 1 + PROP_RULES.target) {
      return { outcome: "aprobada", days: (t - start) / DAY, payouts: 0, breached: false };
    }
    // Fondeada: retirada mensual de lo que esté por encima del saldo inicial (sin posiciones abiertas).
    if (mode === "fondeada" && t - lastPayout >= 30 * DAY && !pos.length && bal > 1) {
      payouts += (bal - 1) * 0.8;
      bal = 1;
      lastPayout = t;
    }
    // 3) Frenos del agente.
    if (equity - dayStart <= -c.dailyStopPct / 100) dayStopped = true;
    if (c.stopAtPct && equity <= 1 - c.stopAtPct / 100) stoppedForGood = true;
    if (stoppedForGood && !pos.length && mode === "prueba") return { outcome: "parada", days: (t - start) / DAY, payouts, breached: false };
    if (dayStopped || stoppedForGood || ctx.attack.get(dk) !== false) continue;
    // 4) Entradas nuevas (señales de esta hora), con riesgo fijo y sin pasar de la exposición máxima.
    const sigs = ctx.signals.get(t);
    if (!sigs) continue;
    const risk = (c.halveAtPct && equity <= 1 - c.halveAtPct / 100 ? c.riskPct / 2 : c.riskPct) / 100;
    for (const s of sigs) {
      if (pos.length >= c.maxOpen) break;
      if (pos.some((p) => p.base === s.base)) continue;
      const dist = (s.stop - s.entry) / s.entry;
      if (!(dist > 0.002)) continue;
      let notional = risk / dist; // en veces el saldo inicial
      const used = pos.reduce((a, p) => a + p.qty * p.entry, 0);
      notional = Math.min(notional, (c.maxExposure ?? 1) * equity - used);
      if (notional < 0.02) break;
      const qty = notional / s.entry;
      bal -= notional * FEE;
      pos.push({ base: s.base, qty, entry: s.entry, stop: s.stop, trail: s.trail, low: s.entry });
    }
  }
  if (mode === "fondeada") {
    const last = bal + pos.reduce((s, p) => s + p.qty * (p.entry - p.low), 0);
    return { outcome: "sin terminar", days: (end - start) / DAY, payouts: payouts + Math.max(0, last - 1) * 0.8, breached: false };
  }
  return { outcome: "sin terminar", days: (end - start) / DAY, payouts, breached: false };
}

export function simulateProp(series: Map<string, HBar[]>, signals: Map<number, Signal[]>, attack: Map<string, boolean>, funding: Funding, c: PropConfig, from: number, to: number) {
  const idx = new Map<string, Map<number, number>>();
  for (const [b, bars] of series) idx.set(b, new Map(bars.map((x, i) => [x.t, i])));
  const ctx = { series, idx, signals, attack, funding };
  const starts: number[] = [];
  for (let t = Math.ceil(from / DAY) * DAY; t < to - 30 * DAY; t += 7 * DAY) starts.push(t);
  const evals = starts.map((s) => ({ start: s, ...run(s, to, "prueba", c, ctx) }));
  const passed = evals.filter((e) => e.outcome === "aprobada");
  const funded = passed.map((e) => {
    const s = e.start + Math.ceil(e.days) * DAY;
    return run(s, Math.min(to, s + 90 * DAY), "fondeada", c, ctx);
  });
  const pct = (n: number) => Math.round((n / Math.max(1, evals.length)) * 1000) / 10;
  const median = (xs: number[]) => { const a = [...xs].sort((x, y) => x - y); return a.length ? Math.round(a[Math.floor(a.length / 2)]) : null; };
  return {
    key: c.key,
    name: c.name,
    pruebas: evals.length,
    aprobadasPct: pct(passed.length),
    suspendidasPct: pct(evals.filter((e) => e.outcome === "suspendida").length),
    paradasPct: pct(evals.filter((e) => e.outcome === "parada").length),
    sinTerminarPct: pct(evals.filter((e) => e.outcome === "sin terminar").length),
    diasParaAprobar: median(passed.map((e) => e.days)),
    fondeada90d: funded.length
      ? {
          cuentas: funded.length,
          rotasPct: Math.round((funded.filter((f) => f.breached).length / funded.length) * 1000) / 10,
          /** Lo que cobra el trader de media en 90 días, en % del tamaño de la cuenta (ya con su 80 %). */
          cobroMedioPct: Math.round((funded.reduce((a, f) => a + f.payouts, 0) / funded.length) * 10_000) / 100,
        }
      : null,
  };
}

export const PROP_CONFIGS: PropConfig[] = [
  { key: "r05-4", name: "Riesgo 0,5 % · 4 a la vez · freno diario 2 % · frenos 4/5 %", riskPct: 0.5, maxOpen: 4, dailyStopPct: 2, halveAtPct: 4, stopAtPct: 5 },
  { key: "r025-4", name: "Riesgo 0,25 % · 4 a la vez · freno diario 2 % · frenos 4/5 %", riskPct: 0.25, maxOpen: 4, dailyStopPct: 2, halveAtPct: 4, stopAtPct: 5 },
  { key: "r1-3", name: "Riesgo 1 % · 3 a la vez · freno diario 2 % · frenos 4/5 %", riskPct: 1, maxOpen: 3, dailyStopPct: 2, halveAtPct: 4, stopAtPct: 5 },
  { key: "r05-3-15", name: "Riesgo 0,5 % · 3 a la vez · freno diario 1,5 % · frenos 4/5 %", riskPct: 0.5, maxOpen: 3, dailyStopPct: 1.5, halveAtPct: 4, stopAtPct: 5 },
  { key: "r05-4-sinfrenos", name: "Riesgo 0,5 % · 4 a la vez · sin frenos (para comparar)", riskPct: 0.5, maxOpen: 4, dailyStopPct: 99 },
  { key: "r075-4", name: "Riesgo 0,75 % · 4 a la vez · freno diario 2 % · frenos 4/5 %", riskPct: 0.75, maxOpen: 4, dailyStopPct: 2, halveAtPct: 4, stopAtPct: 5 },
];
