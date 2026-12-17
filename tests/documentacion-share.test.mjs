import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import ts from "typescript";
import fs from "node:fs";
const src = fs.readFileSync(new URL("../lib/documentacion/share.ts", import.meta.url), "utf8").replace('import "server-only";', "");
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const mod = { exports: {} }; new Function("module", "exports", "require", "process", js)(mod, mod.exports, createRequire(import.meta.url), { env: { AUTH_SECRET: "x".repeat(32) } });
const { shareToken, readShareToken, OFFICE } = mod.exports;
const id = "d70b7941-a88b-4cba-8e4a-376137202065";

test("a temporary link opens its file and expires", () => {
  const now = Date.UTC(2026, 11, 17, 12);
  const t = shareToken(id, now);
  assert.equal(readShareToken(t, now + 60_000), id);
  assert.equal(readShareToken(t, now + 16 * 60_000), null, "expired after 15 minutes");
  assert.equal(readShareToken(t.slice(0, -2) + "aa", now), null, "tampered");
  assert.equal(readShareToken(t.replace(id, id.replace("d7", "e7")), now), null, "another file");
  assert.ok(OFFICE.test("RECETAS.xlsx") && !OFFICE.test("Mod.303.pdf"));
});
