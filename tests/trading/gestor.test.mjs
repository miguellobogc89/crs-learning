// Gestor de posiciones abiertas: la regla (mantener, aumentar, cerrar) y cómo se puntúa.
import test from "node:test";
import assert from "node:assert/strict";
import { load } from "./helpers.mjs";

const G = load("lib/trading/gestor/logic.ts");
const p = { entry: 100, initialStop: 104, hourClose: 99, allowShorts: true, taken: [] };

test("gestor: mantiene, aumenta una vez a 0,5 R y cierra al apagarse el semáforo", () => {
  assert.equal(G.advise(p), "mantener");
  assert.equal(G.advise({ ...p, taken: ["mantener"] }), null);
  assert.equal(G.advise({ ...p, hourClose: 98, taken: ["mantener"] }), "aumentar");
  assert.equal(G.advise({ ...p, hourClose: 90, taken: ["mantener", "aumentar"] }), null);
  assert.equal(G.advise({ ...p, hourClose: null, taken: ["mantener"] }), null);
  assert.equal(G.advise({ ...p, hourClose: 90, allowShorts: false, taken: ["mantener", "aumentar"] }), "cerrar");
  assert.equal(G.advise({ ...p, allowShorts: false, taken: ["cerrar"] }), null);
});

test("gestor: puntúa cada decisión frente a lo que hizo el agente", () => {
  const rows = [{ advice: "mantener", price: 100 }, { advice: "aumentar", price: 98 }, { advice: "cerrar", price: 95 }];
  const r = Object.fromEntries(G.evaluate(rows, { entry: 100, quantity: 2, exit: 97 }).map((x) => [x.advice, x]));
  assert.deepEqual([r.cerrar.diffEur, r.cerrar.correct], [4, true]); // salió en 97: cerrar en 95 ganaba 2 € más por unidad
  assert.deepEqual([r.aumentar.diffEur, r.aumentar.correct], [6, true]); // el añadido sale con el cierre del gestor, en 95
  assert.deepEqual([r.mantener.diffEur, r.mantener.correct], [0, true]);
  const late = G.evaluate([{ advice: "cerrar", price: 95 }], { entry: 100, quantity: 2, exit: 90 })[0];
  assert.deepEqual([late.diffEur, late.correct], [-10, false]); // cerrar se habría perdido el resto de la caída
});
