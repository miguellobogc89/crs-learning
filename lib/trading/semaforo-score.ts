// lib/trading/semaforo-score.ts
// Nota del SEMÁFORO (16/12/2026): la misma regla en la app (Mercado), en la base de datos (columna «score» de
// trading_market_signals) y en los estudios de 6 años (scripts/trading/miner/semaforo_score.py, copia exacta).
//
// Cada mañana, el semáforo hace una estimación de lo que se moverá el mercado ese día:
// - «día normal» = lo que se movió de media el índice (en valor absoluto) en los 60 días anteriores (solo lo ya sabido);
// - Bajista → bajará un día normal; Alcista → subirá un día normal; Lateral → se quedará igual.
// Al terminar el día: error = |lo que se movió de verdad − la estimación|. Acierto si el error no pasa de un día normal
// (el margen). Así se distingue acertar por poco de acertar o fallar por mucho, y el margen se adapta: en épocas
// tranquilas exige más precisión y en épocas locas, menos.
// Sin «server-only»: la usa también la pantalla.

export const SCORE_WINDOW = 60;
/** Días mínimos con dato para calcular el día normal. */
export const SCORE_MIN_DAYS = 5;

export type ScoreState = "flojo" | "lateral" | "fuerte";
export type ScoreInput = { day: string; state: ScoreState; ret1: number | null };
export type ScoreDay = {
  day: string;
  state: ScoreState;
  /** Día normal (= margen), en tanto por uno. */
  normal: number | null;
  /** Movimiento estimado y real del día (en tanto por uno). Real null si el día no ha terminado. */
  est: number | null;
  real: number | null;
  err: number | null;
  hit: boolean | null;
};

/** `rows` en orden de fecha, días seguidos; `ret1` = lo que se movió el índice el día anterior (se sabe esa mañana). */
export function scoreDays(rows: ScoreInput[]): ScoreDay[] {
  return rows.map((r, i) => {
    const past = rows
      .slice(Math.max(0, i - SCORE_WINDOW + 1), i + 1)
      .map((x) => x.ret1)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const normal = past.length >= SCORE_MIN_DAYS ? past.reduce((a, v) => a + Math.abs(v), 0) / past.length : null;
    const est = normal === null ? null : r.state === "flojo" ? -normal : r.state === "fuerte" ? normal : 0;
    const next = rows[i + 1]?.ret1;
    const real = next === undefined || next === null ? null : next;
    const err = est === null || real === null ? null : Math.abs(real - est);
    return { day: r.day, state: r.state, normal, est, real, err, hit: err === null || normal === null ? null : err <= normal };
  });
}

/** Resumen de una lista de días puntuados. */
export function scoreSummary(days: ScoreDay[]) {
  const done = days.filter((d) => d.err !== null);
  return {
    n: done.length,
    hits: done.filter((d) => d.hit).length,
    meanErr: done.length ? done.reduce((a, d) => a + (d.err ?? 0), 0) / done.length : null,
  };
}
