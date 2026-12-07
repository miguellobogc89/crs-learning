// lib/trading/lab/orb.ts
// Laboratorio de la «regla de la primera vela» (Opening Range Breakout a la apertura de Nueva York).
// Código puro: recibe las velas de cada sesión y devuelve las operaciones; no descarga nada ni toca la base.
//
// Rango: la primera vela de 5 min tras las 9:30 de Nueva York (máximo y mínimo).
// Variantes:
//  - "simple": la primera vela que CIERRA fuera del rango entra a favor; stop en el lado contrario del rango.
//  - "volumen": igual, pero la vela de ruptura necesita más del doble de volumen que la media de las anteriores.
//  - "fvg": ruptura con hueco entre mechas (Fair Value Gap) que cruza el nivel; se espera a que el precio vuelva al
//    hueco y se entra con una vela envolvente a favor; stop bajo/sobre el hueco (o el extremo del retesteo).
// Una operación al día como mucho; objetivo a k veces el riesgo; si no llega a stop ni objetivo, se cierra al final
// de la ventana. Costes por lado (comisión + deslizamiento) descontados en cada operación.

export type OBar = { t: number; o: number; h: number; l: number; c: number; v: number };

export type OrbRule = "simple" | "volumen" | "fvg";

export type OrbVariant = {
  key: string;
  name: string;
  rule: OrbRule;
  /** Objetivo en múltiplos del riesgo (1:2 → 2). */
  rr: number;
  /** Multiplicador de volumen para la regla "volumen" (2 = más del doble de la media). */
  volMult?: number;
  /** Velas anteriores para la media de volumen. */
  volLookback?: number;
};

export type OrbSession = {
  /** Día (YYYY-MM-DD, hora de Nueva York). */
  day: string;
  /** Apertura de la sesión (9:30 NY) en ms. */
  open: number;
  /** Velas desde un rato antes de la apertura hasta el final de la ventana, en orden. */
  bars: OBar[];
  /** Duración de cada vela en ms (60_000 o 300_000). */
  barMs: number;
  /** Hasta cuándo se aceptan entradas (ms). */
  entryUntil: number;
  /** Cierre forzoso de la operación (ms). */
  exitAt: number;
};

export type OrbTrade = {
  day: string;
  side: "long" | "short";
  entryAt: number;
  entry: number;
  stop: number;
  target: number;
  exit: number;
  exitAt: number;
  reason: "objetivo" | "stop" | "tiempo";
  /** Distancia al stop en % del precio de entrada. */
  riskPct: number;
  /** Resultado en múltiplos de riesgo, ya con costes. */
  r: number;
};

export type OrbResult = {
  variant: string;
  name: string;
  sessions: number;
  trades: number;
  noSetup: number;
  wins: number;
  losses: number;
  timeouts: number;
  winRatePct: number;
  avgR: number;
  totalR: number;
  /** Peor racha (en R) desde un máximo. */
  maxDrawdownR: number;
  /** Rentabilidad arriesgando `riskPerTradePct` del saldo en cada operación (interés compuesto), con tope de apalancamiento. */
  returnPct: number;
  maxDrawdownPct: number;
  avgRiskPct: number;
  /** Veces que el apalancamiento necesario superó el tope y se redujo el tamaño. */
  cappedTrades: number;
  longs: number;
  shorts: number;
  /** Resultado por mes (R), para ver si depende de unos pocos meses. */
  byMonth: { month: string; trades: number; r: number }[];
};

const engulfs = (prev: OBar, b: OBar, side: "long" | "short") =>
  side === "long"
    ? prev.c < prev.o && b.c > b.o && b.c >= prev.o && b.o <= prev.c
    : prev.c > prev.o && b.c < b.o && b.c <= prev.o && b.o >= prev.c;

/** Gestiona una operación abierta desde la vela `from` (exclusive) hasta exitAt. Stop antes que objetivo si caen en la misma vela. */
function manage(s: OrbSession, from: number, side: "long" | "short", entry: number, stop: number, target: number) {
  for (let i = from + 1; i < s.bars.length; i++) {
    const b = s.bars[i];
    if (b.t >= s.exitAt) return { exit: b.o, exitAt: b.t, reason: "tiempo" as const };
    if (side === "long") {
      if (b.l <= stop) return { exit: Math.min(stop, b.o), exitAt: b.t, reason: "stop" as const };
      if (b.h >= target) return { exit: Math.max(target, b.o), exitAt: b.t, reason: "objetivo" as const };
    } else {
      if (b.h >= stop) return { exit: Math.max(stop, b.o), exitAt: b.t, reason: "stop" as const };
      if (b.l <= target) return { exit: Math.min(target, b.o), exitAt: b.t, reason: "objetivo" as const };
    }
  }
  const last = s.bars[s.bars.length - 1];
  return { exit: last.c, exitAt: last.t + s.barMs, reason: "tiempo" as const };
}

/** Busca la entrada del día según la regla. Devuelve null si no hay setup. */
export function orbDay(s: OrbSession, v: OrbVariant, costPct: number): OrbTrade | null {
  const rangeEnd = s.open + 300_000;
  const rangeBars = s.bars.filter((b) => b.t >= s.open && b.t < rangeEnd);
  if (!rangeBars.length) return null;
  const H = Math.max(...rangeBars.map((b) => b.h));
  const L = Math.min(...rangeBars.map((b) => b.l));
  if (!(H > L)) return null;
  const start = s.bars.findIndex((b) => b.t >= rangeEnd);
  if (start < 0) return null;

  const open = (i: number, side: "long" | "short", entry: number, stop: number): OrbTrade | null => {
    const risk = Math.abs(entry - stop);
    if (!(risk > 0)) return null;
    const target = side === "long" ? entry + v.rr * risk : entry - v.rr * risk;
    const m = manage(s, i, side, entry, stop, target);
    const gross = side === "long" ? m.exit - entry : entry - m.exit;
    // Costes: comisión + deslizamiento en la entrada y en la salida, en precio.
    const cost = (entry + m.exit) * (costPct / 100);
    return {
      day: s.day, side, entryAt: s.bars[i].t + s.barMs, entry, stop, target,
      exit: m.exit, exitAt: m.exitAt, reason: m.reason,
      riskPct: (risk / entry) * 100, r: (gross - cost) / risk,
    };
  };

  if (v.rule === "simple" || v.rule === "volumen") {
    for (let i = start; i < s.bars.length; i++) {
      const b = s.bars[i];
      if (b.t >= s.entryUntil) return null;
      const side = b.c > H ? "long" : b.c < L ? "short" : null;
      if (!side) continue;
      if (v.rule === "volumen") {
        const prev = s.bars.slice(Math.max(0, i - (v.volLookback ?? 20)), i).filter((x) => x.v > 0);
        const avg = prev.length ? prev.reduce((a, x) => a + x.v, 0) / prev.length : 0;
        if (!(avg > 0) || b.v <= (v.volMult ?? 2) * avg) continue; // sin volumen no cuenta: sigue mirando
      }
      return open(i, side, b.c, side === "long" ? L : H);
    }
    return null;
  }

  // FVG: hueco entre la vela i-2 y la i, con la vela del medio cruzando el nivel con cuerpo.
  let gap: { side: "long" | "short"; top: number; bottom: number; at: number } | null = null;
  for (let i = Math.max(start, 2); i < s.bars.length; i++) {
    const b = s.bars[i];
    if (b.t >= s.entryUntil) return null;
    if (!gap) {
      const a = s.bars[i - 2], mid = s.bars[i - 1];
      if (mid.t < rangeEnd) continue;
      if (a.h < b.l && mid.o <= H && mid.c > H) gap = { side: "long", bottom: a.h, top: b.l, at: i };
      else if (a.l > b.h && mid.o >= L && mid.c < L) gap = { side: "short", top: a.l, bottom: b.h, at: i };
      continue;
    }
    // Invalidación: cierra al otro lado del hueco.
    if (gap.side === "long" && b.c < gap.bottom) { gap = null; continue; }
    if (gap.side === "short" && b.c > gap.top) { gap = null; continue; }
    // Retesteo: alguna vela desde el hueco ha entrado en él, y esta es envolvente a favor.
    const since = s.bars.slice(gap.at + 1, i + 1);
    const touched = gap.side === "long" ? since.some((x) => x.l <= gap!.top) : since.some((x) => x.h >= gap!.bottom);
    if (!touched || !engulfs(s.bars[i - 1], b, gap.side)) continue;
    const stop = gap.side === "long" ? Math.min(gap.bottom, ...since.map((x) => x.l)) : Math.max(gap.top, ...since.map((x) => x.h));
    return open(i, gap.side, b.c, stop);
  }
  return null;
}

/**
 * Simula todas las sesiones. Riesgo fijo por operación sobre el saldo; si el stop es tan corto que haría falta más
 * apalancamiento que `maxLeverage`, se reduce el tamaño (y se arriesga menos).
 */
export function simulateOrb(sessions: OrbSession[], v: OrbVariant, opts: { costPct: number; riskPerTradePct: number; maxLeverage: number }): OrbResult & { list: OrbTrade[] } {
  const list: OrbTrade[] = [];
  for (const s of sessions) {
    const t = orbDay(s, v, opts.costPct);
    if (t) list.push(t);
  }
  let eq = 1, peak = 1, ddPct = 0, cum = 0, peakR = 0, ddR = 0, capped = 0;
  for (const t of list) {
    const wantNotional = opts.riskPerTradePct / t.riskPct; // múltiplo del saldo
    const lev = Math.min(wantNotional, opts.maxLeverage);
    if (wantNotional > opts.maxLeverage) capped++;
    const realRiskPct = lev * t.riskPct; // % del saldo realmente arriesgado
    eq *= 1 + (t.r * realRiskPct) / 100;
    if (eq <= 0) eq = 0;
    peak = Math.max(peak, eq);
    ddPct = Math.max(ddPct, peak > 0 ? (1 - eq / peak) * 100 : 100);
    cum += t.r;
    peakR = Math.max(peakR, cum);
    ddR = Math.max(ddR, peakR - cum);
  }
  const months = new Map<string, { trades: number; r: number }>();
  for (const t of list) {
    const m = months.get(t.day.slice(0, 7)) ?? { trades: 0, r: 0 };
    m.trades++;
    m.r += t.r;
    months.set(t.day.slice(0, 7), m);
  }
  const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
  const wins = list.filter((t) => t.reason === "objetivo").length;
  const losses = list.filter((t) => t.reason === "stop").length;
  return {
    variant: v.key,
    name: v.name,
    sessions: sessions.length,
    trades: list.length,
    noSetup: sessions.length - list.length,
    wins,
    losses,
    timeouts: list.length - wins - losses,
    winRatePct: list.length ? round((list.filter((t) => t.r > 0).length / list.length) * 100, 1) : 0,
    avgR: list.length ? round(cum / list.length, 3) : 0,
    totalR: round(cum),
    maxDrawdownR: round(ddR),
    returnPct: round((eq - 1) * 100),
    maxDrawdownPct: round(ddPct),
    avgRiskPct: list.length ? round(list.reduce((a, t) => a + t.riskPct, 0) / list.length, 3) : 0,
    cappedTrades: capped,
    longs: list.filter((t) => t.side === "long").length,
    shorts: list.filter((t) => t.side === "short").length,
    byMonth: [...months.entries()].sort().map(([month, m]) => ({ month, trades: m.trades, r: round(m.r) })),
    list,
  };
}

/** Las variantes que se prueban: tres reglas con objetivo 1:2 y 1:3, y la simple 1:1 como referencia del reel. */
export const ORB_VARIANTS: OrbVariant[] = [
  { key: "simple-1", name: "Simple 1:1 (la del reel)", rule: "simple", rr: 1 },
  { key: "simple-2", name: "Simple 1:2", rule: "simple", rr: 2 },
  { key: "simple-3", name: "Simple 1:3", rule: "simple", rr: 3 },
  { key: "vol-2", name: "Volumen ×2 · 1:2", rule: "volumen", rr: 2, volMult: 2, volLookback: 20 },
  { key: "vol-3", name: "Volumen ×2 · 1:3", rule: "volumen", rr: 3, volMult: 2, volLookback: 20 },
  { key: "fvg-2", name: "FVG + envolvente · 1:2", rule: "fvg", rr: 2 },
  { key: "fvg-3", name: "FVG + envolvente · 1:3", rule: "fvg", rr: 3 },
];

/** Offset de Nueva York respecto a UTC (en horas, negativo) para un instante dado. */
export function nyOffsetHours(at: number): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23", day: "numeric" }).formatToParts(new Date(at));
  const nyHour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const nyDay = Number(parts.find((p) => p.type === "day")?.value ?? 0);
  const d = new Date(at);
  let diff = nyHour - d.getUTCHours();
  if (nyDay !== d.getUTCDate()) diff += nyDay > d.getUTCDate() ? 24 : -24;
  if (diff > 12) diff -= 24;
  if (diff < -12) diff += 24;
  return diff;
}

/** 9:30 de Nueva York de un día (YYYY-MM-DD) en ms UTC. */
export function nyOpen(day: string): number {
  const noonUtc = Date.parse(`${day}T12:00:00Z`);
  const off = nyOffsetHours(noonUtc); // -4 (verano) o -5 (invierno)
  return Date.parse(`${day}T09:30:00Z`) - off * 3_600_000;
}
