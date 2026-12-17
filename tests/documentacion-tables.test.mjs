import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import ts from "typescript";
import fs from "node:fs";
const src = fs.readFileSync(new URL("../lib/documentacion/tables.ts", import.meta.url), "utf8");
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const mod = { exports: {} }; new Function("module", "exports", "require", js)(mod, mod.exports, createRequire(import.meta.url));
const { splitTables } = mod.exports;

test("a recipe sheet splits into tables with their own headers and titles", () => {
  const rows = [
    ["", "", "", ""],
    ["", "PRODUCCION 2026", "FEBRERO", "MARZO"],
    ["", "CUBETA HELADO", "101.00 ", "150.00"],
    ["", "", "", ""],
    ["", "COSTE INFRAEST.", "35,780.41", "€"],
    ["", "", "", ""],
    ["1", "HELADO FRESA", "", ""],
    ["", "INGREDIENTES", "CANTIDAD", "UD."],
    ["", "AGUA", "2.50", "L/Kg"],
    ["", "FRESA 500", "1.25", "Kg"],
  ];
  const t = splitTables(rows);
  assert.equal(t.length, 3);
  assert.deepEqual(t[0].columnas, ["PRODUCCION 2026", "FEBRERO", "MARZO"]);
  assert.deepEqual(t[0].filas, [["CUBETA HELADO", "101.00", "150.00"]]);
  assert.deepEqual(t[1].columnas, ["Columna 1", "Columna 2", "Columna 3"]);
  assert.equal(t[2].titulo, "1 · HELADO FRESA");
  assert.deepEqual(t[2].columnas, ["INGREDIENTES", "CANTIDAD", "UD."]);
  assert.deepEqual(t[2].numericas, [false, true, false]);
  assert.equal(t[2].filas.length, 2);
});

test("a read table keeps its own column names", () => {
  const t = splitTables([["Leche", "2"], ["Nata", "1"]], ["Producto", "Cajas"]);
  assert.equal(t.length, 1);
  assert.deepEqual(t[0].columnas, ["Producto", "Cajas"]);
  assert.equal(t[0].filas.length, 2);
});
