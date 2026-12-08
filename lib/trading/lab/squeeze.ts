// lib/trading/lab/squeeze.ts
// Laboratorio del «espejo de ENJAMBRE»: largos apalancados en las rupturas al alza DENTRO de la defensa (los tirones
// que cierran a los cortos: lo que le salta los stops a ENJAMBRE). Código puro: recibe velas de 1 h y devuelve el
// resultado; no descarga nada.
//
// Regla (al cierre de cada hora, solo con el mercado en defensa):
//  - El cierre rompe el máximo de las 24 h anteriores.
//  - Volumen: la vela de ruptura tiene más de `volMult` veces el volumen medio de las 24 anteriores.
//  - Opcional: funding de Kraken de la moneda negativo en 24 h (muchos en corto que tendrán que cerrar).
//  - Opcional (altcoins): Bitcoin también rompe su máximo de 24 h.
//  - Opcional: no entra si la moneda ya ha subido más de `maxRunPct` desde su mínimo de 24 h (llega tarde).
// Gestión: largo a mercado al cierre, stop a `stopAtr`·ATR(24 h) por debajo, que sube detrás del máximo a
// `trailAtr`·ATR; salida por tiempo a las `maxHoldH` horas. 10 % del dinero de garantía por operación, hasta 10.
// Costes de Kraken Futures (0,05 % + 0,02 % de deslizamiento por lado), funding (los largos pagan si es positivo)
// y liquidación con margen aislado.

export type VBar = { t: number; o: number; h: number; l: number; c: number; v: number };
export type Funding = Map<string, Map<number, number>>;

export type SqueezeVariant = {
  key: string;
  name: string;
  coins: string[];
  leverage: number;
  volMult?: number;
  fundingNegative?: boolean;
  btcConfirm?: boolean;
  maxRunPct?: number;
  stopAtr?: number;
  trailAtr?: number;
  maxHoldH?: number;
};

const HOUR = 3_600_000;
const FEE = 0.0007;
const SIZE = 0.1;
const SLOTS = 10;

type Pos = { base: string; qty: number; entry: number; stop: number; atr: number; high: number; cost: number; openedAt: number; features: Record<string, number | null> };
type Trade = { base: string; pct: number; result: number; reason: "stop" | "tiempo" | "liquidacion"; openedAt: number; closedAt: number; features: Record<string, number | null> };

export function simulateSqueeze(series: Map<string, VBar[]>, attack: Map<string, boolean>, funding: Funding, v: SqueezeVariant, from: number, startCash = 1000) {
  const stopAtr = v.stopAtr ?? 1.5, trailAtr = v.trailAtr ?? 2.5, maxHold = (v.maxHoldH ?? 48) * HOUR;
  const idx = new Map<string, Map<number, number>>();
  for (const [b, bars] of series) idx.set(b, new Map(bars.map((x, i) => [x.t, i])));
  const hours = [...new Set([...series.values()].flatMap((bars) => bars.map((b) => b.t)))].filter((t) => t >= from).sort((a, b) => a - b);
  const btc = series.get("BTC") ?? [];
  const btcIdx = idx.get("BTC") ?? new Map<number, number>();
  const lev = Math.max(1, v.leverage);
  let cash = startCash, peak = startCash, maxDd = 0;
  const pos: Pos[] = [];
  const trades: Trade[] = [];
  const lastExit = new Map<string, number>();
  const daily = new Map<string, { start: number; end: number }>();
  let fundingTotal = 0;
  const funding24 = (base: string, t: number) => {
    const m = funding.get(base);
    if (!m) return null;
    let s = 0, n = 0;
    for (let k = 0; k < 24; k++) { const f = m.get(t - k * HOUR); if (f !== undefined) { s += f; n++; } }
    return n ? s : null;
  };
  const close = (p: Pos, exit: number, at: number, reason: Trade["reason"]) => {
    const gross = p.qty * (exit - p.entry) - p.qty * exit * FEE;
    const result = Math.max(-p.cost, gross);
    cash += p.cost + result;
    trades.push({ base: p.base, pct: (result / p.cost) * 100, result, reason, openedAt: p.openedAt, closedAt: at, features: p.features });
    lastExit.set(p.base, at);
  };

  for (const t of hours) {
    // 1) Posiciones abiertas con la vela de esta hora.
    for (let k = pos.length - 1; k >= 0; k--) {
      const p = pos[k];
      const i = idx.get(p.base)?.get(t);
      if (i === undefined) continue;
      const bar = series.get(p.base)![i];
      const fr = funding.get(p.base)?.get(t);
      if (fr !== undefined) { const f = p.qty * bar.o * fr; cash -= f; fundingTotal -= f; }
      const liq = lev > 1 ? p.entry * (1 - 1 / lev + 0.005) : 0;
      if (lev > 1 && liq > p.stop && bar.l <= liq) { close(p, liq, t, "liquidacion"); pos.splice(k, 1); continue; }
      if (bar.l <= p.stop) { close(p, Math.min(p.stop, bar.o), t, "stop"); pos.splice(k, 1); continue; }
      if (t - p.openedAt >= maxHold) { close(p, bar.c, t + HOUR, "tiempo"); pos.splice(k, 1); continue; }
      p.high = Math.max(p.high, bar.h);
      p.stop = Math.max(p.stop, p.high - trailAtr * p.atr);
    }
    // Equity a precio de cierre.
    let equity = cash;
    for (const p of pos) {
      const i = idx.get(p.base)?.get(t);
      const c = i !== undefined ? series.get(p.base)![i].c : p.entry;
      equity += p.cost + Math.max(-p.cost, p.qty * (c - p.entry));
    }
    peak = Math.max(peak, equity);
    maxDd = Math.max(maxDd, 1 - equity / peak);
    const dkey = new Date(t).toISOString().slice(0, 10);
    const dd = daily.get(dkey);
    if (!dd) daily.set(dkey, { start: equity, end: equity });
    else dd.end = equity;

    // 2) Escáner al cierre de la hora: solo en defensa.
    if (attack.get(dkey) !== false) continue;
    const bi = btcIdx.get(t);
    const btcBreak = bi !== undefined && bi >= 24 && btc[bi].c > Math.max(...btc.slice(bi - 24, bi).map((x) => x.h));
    for (const b of v.coins) {
      if (pos.length >= SLOTS) break;
      if (pos.some((p) => p.base === b)) continue;
      const left = lastExit.get(b);
      if (left !== undefined && t - left < 24 * HOUR) continue;
      const bars = series.get(b);
      const i = idx.get(b)?.get(t);
      if (!bars || i === undefined || i < 48) continue;
      const prev = bars.slice(i - 24, i);
      const hi24 = Math.max(...prev.map((x) => x.h));
      const lo24 = Math.min(...prev.map((x) => x.l));
      const bar = bars[i];
      if (!(bar.c > hi24)) continue;
      const avgV = prev.reduce((s, x) => s + x.v, 0) / prev.length;
      const volRatio = avgV > 0 ? bar.v / avgV : null;
      if (v.volMult && !(volRatio !== null && volRatio >= v.volMult)) continue;
      const fund = funding24(b, t);
      if (v.fundingNegative && !(fund !== null && fund < 0)) continue;
      if (v.btcConfirm && b !== "BTC" && !btcBreak) continue;
      const runPct = lo24 > 0 ? (bar.c / lo24 - 1) * 100 : 0;
      if (v.maxRunPct && runPct > v.maxRunPct) continue;
      const atr = prev.reduce((s, x) => s + (x.h - x.l), 0) / prev.length;
      if (!(atr > 0)) continue;
      let equityNow = cash;
      for (const p of pos) equityNow += p.cost;
      const budget = Math.min(cash, equityNow * SIZE);
      if (budget < 10) break;
      cash -= budget;
      const entry = bar.c;
      pos.push({
        base: b, qty: (budget * lev * (1 - FEE)) / entry, entry, stop: entry - stopAtr * atr, atr, high: entry, cost: budget, openedAt: t + HOUR,
        features: { volRatio, fund24: fund, runPct, atrPct: (atr / entry) * 100, btcBreak: btcBreak ? 1 : 0 },
      });
    }
  }
  // Cierre de lo que quede al último precio.
  for (const p of pos) {
    const bars = series.get(p.base)!;
    close(p, bars[bars.length - 1].c, bars[bars.length - 1].t, "tiempo");
  }
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const wins = trades.filter((x) => x.result > 0);
  // ¿Qué separa las que ganan de las que pierden? (media de cada variable en unas y otras)
  const keys = ["volRatio", "fund24", "runPct", "atrPct", "btcBreak"];
  const profile = Object.fromEntries(keys.map((k) => {
    const g = wins.map((x) => x.features[k]).filter((x): x is number => typeof x === "number");
    const l = trades.filter((x) => x.result <= 0).map((x) => x.features[k]).filter((x): x is number => typeof x === "number");
    return [k, { ganan: g.length ? Math.round(avg(g) * 1e4) / 1e4 : null, pierden: l.length ? Math.round(avg(l) * 1e4) / 1e4 : null }];
  }));
  return {
    variant: v.name,
    key: v.key,
    returnPct: r2((cash / startCash - 1) * 100),
    maxDrawdownPct: r2(maxDd * 100),
    trades: trades.length,
    winRatePct: r2((wins.length / Math.max(1, trades.length)) * 100),
    avgWinPct: r2(avg(wins.map((x) => x.pct))),
    avgLossPct: r2(avg(trades.filter((x) => x.result <= 0).map((x) => x.pct))),
    exits: { stop: trades.filter((x) => x.reason === "stop").length, tiempo: trades.filter((x) => x.reason === "tiempo").length, liquidacion: trades.filter((x) => x.reason === "liquidacion").length },
    fundingEur: r2(fundingTotal),
    profile,
    daily: [...daily.entries()].map(([d, x]) => ({ d, pct: Math.round((x.end / x.start - 1) * 1e5) / 1e3 })),
  };
}

/** Une dos series diarias al 50/50 (reequilibrio diario): rentabilidad y peor caída de la combinación. */
export function combine(a: { d: string; pct: number }[], b: { d: string; pct: number }[]) {
  const mb = new Map(b.map((x) => [x.d, x.pct]));
  let eq = 1, peak = 1, dd = 0;
  for (const x of a) {
    const y = mb.get(x.d) ?? 0;
    eq *= 1 + (0.5 * x.pct + 0.5 * y) / 100;
    peak = Math.max(peak, eq);
    dd = Math.max(dd, 1 - eq / peak);
  }
  return { returnPct: Math.round((eq - 1) * 1e4) / 100, maxDrawdownPct: Math.round(dd * 1e4) / 100 };
}
