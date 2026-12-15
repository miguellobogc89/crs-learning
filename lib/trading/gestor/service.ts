// lib/trading/gestor/service.ts
// GESTOR de posiciones abiertas: en cada revisión de los agentes mira los cortos abiertos de los que siguen al
// SEMÁFORO y apunta qué haría con cada uno (regla en ./logic.ts). Solo opina: lee las posiciones y escribe únicamente en
// trading_position_advice. Al cerrarse una posición, apunta cuánto habría cambiado el resultado con cada decisión.
import "server-only";
import { prisma } from "@/lib/prisma";
import { AGENTS_WORKSPACE } from "../agents/roster";
import { KAMIKAZES } from "../kamikaze/roster";
import { hourly } from "../kamikaze/market";
import type { Ticker } from "../kamikaze/logic";
import { semaforoToday } from "../semaforo";
import { advise, evaluate, gainR, GESTOR_RULE, type Advice } from "./logic";

const HOUR = 3_600_000;

/** Los agentes a los que mira: cortos de ENJAMBRE que siguen al semáforo (hoy, CENTINELA). */
export const watchedAgents = () => KAMIKAZES.filter((k) => k.engine === "enjambre-corto" && k.marketGate === "semaforo");

export type AdviceRow = {
  id: string;
  position_id: string;
  agent: string;
  symbol: string;
  decided_at: Date;
  rule: string;
  advice: Advice;
  reason: string | null;
  price: number;
  inputs: { gainPct: number; gainR: number; gainEur: number; stop: number; semaforo: string; hoursOpen: number };
  exit_price: number | null;
  diff_eur: number | null;
  correct: boolean | null;
  evaluated_at: Date | null;
};

const num = (v: number, d = 1) => v.toFixed(d).replace(".", ",");

/** Apunta una decisión que ya ha ejecutado el agente (el GESTOR manda en él): misma tabla, una vez por posición. */
export async function recordAdvice(r: { positionId: string; agent: string; symbol: string; advice: Advice; reason: string; price: number; inputs: AdviceRow["inputs"] }) {
  await prisma.$executeRaw`INSERT INTO trading_position_advice (position_id, agent, symbol, rule, advice, reason, price, inputs)
    VALUES (${r.positionId}::uuid, ${r.agent}, ${r.symbol}, ${GESTOR_RULE}, ${r.advice}, ${r.reason}, ${r.price}, ${JSON.stringify(r.inputs)}::jsonb)
    ON CONFLICT (position_id, advice) DO NOTHING`;
}

export async function gestorTick(market: Ticker[]): Promise<number> {
  await evaluateClosed();
  const agents = watchedAgents().map((k) => k.key);
  if (!agents.length) return 0;
  const open = await prisma.trading_positions.findMany({
    where: { workspace_id: AGENTS_WORKSPACE, status: "abierta", direction: "short", entry_price: { not: null }, account: { agent: { in: agents } } },
    select: { id: true, symbol: true, entry_price: true, quantity: true, stop: true, initial_stop: true, created_at: true, signal_key: true, account: { select: { agent: true } } },
  });
  if (!open.length) return 0;
  const sig = await semaforoToday(market);
  if (!sig) return 0;
  const ids = open.map((p) => p.id);
  const taken = await prisma.$queryRaw<{ position_id: string; advice: Advice }[]>`SELECT position_id::text AS position_id, advice FROM trading_position_advice WHERE position_id = ANY(${ids}::uuid[])`;
  let n = 0;
  for (const p of open) {
    const base = p.symbol.replace(/-EUR$/, "");
    const t = market.find((x) => x.base === base);
    const entry = p.entry_price;
    if (!t || !entry) continue;
    // Los cortos añadidos son parte del primero: no se vuelven a aumentar.
    if (p.signal_key?.endsWith(":anadido")) continue;
    const mine = taken.filter((x) => x.position_id === p.id).map((x) => x.advice);
    if (mine.includes("cerrar")) continue;
    // Para aumentar cuenta el cierre de la última hora completa (como en el estudio), no un pico entre medias.
    let hourClose: number | null = null;
    if (sig.allow_shorts && !mine.includes("aumentar")) {
      const now = Date.now();
      const done = (await hourly(t.pair).catch(() => [])).filter((b) => b.t + HOUR <= now && b.t >= p.created_at.getTime());
      hourClose = done.length ? done[done.length - 1].c : null;
    }
    const advice = advise({ entry, initialStop: p.initial_stop, hourClose, allowShorts: sig.allow_shorts, taken: mine });
    if (!advice) continue;
    const r = gainR(entry, p.initial_stop, t.price);
    const gainPct = (1 - t.price / entry) * 100;
    const reason =
      advice === "cerrar"
        ? `El semáforo está en «${sig.state}» y ya no deja abrir cortos: con él apagado, seguir dentro deja de tener ventaja.`
        : advice === "aumentar"
          ? `Gana ${num(r)} veces lo que arriesgaba y el semáforo sigue en «flojo»: otro corto igual.`
          : "El semáforo sigue en «flojo» y aún no gana lo bastante para aumentar.";
    const inputs = { gainPct, gainR: r, gainEur: p.quantity * (entry - t.price), stop: p.stop, semaforo: sig.state, hoursOpen: (Date.now() - p.created_at.getTime()) / HOUR };
    n += await prisma.$executeRaw`INSERT INTO trading_position_advice (position_id, agent, symbol, rule, advice, reason, price, inputs)
      VALUES (${p.id}::uuid, ${p.account.agent}, ${p.symbol}, ${GESTOR_RULE}, ${advice}, ${reason}, ${t.price}, ${JSON.stringify(inputs)}::jsonb)
      ON CONFLICT (position_id, advice) DO NOTHING`;
  }
  return n;
}

/** Posiciones ya cerradas: qué habría cambiado cada decisión. */
async function evaluateClosed() {
  const pending = await prisma.$queryRaw<{ id: string; position_id: string; advice: Advice; price: number; entry: number; quantity: number; exit: number }[]>`
    SELECT a.id::text AS id, a.position_id::text AS position_id, a.advice, a.price, p.entry_price AS entry, p.quantity, p.exit_price AS exit
    FROM trading_position_advice a JOIN trading_positions p ON p.id = a.position_id
    WHERE a.evaluated_at IS NULL AND p.status = 'cerrada' AND p.entry_price IS NOT NULL AND p.exit_price IS NOT NULL`;
  for (const id of new Set(pending.map((x) => x.position_id))) {
    const rows = pending.filter((x) => x.position_id === id);
    for (const r of evaluate(rows, rows[0])) {
      const row = rows.find((x) => x.advice === r.advice)!;
      await prisma.$executeRaw`UPDATE trading_position_advice SET exit_price = ${row.exit}, diff_eur = ${r.diffEur}, correct = ${r.correct}, evaluated_at = now() WHERE id = ${row.id}::uuid`;
    }
  }
}

/** Para la pantalla de administración: las decisiones (recientes primero) y los cortos abiertos con su precio. */
export async function gestorView(limit = 200) {
  const agents = watchedAgents().map((k) => k.key);
  const [rows, open] = await Promise.all([
    prisma.$queryRaw<AdviceRow[]>`SELECT id::text AS id, position_id::text AS position_id, agent, symbol, decided_at, rule, advice, reason, price, inputs, exit_price, diff_eur, correct, evaluated_at
      FROM trading_position_advice ORDER BY decided_at DESC LIMIT ${limit}`,
    prisma.trading_positions.findMany({
      where: { workspace_id: AGENTS_WORKSPACE, status: "abierta", direction: "short", account: { agent: { in: agents } } },
      select: { id: true, symbol: true, entry_price: true, quantity: true, stop: true, instrument: { select: { live_price: true } }, account: { select: { name: true } } },
      orderBy: { created_at: "asc" },
    }),
  ]);
  return { rows, open };
}
