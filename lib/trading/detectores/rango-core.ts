// lib/trading/detectores/rango-core.ts
// DETECTOR DE RANGO DEL DÍA «R v1» (16/12/2026), del equipo de detectores. Para cada moneda de CENTINELA dice, al
// empezar el día (UTC), cuánto se moverá el precio ese día (máximo − mínimo, respecto a la apertura): estrecho, normal
// o ancho frente a su último año.
// - Previsión: 0,4 · rango de ayer + 0,4 · media de 7 días + 0,2 · media de 30 días.
// - Tercios: los rangos diarios del último año de esa moneda (mínimo 180 días), solo lo ya sabido.
// - Nota: al terminar el día, el rango real con los mismos tercios; acierto si cae en el tercio; «error gordo» si dijo
//   estrecho y fue ancho o al revés.
// Estudio (16/12/2026, 12 monedas, 2021-2026): acierta un 48,5 % (peor moneda 46 %; al azar, 33 %), errores gordos
// un 6,6 %, y el tamaño con un error típico de un tercio; todos los años entre un 45 y un 50 %.
// Usarlo para el stop de CENTINELA NO pasó el juez de 6 años (más unos años, menos otros): por ahora solo informa.
// Sin «server-only»: la usa también la pantalla.

export const RANGE_VERSION = "R v1";
// 16/12/2026: además, lo que se puede operar en Kraken Futures fuera de cripto (precios de Yahoo, sesión del mercado):
// oro, plata, petróleo y Nasdaq 100. Prueba desde 2001: aciertan un 44-51 % (al azar, 33 %) y al menos un 41 % en cada
// década; errores gordos, un 6 %.
export const RANGE_EXTRA: { key: string; label: string; yahoo: string; group: string }[] = [
  { key: "oro", label: "Oro", yahoo: "GC=F", group: "Materias primas" },
  { key: "plata", label: "Plata", yahoo: "SI=F", group: "Materias primas" },
  { key: "petroleo", label: "Petróleo", yahoo: "CL=F", group: "Materias primas" },
  { key: "nasdaq100", label: "Nasdaq 100", yahoo: "^NDX", group: "Índices" },
];
export type RangeState = "estrecho" | "normal" | "ancho";
export type DayBar = { day: string; o: number; h: number; l: number; c: number };
export type RangeDecision = { day: string; state: RangeState; pred: number; lo: number; hi: number };

const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  const p = (s.length - 1) * q;
  const i = Math.floor(p);
  return s[i] + (s[Math.min(s.length - 1, i + 1)] - s[i]) * (p - i);
};
const mean = (xs: number[]) => xs.reduce((a, v) => a + v, 0) / xs.length;
export const rangeOf = (b: DayBar) => (b.h - b.l) / b.o;
export const classifyRange = (v: number, lo: number, hi: number): RangeState => (v <= lo ? "estrecho" : v >= hi ? "ancho" : "normal");

/** Decisión para cada día con al menos 180 días anteriores; la del día siguiente al último cierre, también. */
export function decideRanges(bars: DayBar[]): RangeDecision[] {
  const r = bars.map(rangeOf);
  const out: RangeDecision[] = [];
  for (let d = 180; d <= bars.length; d++) {
    const past = r.slice(Math.max(0, d - 365), d);
    const pred = 0.4 * r[d - 1] + 0.4 * mean(r.slice(d - 7, d)) + 0.2 * mean(r.slice(d - 30, d));
    const lo = quantile(past, 1 / 3);
    const hi = quantile(past, 2 / 3);
    const day = d < bars.length ? bars[d].day : new Date(Date.parse(`${bars[d - 1].day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    out.push({ day, state: classifyRange(pred, lo, hi), pred, lo, hi });
  }
  return out;
}
