// lib/trading/detectores/volatilidad-core.ts
// DETECTOR DE VOLATILIDAD «V v1» (16/12/2026), del equipo de detectores (cada uno, un mercado y una característica).
// Cada día dice si los próximos H días serán tranquilos, normales o agitados en un mercado.
// - Previsión: mezcla de la volatilidad diaria de los últimos 5, 20 y 60 días (0,4 · 0,4 · 0,2); en el Nasdaq, además
//   el VIX (0,3 · 0,3 · 0,4 VIX).
// - Tercios: comparando con la volatilidad de H días vivida en el último año (solo lo ya sabido).
// - Nota: pasados H días, se mide la volatilidad real de esos días con los mismos tercios; acierto si cae en el tercio
//   previsto; «error gordo» si dijo tranquilo y fue agitado o al revés.
// Estudio (16/12/2026, sin mirar el futuro): a 1 mes acierta un 51-57 % en S&P 500, Nasdaq, DAX e IBEX desde el 2000
// (al azar, 26-29 %) y un 45 % en cripto 2021-2026 (azar 27 %), en todas las décadas y años. Sin «server-only»: la usa
// también la pantalla.

export const VOL_VERSION = "V v1";
export type VolState = "tranquilo" | "normal" | "agitado";
export type VolMarket = "cripto" | "sp500" | "nasdaq" | "dax" | "ibex" | "nikkei" | "ftse" | "cac" | "eurostoxx" | "hangseng" | "oro" | "petroleo" | "plata" | "bonos" | "eurusd";
// 16/12/2026: ampliado a más bolsas, materias primas, bonos y divisas. Prueba desde 1995-2007 (según el dato): todos
// aciertan un 51-57 % a 1 mes y entre un 46 % y un 65 % en cada década (al azar, ~33 %).
export const VOL_MARKETS: { key: VolMarket; label: string; horizon: number; year: number; group: string }[] = [
  { key: "cripto", label: "Cripto", horizon: 30, year: 365, group: "Cripto" },
  { key: "sp500", label: "S&P 500", horizon: 20, year: 252, group: "Bolsas" },
  { key: "nasdaq", label: "Nasdaq", horizon: 20, year: 252, group: "Bolsas" },
  { key: "eurostoxx", label: "Euro Stoxx 50", horizon: 20, year: 252, group: "Bolsas" },
  { key: "dax", label: "DAX", horizon: 20, year: 252, group: "Bolsas" },
  { key: "ibex", label: "IBEX", horizon: 20, year: 252, group: "Bolsas" },
  { key: "cac", label: "CAC", horizon: 20, year: 252, group: "Bolsas" },
  { key: "ftse", label: "FTSE", horizon: 20, year: 252, group: "Bolsas" },
  { key: "nikkei", label: "Nikkei", horizon: 20, year: 252, group: "Bolsas" },
  { key: "hangseng", label: "Hang Seng", horizon: 20, year: 252, group: "Bolsas" },
  { key: "oro", label: "Oro", horizon: 20, year: 252, group: "Materias primas" },
  { key: "plata", label: "Plata", horizon: 20, year: 252, group: "Materias primas" },
  { key: "petroleo", label: "Petróleo", horizon: 20, year: 252, group: "Materias primas" },
  { key: "bonos", label: "Bonos EE. UU.", horizon: 20, year: 252, group: "Otros" },
  { key: "eurusd", label: "Euro/dólar", horizon: 20, year: 252, group: "Otros" },
];

export type VolDecision = {
  day: string;
  state: VolState;
  /** Volatilidad diaria prevista y límites de los tercios (desviación de los cambios diarios). */
  pred: number;
  lo: number;
  hi: number;
};

const std = (xs: number[]) => {
  const m = xs.reduce((a, v) => a + v, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, v) => a + (v - m) ** 2, 0) / (xs.length - 1));
};
const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  const p = (s.length - 1) * q;
  const i = Math.floor(p);
  return s[i] + (s[Math.min(s.length - 1, i + 1)] - s[i]) * (p - i);
};
export const classify = (v: number, lo: number, hi: number): VolState => (v <= lo ? "tranquilo" : v >= hi ? "agitado" : "normal");

/**
 * Decisiones para cada día con datos suficientes. `closes`: cierres diarios en orden (día = fecha del cierre). La
 * decisión del día d usa los cierres hasta d-1. `vix` (opcional): VIX por fecha, ya en puntos.
 */
export function decideAll(closes: { day: string; c: number }[], horizon: number, year: number, vix?: Map<string, number>): VolDecision[] {
  const r: number[] = [NaN];
  for (let i = 1; i < closes.length; i++) r.push(Math.log(closes[i].c / closes[i - 1].c));
  const realH: number[] = r.map((_, i) => (i >= horizon ? std(r.slice(i - horizon + 1, i + 1)) : NaN));
  const out: VolDecision[] = [];
  for (let d = 1; d < closes.length + 1; d++) {
    const k = d - 1; // último cierre conocido la mañana del día d
    if (k < 60 || k - year / 2 < horizon) continue;
    const hist = realH.slice(Math.max(horizon, k - year + 1), k + 1).filter((v) => Number.isFinite(v));
    if (hist.length < year / 2) continue;
    const s = (n: number) => std(r.slice(k - n + 1, k + 1));
    let pred = 0.4 * s(5) + 0.4 * s(20) + 0.2 * s(60);
    if (vix) {
      const v = vix.get(closes[k].day);
      if (v) pred = 0.3 * s(5) + 0.3 * s(20) + 0.4 * (v / 100 / Math.sqrt(252));
    }
    const lo = quantile(hist, 1 / 3);
    const hi = quantile(hist, 2 / 3);
    const day = d < closes.length ? closes[d].day : nextDay(closes[k].day);
    out.push({ day, state: classify(pred, lo, hi), pred, lo, hi });
  }
  return out;
}

function nextDay(day: string) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

/** Volatilidad real de los H días que empiezan en `day` (null si aún no han pasado). */
export function realizedFrom(closes: { day: string; c: number }[], day: string, horizon: number): number | null {
  const i = closes.findIndex((x) => x.day >= day);
  if (i < 1 || i + horizon - 1 >= closes.length) return null;
  const r: number[] = [];
  for (let j = i; j < i + horizon; j++) r.push(Math.log(closes[j].c / closes[j - 1].c));
  return std(r);
}
