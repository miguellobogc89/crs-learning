// lib/trading/gestor/reserva.ts
// GESTOR DE CARTERA · RESERVA EN ORO «O v1» (16/12/2026, el primer gestor de agentes, aún sin ajustes manuales).
// Idea de Miguel: mientras los agentes no usan el dinero de tu copia, ese dinero está en oro. Las copias de agentes de
// cortos (CENTINELA…) solo tienen algo abierto ~6 % del tiempo; el resto, parado.
// - Capital: lo asignado a tus copias de cortos en dinero real + lo que llevan ganado o perdido.
// - «O v2» (16/12/2026): 70 % del capital en oro AL CONTADO (PAXG/EUR, sin coste por mantenerlo) y 30 % en euros en
//   Kraken Futures como garantía de los cortos (con la copia a x5, cada corto usa ~5 %: da para 6 a la vez). Si los
//   cortos abiertos necesitan más, se vende oro para que los euros cubran lo comprometido + un 5 %.
//   Descartado: oro con futuros (cuesta un 8-16 % al año de financiación) y vender todo el oro cuando el semáforo
//   activa a CENTINELA (entra y sale 50-86 veces al año: las comisiones se comen la ganancia). Laboratorio 2021-2026
//   con la copia a x5: 70/30 fijo ×25,9 (peor caída 27 %) frente a CENTINELA solo ×14,8 (22 %); mejor 5 de 6 años.
// - Se reajusta solo si el desfase pasa del 10 % del capital (y de 5 €), para no comprar y vender a cada rato. Coste
//   supuesto: 0,25 % de lo que se compra o vende (comisión de Kraken al contado).
// - Precio: oro tokenizado PAXG en euros (Kraken, público).
// Por ahora SIMULADO: no envía órdenes; apunta qué tendría y cuánto ganaría o perdería. Estudio (CENTINELA 2021-2026,
// todo lo parado en oro): total ×9,5 frente a ×5,6 sin oro, pero peor en 2021 y 2026 y peor caída 33 % frente a 13 %.
// Para pasarlo a real hay que confirmar antes con Kraken cómo convive el oro con la garantía de los cortos.
import "server-only";
import { prisma } from "@/lib/prisma";
import { isShortSwarm } from "../kraken-copy";

const FEE = 0.0025;
const BAND = 0.1;
const MIN_EUR = 5;
export const RESERVE_RULE = "O v2";
/** Parte del capital en oro; el resto, en euros como garantía. */
const GOLD_SHARE = 0.7;
/** Colchón de euros sobre lo comprometido por los cortos abiertos. */
const CUSHION = 0.05;

async function goldEur(): Promise<number | null> {
  const res = await fetch("https://api.kraken.com/0/public/Ticker?pair=PAXGEUR", { cache: "no-store", signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!res?.ok) return null;
  const j = (await res.json().catch(() => null)) as { result?: Record<string, { c: [string, string] }> } | null;
  const v = j?.result ? Number(Object.values(j.result)[0]?.c?.[0]) : NaN;
  return Number.isFinite(v) && v > 0 ? v : null;
}

type Book = { capital: number; committed: number };

/** Capital y garantía comprometida de las copias de cortos en real, por negocio. */
async function books(): Promise<Map<string, Book>> {
  const mirrors = await prisma.trading_mirrors.findMany({ where: { active: true, mode: "real" }, include: { legs: true } });
  const out = new Map<string, Book>();
  for (const m of mirrors) {
    if (!isShortSwarm(m.agent)) continue;
    const realized = m.legs.filter((l) => l.mode === "real" && l.status === "cerrada").reduce((a, l) => a + (l.result ?? 0), 0);
    const committed = m.legs.filter((l) => l.mode === "real" && (l.status === "abierta" || l.status === "abriendo")).reduce((a, l) => a + (l.amount ?? 0), 0);
    const b = out.get(m.workspace_id) ?? { capital: 0, committed: 0 };
    b.capital += Math.max(0, m.budget + realized);
    b.committed += committed;
    out.set(m.workspace_id, b);
  }
  return out;
}

export async function runGoldReserve(): Promise<{ workspace: string; action: string }[]> {
  const price = await goldEur();
  if (!price) return [{ workspace: "-", action: "sin precio del oro" }];
  const out: { workspace: string; action: string }[] = [];
  for (const [ws, b] of await books()) {
    const row =
      (await prisma.$queryRaw<{ units: number; net_in: number; fees: number }[]>`SELECT units, net_in, fees FROM trading_gold_reserve WHERE workspace_id = ${ws}`)[0] ?? null;
    const units = row?.units ?? 0;
    // 70 % en oro, salvo que los cortos abiertos necesiten más euros (lo comprometido + un 5 % del capital).
    const goldEur = Math.max(0, Math.min(GOLD_SHARE * b.capital, b.capital - b.committed - CUSHION * b.capital));
    const target = goldEur / price;
    const diff = (target - units) * price;
    if (Math.abs(diff) < Math.max(MIN_EUR, BAND * b.capital) && row) continue;
    const fee = Math.abs(diff) * FEE;
    await prisma.$executeRaw`INSERT INTO trading_gold_reserve (workspace_id, units, net_in, fees) VALUES (${ws}, ${target}, ${diff}, ${fee})
      ON CONFLICT (workspace_id) DO UPDATE SET units = ${target}, net_in = trading_gold_reserve.net_in + ${diff}, fees = trading_gold_reserve.fees + ${fee}, updated_at = now()`;
    const note = diff > 0 ? `compra ${diff.toFixed(2)} € de oro` : `vende ${(-diff).toFixed(2)} € de oro`;
    await prisma.$executeRaw`INSERT INTO trading_gold_reserve_log (workspace_id, capital, committed, price, units_before, units_after, value, note)
      VALUES (${ws}, ${b.capital}, ${b.committed}, ${price}, ${units}, ${target}, ${target * price}, ${note})`;
    out.push({ workspace: ws, action: note });
  }
  return out;
}

/** Estado de la reserva de un negocio para Mi cartera. */
export async function goldReserveView(workspaceId: string) {
  const row = (
    await prisma.$queryRaw<{ units: number; net_in: number; fees: number; started_at: Date; mode: string }[]>`
      SELECT units, net_in, fees, started_at, mode FROM trading_gold_reserve WHERE workspace_id = ${workspaceId}`
  )[0];
  if (!row) return null;
  const price = await goldEur();
  const b = (await books()).get(workspaceId) ?? { capital: 0, committed: 0 };
  const value = price ? row.units * price : null;
  const moves = await prisma.$queryRaw<{ at: Date; note: string | null; value: number }[]>`
    SELECT at, note, value FROM trading_gold_reserve_log WHERE workspace_id = ${workspaceId} ORDER BY at DESC LIMIT 10`;
  return {
    rule: RESERVE_RULE,
    mode: row.mode,
    startedAt: row.started_at.toISOString(),
    units: row.units,
    price,
    value,
    /** Ganado o perdido con el oro (precio) menos las comisiones supuestas. */
    result: value === null ? null : value - row.net_in - row.fees,
    fees: row.fees,
    capital: b.capital,
    committed: b.committed,
    moves: moves.map((m) => ({ at: m.at.toISOString(), note: m.note, value: m.value })),
  };
}
