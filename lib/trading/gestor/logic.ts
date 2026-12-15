// lib/trading/gestor/logic.ts
// GESTOR de posiciones abiertas (15/12/2026): qué hacer con cada corto mientras está abierto. Regla pura, la misma del
// estudio (scripts/trading/abiertas): 913 operaciones de CENTINELA, elegida con 2021-2024 y examinada con 2025-2026.
//  - «cerrar»: el semáforo deja de permitir cortos.
//  - «aumentar»: con el semáforo en «flojo», la primera vez que una hora cierra ganando la mitad de lo que se arriesgaba
//    (distancia de la entrada al stop inicial). Otro corto igual, una sola vez.
//  - «mantener»: lo demás.
// Cada decisión se toma una vez por posición; tras «cerrar» ya no opina más.
// 15/12/2026: en CENTINELA (roster `gestor: "G v1"`) ya no solo opina: el agente cierra y aumenta según esta regla
// (lib/trading/kamikaze/engine.ts, shortSwarmTurn), y su copia real en Kraken le sigue como a cualquier otro movimiento.

export const GESTOR_RULE = "G v1";
/** Ganancia, en veces lo arriesgado, a partir de la cual aumenta. */
export const ADD_AT_R = 0.5;
export type Advice = "mantener" | "aumentar" | "cerrar";

/** Ganancia de un corto en veces lo que arriesgaba al entrar. */
export const gainR = (entry: number, initialStop: number, price: number) => (initialStop > entry ? (entry - price) / (initialStop - entry) : 0);

export function advise(p: {
  entry: number;
  initialStop: number;
  /** Cierre de la última hora completa con la posición ya abierta (null si aún no hay). */
  hourClose: number | null;
  /** ¿Deja abrir cortos hoy el semáforo? */
  allowShorts: boolean;
  /** Decisiones que ya tomó con esta posición. */
  taken: Advice[];
}): Advice | null {
  if (p.taken.includes("cerrar")) return null;
  if (!p.allowShorts) return "cerrar";
  if (!p.taken.includes("aumentar") && p.hourClose !== null && gainR(p.entry, p.initialStop, p.hourClose) >= ADD_AT_R) return "aumentar";
  return p.taken.length ? null : "mantener";
}

/**
 * Cuánto habría cambiado el resultado de cada decisión, en euros y sin costes, con la posición ya cerrada en `exit`.
 * «cerrar» se compara con seguir hasta el final; «aumentar» gana o pierde con el corto añadido, que sale donde salga el
 * gestor (si luego cerró, en ese precio); «mantener» no cambia nada.
 */
export function evaluate(rows: { advice: Advice; price: number }[], p: { entry: number; quantity: number; exit: number }) {
  const out = rows.find((r) => r.advice === "cerrar")?.price ?? p.exit;
  return rows.map((r) => {
    if (r.advice === "cerrar") return { advice: r.advice, diffEur: p.quantity * (p.exit - r.price), correct: p.exit > r.price };
    if (r.advice === "aumentar") return { advice: r.advice, diffEur: p.quantity * (r.price - out), correct: out < r.price };
    return { advice: r.advice, diffEur: 0, correct: out < r.price };
  });
}
