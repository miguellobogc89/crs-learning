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
// - «real» (17/12/2026): compra y vende PAXG en tu cuenta normal de Kraken (conexión «Kraken (cuenta normal)») y mueve
//   los euros entre esa cuenta y la cartera de futuros (flex) con la clave de futuros (permiso de transferencias). Se
//   pasa a real a mano (columna mode) tras la prueba pequeña (goldTest). Parte siempre de los saldos reales: si algo
//   falla a medias, la siguiente revisión ve lo que hay y sigue desde ahí (no repite compras).
// Antes, SIMULADO: no envía órdenes; apunta qué tendría y cuánto ganaría o perdería. Estudio (CENTINELA 2021-2026,
// todo lo parado en oro): total ×9,5 frente a ×5,6 sin oro, pero peor en 2021 y 2026 y peor caída 33 % frente a 13 %.
// Para pasarlo a real hay que confirmar antes con Kraken cómo convive el oro con la garantía de los cortos.
import "server-only";
import { prisma } from "@/lib/prisma";
import { decrypt } from "@/lib/connectors/crypto";
import { realEnabledFromEnv } from "@/lib/brokers/policy";
import type { BrokerSession } from "@/lib/brokers/adapter";
import { createKrakenFuturesClient } from "@/lib/brokers/adapters/kraken";
import { createKrakenSpotClient } from "@/lib/brokers/adapters/kraken_spot";
import { isShortSwarm, krakenFuturesSession } from "../kraken-copy";

/**
 * 18/12/2026: ya NO compra oro (en real). Con la comisión real de Kraken a mercado (0,8 %) reajustar ~110 veces al año
 * se come lo que gana el oro: lab 2021-26 (scripts/trading/abiertas/aparcar*.py) CENTINELA x5 sola ×14,8, con 70 % en
 * oro ×8,8. El oro que hay se queda; solo se vende cuando los cortos necesitan garantía (o una copia de compras, euros).
 */
const BUY_GOLD = false;
/** Comisión al contado de Kraken a mercado (tarifa básica, «taker»). */
const FEE = 0.004;
const PAIR = "PAXGEUR";
const spot = createKrakenSpotClient();
const futures = createKrakenFuturesClient();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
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

/** spot: lo invertido ahora en copias al contado (agentes de compra, como TRAMOS) en real: sale del oro. */
type Book = { capital: number; committed: number; spot: number };

/** Capital y garantía comprometida de las copias de cortos en real, por negocio. */
async function books(): Promise<Map<string, Book>> {
  const mirrors = await prisma.trading_mirrors.findMany({ where: { active: true, mode: "real" }, include: { legs: true } });
  const out = new Map<string, Book>();
  // Primero los cortos (son los que dan capital al gestor); después lo invertido al contado.
  for (const m of [...mirrors].sort((a, b) => Number(isShortSwarm(b.agent)) - Number(isShortSwarm(a.agent)))) {
    if (!isShortSwarm(m.agent)) {
      const b = out.get(m.workspace_id);
      if (b) b.spot += m.legs.filter((l) => l.mode === "real" && ["abriendo", "abierta", "vendiendo"].includes(l.status)).reduce((a, l) => a + (l.amount ?? 0), 0);
      continue;
    }
    const realized = m.legs.filter((l) => l.mode === "real" && l.status === "cerrada").reduce((a, l) => a + (l.result ?? 0), 0);
    const committed = m.legs.filter((l) => l.mode === "real" && (l.status === "abierta" || l.status === "abriendo")).reduce((a, l) => a + (l.amount ?? 0), 0);
    const b = out.get(m.workspace_id) ?? { capital: 0, committed: 0, spot: 0 };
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
      (await prisma.$queryRaw<{ units: number; net_in: number; fees: number; mode: string }[]>`SELECT units, net_in, fees, mode FROM trading_gold_reserve WHERE workspace_id = ${ws}`)[0] ?? null;
    if (row?.mode === "real") {
      out.push({ workspace: ws, action: await rebalanceReal(ws, b, price).catch((e) => `real: error · ${(e as Error).message}`) });
      continue;
    }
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

/** Tu cuenta normal de Kraken (real); null si no está conectada. */
async function spotSession(workspaceId: string): Promise<BrokerSession | null> {
  const row = await prisma.broker_connections.findFirst({
    where: { provider: "kraken_spot", environment: "real", workspace_id: workspaceId, status: { not: "disconnected" } },
    orderBy: { updated_at: "desc" },
  });
  if (!row?.credentials_enc) return null;
  return { connectionId: row.id, environment: "real", credentials: JSON.parse(decrypt(row.credentials_enc)) as Record<string, string> };
}

async function sessions(ws: string) {
  if (!realEnabledFromEnv()) throw new Error("el dinero real no está habilitado en el servidor");
  const [s, f] = await Promise.all([spotSession(ws), krakenFuturesSession(ws)]);
  if (!s) throw new Error("falta conectar «Kraken (cuenta normal)»");
  if (!f) throw new Error("falta conectar Kraken Futures");
  return { s, f };
}

const floorTo = (x: number, dec: number) => Math.floor(x * 10 ** dec) / 10 ** dec;

/** Espera a que Kraken dé la orden por ejecutada (unos segundos) y devuelve lo ejecutado. */
async function filled(s: BrokerSession, txid: string) {
  for (let i = 0; i < 6; i++) {
    const o = await spot.order(s, txid).catch(() => null);
    if (o && (o.status === "closed" || o.status === "canceled" || o.status === "expired")) return o;
    await sleep(700);
  }
  return null;
}

async function log(ws: string, b: Book, price: number, before: number, after: number, note: string) {
  await prisma.$executeRaw`INSERT INTO trading_gold_reserve_log (workspace_id, capital, committed, price, units_before, units_after, value, note)
    VALUES (${ws}, ${b.capital}, ${b.committed}, ${price}, ${before}, ${after}, ${after * price}, ${note})`;
}

/** Compra o vende oro de verdad para acercarse al objetivo. Devuelve qué hizo. */
async function rebalanceReal(ws: string, b: Book, price0: number): Promise<string> {
  const { s, f } = await sessions(ws);
  const [bal, pair] = await Promise.all([spot.balances(s), spot.pair(PAIR)]);
  const price = pair.price || price0;
  const units = bal.PAXG ?? 0;
  const eurSpot = bal.EUR ?? 0;
  // Lo que tengas invertido al contado en copias de compra (TRAMOS) sale del oro.
  const goldTarget = Math.max(0, Math.min(GOLD_SHARE * b.capital, b.capital - b.committed - CUSHION * b.capital) - b.spot);
  const diff = goldTarget - units * price;
  await prisma.$executeRaw`UPDATE trading_gold_reserve SET units = ${units}, updated_at = now() WHERE workspace_id = ${ws}`;
  if (Math.abs(diff) < Math.max(MIN_EUR, BAND * b.capital)) return "real: sin cambios";

  if (diff > 0) {
    if (!BUY_GOLD) return "real: no compra oro (solo vende si hace falta garantía)";
    const volume = floorTo(diff / price, pair.lotDecimals);
    if (volume < pair.ordermin || volume * price < pair.costmin) return `real: compra de ${diff.toFixed(2)} € por debajo del mínimo de Kraken`;
    // Euros que faltan en la cuenta normal: se traen de futuros (con margen para la comisión).
    const need = Math.ceil((volume * price * (1 + FEE) * 1.01 - eurSpot) * 100) / 100;
    if (need > 0) await futures.transfer(f, "flex", "spot", "eur", need);
    const txid = await spot.marketOrder(s, PAIR, "buy", volume.toFixed(pair.lotDecimals));
    const o = await filled(s, txid);
    if (!o || o.volume <= 0) {
      await log(ws, b, price, units, units, `REAL: compra ${txid} enviada; Kraken aún no la confirma`);
      return `real: compra ${txid} sin confirmar`;
    }
    await prisma.$executeRaw`UPDATE trading_gold_reserve SET units = ${units + o.volume}, net_in = net_in + ${o.cost}, fees = fees + ${o.fee}, updated_at = now() WHERE workspace_id = ${ws}`;
    const note = `REAL: compra ${o.cost.toFixed(2)} € de oro (${o.volume} PAXG, comisión ${o.fee.toFixed(2)} €${need > 0 ? `; traídos ${need.toFixed(2)} € de futuros` : ""})`;
    await log(ws, b, price, units, units + o.volume, note);
    return note;
  }

  const volume = floorTo(Math.min(units, -diff / price), pair.lotDecimals);
  if (volume < pair.ordermin || volume * price < pair.costmin) return `real: venta de ${(-diff).toFixed(2)} € por debajo del mínimo de Kraken`;
  const txid = await spot.marketOrder(s, PAIR, "sell", volume.toFixed(pair.lotDecimals));
  const o = await filled(s, txid);
  if (!o || o.volume <= 0) {
    await log(ws, b, price, units, units, `REAL: venta ${txid} enviada; Kraken aún no la confirma`);
    return `real: venta ${txid} sin confirmar`;
  }
  await prisma.$executeRaw`UPDATE trading_gold_reserve SET units = ${units - o.volume}, net_in = net_in - ${o.cost}, fees = fees + ${o.fee}, updated_at = now() WHERE workspace_id = ${ws}`;
  // Lo cobrado vuelve a futuros como garantía (solo lo de esta venta, no otros euros que tengas en la cuenta normal).
  const back = Math.floor((o.cost - o.fee) * 100) / 100;
  let moved = "";
  if (back > 0) {
    await futures.transfer(f, "spot", "flex", "eur", back).then(
      () => (moved = `; ${back.toFixed(2)} € devueltos a futuros`),
      (e) => (moved = `; no se pudieron devolver a futuros: ${(e as Error).message}`),
    );
  }
  const note = `REAL: vende ${o.cost.toFixed(2)} € de oro (${o.volume} PAXG, comisión ${o.fee.toFixed(2)} €${moved})`;
  await log(ws, b, price, units, units - o.volume, note);
  return note;
}

/**
 * Una copia de compras al contado (TRAMOS) necesita euros en tu cuenta normal de Kraken: el gestor vende el oro que
 * haga falta y deja los euros ahí (no los manda a futuros). Devuelve los euros conseguidos (0 si no hay oro o no está
 * en real). Lo llama la copia justo antes de comprar.
 */
export async function goldForCopy(ws: string, euros: number): Promise<number> {
  const row = (await prisma.$queryRaw<{ mode: string }[]>`SELECT mode FROM trading_gold_reserve WHERE workspace_id = ${ws}`)[0];
  if (row?.mode !== "real" || !(euros > 0)) return 0;
  const s = await spotSession(ws);
  if (!s) return 0;
  const [bal, pair] = await Promise.all([spot.balances(s), spot.pair(PAIR)]);
  const units = bal.PAXG ?? 0;
  const volume = floorTo(Math.min(units, (euros * (1 + FEE) * 1.01) / pair.price), pair.lotDecimals);
  if (volume < pair.ordermin || volume * pair.price < pair.costmin) return 0;
  const txid = await spot.marketOrder(s, PAIR, "sell", volume.toFixed(pair.lotDecimals));
  const o = await filled(s, txid);
  const b = (await books()).get(ws) ?? { capital: 0, committed: 0, spot: 0 };
  if (!o || o.volume <= 0) {
    await log(ws, b, pair.price, units, units, `REAL: venta ${txid} para la copia de compras enviada; Kraken aún no la confirma`);
    return 0;
  }
  await prisma.$executeRaw`UPDATE trading_gold_reserve SET units = ${units - o.volume}, net_in = net_in - ${o.cost}, fees = fees + ${o.fee}, updated_at = now() WHERE workspace_id = ${ws}`;
  await log(ws, b, pair.price, units, units - o.volume, `REAL: vende ${o.cost.toFixed(2)} € de oro para la copia de compras (${o.volume} PAXG, comisión ${o.fee.toFixed(2)} €); los euros se quedan en la cuenta normal`);
  return o.cost - o.fee;
}

/**
 * Prueba pequeña antes de pasar a real (17/12/2026): trae euros de futuros, compra el mínimo de oro que deja Kraken,
 * lo vende y devuelve los euros a futuros. Apunta cada paso en el registro del gestor. No toca el modo.
 */
export async function goldTest(ws: string): Promise<string[]> {
  const steps: string[] = [];
  const note = async (t: string) => {
    steps.push(t);
    await prisma.$executeRaw`INSERT INTO trading_gold_reserve_log (workspace_id, capital, committed, price, units_before, units_after, value, note)
      VALUES (${ws}, 0, 0, 0, 0, 0, 0, ${"PRUEBA: " + t})`;
  };
  try {
    const { s, f } = await sessions(ws);
    const before = await spot.balances(s);
    await note(`cuenta normal: ${(before.EUR ?? 0).toFixed(2)} € y ${before.PAXG ?? 0} PAXG`);
    const pair = await spot.pair(PAIR);
    const volume = Math.max(pair.ordermin, Math.ceil((Math.max(pair.costmin, 5) / pair.price) * 10 ** pair.lotDecimals) / 10 ** pair.lotDecimals);
    const eur = Math.ceil(volume * pair.price * (1 + FEE) * 1.02 * 100) / 100;
    await futures.transfer(f, "flex", "spot", "eur", eur);
    await note(`traídos ${eur.toFixed(2)} € de futuros a la cuenta normal`);
    const buy = await filled(s, await spot.marketOrder(s, PAIR, "buy", volume.toFixed(pair.lotDecimals)));
    if (!buy?.volume) throw new Error("la compra no se confirmó");
    await note(`comprados ${buy.volume} PAXG por ${buy.cost.toFixed(2)} € (comisión ${buy.fee.toFixed(2)} €)`);
    const sell = await filled(s, await spot.marketOrder(s, PAIR, "sell", buy.volume.toFixed(pair.lotDecimals)));
    if (!sell?.volume) throw new Error("la venta no se confirmó");
    await note(`vendidos ${sell.volume} PAXG por ${sell.cost.toFixed(2)} € (comisión ${sell.fee.toFixed(2)} €)`);
    const after = await spot.balances(s);
    const back = Math.floor(Math.min(after.EUR ?? 0, (after.EUR ?? 0) - (before.EUR ?? 0)) * 100) / 100;
    if (back > 0) await futures.transfer(f, "spot", "flex", "eur", back);
    await note(`devueltos ${back.toFixed(2)} € a futuros. Coste total de la prueba: ${(eur - back).toFixed(2)} €`);
  } catch (e) {
    await note(`ERROR: ${(e as Error).message}`);
  }
  return steps;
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
    /** Lo pagado por el oro que hay (neto de ventas) y las comisiones. */
    netIn: row.net_in,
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
