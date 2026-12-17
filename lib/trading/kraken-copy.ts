// lib/trading/kraken-copy.ts
// Copias de los agentes de cortos (ENJAMBRE, ENJAMBRE x2, ENJAMBRE x3, REBOTE) en Kraken Futures. Funcionan como las demás
// copias: se activan con «Copiar» en el agente (importe y modo ensayo o dinero real) y cada operación queda en
// trading_mirror_legs, que es lo que enseña la app. En cada revisión de los agentes:
//  - cada corto nuevo del agente (abierto hace menos de 30 min) se abre en Kraken: venta a mercado del perpetuo
//    PF_<moneda>USD con un 10 % del importe de la copia como garantía y el apalancamiento del agente;
//  - cada corto que el agente cierra se cierra en Kraken: compra a mercado, solo para reducir.
// En ensayo se calcula todo y se apunta, sin enviar nada. El dinero real exige la conexión de Kraken en entorno
// real y BROKERS_REAL_ENABLED=true (el mismo interruptor que las demás copias).
import "server-only";
import { prisma } from "@/lib/prisma";
import { volumeFactor } from "./detectores/volatilidad";
import { decrypt } from "@/lib/connectors/crypto";
import { realEnabledFromEnv } from "@/lib/brokers/policy";
import { createKrakenFuturesClient } from "@/lib/brokers/adapters/kraken";
import { createKrakenApi } from "@/lib/brokers/adapters/kraken/api";
import type { BrokerSession } from "@/lib/brokers/adapter";
import { accountState } from "./accounts";
import { AGENTS_WORKSPACE } from "./agents/roster";
import { kamikazeByKey } from "./kamikaze/roster";
import { eurUsd } from "./market-data";
import type { trading_mirror_legs } from "@prisma/client";

const FRESH_MS = 30 * 60_000;
/** Kraken Futures: 0,05 % por orden a mercado. */
export const KRAKEN_FEE_PCT = 0.05;
const FEE = KRAKEN_FEE_PCT / 100;

/** ¿Es un agente de cortos (se copia en Kraken)? */
export const isShortSwarm = (agent: string) => {
  const e = kamikazeByKey(agent)?.engine;
  return e === "enjambre-corto" || e === "avalancha" || e === "rebote";
};

/** El Kraken (real) del dueño de la copia: el de su espacio. Nunca el de otro usuario. */
async function krakenRow(workspaceId: string) {
  return prisma.broker_connections.findFirst({
    where: { provider: "kraken", environment: "real", workspace_id: workspaceId, status: { not: "disconnected" } },
    orderBy: { updated_at: "desc" },
  });
}

/** Qué falta para copiar con dinero real en Kraken (null = listo). */
export async function krakenProblem(workspaceId: string): Promise<string | null> {
  const row = await krakenRow(workspaceId).catch(() => null);
  if (!row?.credentials_enc) return "Conecta Kraken (entorno real) en Trading → Integraciones";
  if (!realEnabledFromEnv()) return "El dinero real no está habilitado en el servidor (BROKERS_REAL_ENABLED=true)";
  return null;
}

/** Sesión de tu Kraken Futures (real); null si no está conectado. */
export async function krakenFuturesSession(workspaceId: string) {
  return session(workspaceId);
}

async function session(workspaceId: string): Promise<BrokerSession | null> {
  const row = await krakenRow(workspaceId);
  if (!row?.credentials_enc) return null;
  return { connectionId: row.id, environment: "real", credentials: JSON.parse(decrypt(row.credentials_enc)) as Record<string, string> };
}

const perp = (base: string) => `PF_${base === "BTC" ? "XBT" : base}USD`;


const kraken = createKrakenFuturesClient();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Dólares por euro: el de tu cuenta de Kraken (si tiene euros) o el del mercado. */
async function usdPerEur(accRate?: number | null): Promise<number | null> {
  if (accRate && accRate > 0) return accRate;
  const c = await eurUsd(1).catch(() => []);
  const last = c[c.length - 1]?.c;
  return last && last > 0 ? last : null;
}

/** Tu cartera Multi-Collateral (Flex) de Kraken en euros: total (con lo abierto) y margen libre. null si no se puede leer. */
export async function krakenFundsEur(workspaceId: string): Promise<{ total: number; free: number } | null> {
  const s = await session(workspaceId).catch(() => null);
  if (!s) return null;
  const acc = await kraken.getAccount(s);
  if (acc.currency === "EUR") return { total: acc.balance, free: acc.availableMargin };
  const rate = await usdPerEur(acc.eurUsdRate);
  return rate ? { total: acc.balance / rate, free: acc.availableMargin / rate } : null;
}

/** Precio medio real de una orden ejecutada en Kraken, en euros (null si Kraken aún no da la ejecución). */
async function filledPriceEur(s: BrokerSession, orderId: string | null, windowMs = 15 * 60_000): Promise<number | null> {
  if (!orderId) return null;
  for (let i = 0; i < 3; i++) {
    const fills = (await kraken.getFills(s, new Date(Date.now() - windowMs).toISOString()).catch(() => [])).filter((f) => f.orderId === orderId);
    const q = fills.reduce((a, f) => a + f.size, 0);
    if (q > 0) {
      const usd = fills.reduce((a, f) => a + f.price * f.size, 0) / q;
      const rate = await usdPerEur((await kraken.getAccount(s).catch(() => null))?.eurUsdRate);
      return rate ? usd / rate : null;
    }
    await sleep(800);
  }
  return null;
}

const shortResult = (q: number, entry: number, exit: number) => Math.round((q * (entry - exit) - q * (entry + exit) * FEE) * 100) / 100;

/**
 * Cierra en Kraken un corto copiado: compra a mercado solo para reducir (nunca puede abrir un largo). Solo se marca
 * cerrado cuando Kraken lo confirma; si falla, vuelve a «abierta» y se reintenta en la siguiente revisión. Si en
 * Kraken ya no hay corto de esa moneda (lo cerraste tú allí), se apunta como cerrado fuera de la app.
 * Devuelve el error (texto) o null si quedó cerrado.
 */
export async function closeKrakenLeg(l: trading_mirror_legs, reason: string, fallbackExit?: number | null): Promise<string | null> {
  const claimed = await prisma.trading_mirror_legs.updateMany({ where: { id: l.id, status: "abierta" }, data: { status: "vendiendo", updated_at: new Date() } });
  if (claimed.count !== 1) return null;
  // Siempre en el Kraken del dueño de esta copia.
  const ws = (await prisma.trading_mirrors.findUnique({ where: { id: l.mirror_id }, select: { workspace_id: true } }))?.workspace_id ?? "";
  const entry = l.entry_price ?? 0;
  const q = l.quantity ?? 0;
  const done = (data: Partial<trading_mirror_legs>) =>
    prisma.trading_mirror_legs.update({ where: { id: l.id }, data: { status: "cerrada", closed_at: new Date(), updated_at: new Date(), ...data } });
  try {
    if (l.mode !== "real") {
      const exit = fallbackExit ?? (await markEur(ws, l.pair!)) ?? entry;
      await done({ exit_price: exit, result: shortResult(q, entry, exit), note: `Ensayo: se habría cerrado en Kraken (${reason})` });
      return null;
    }
    const problem = await krakenProblem(ws);
    const s = problem ? null : await session(ws);
    if (!s) throw new Error(problem ?? "Kraken no disponible");
    const pos = (await kraken.getOpenPositions(s)).find((p) => p.symbol === l.pair && p.side === "short");
    if (!pos || !(pos.size > 0)) {
      // Lo más normal: saltó su stop en Kraken. Se apunta con el precio real al que se ejecutó.
      const atStop = await filledPriceEur(s, l.stop_order_id, 7 * 86_400_000);
      if (atStop) {
        await done({ exit_price: atStop, buy_order_id: l.stop_order_id, result: shortResult(q, entry, atStop), note: "Cerrado en Kraken por su stop" });
        return null;
      }
      await done({ note: `Ya no estaba abierto en Kraken (cerrado fuera de la app): ${reason}` });
      return null;
    }
    // Primero se quita su stop (si no, quedaría una orden suelta) y luego se cierra a mercado.
    if (l.stop_order_id) await kraken.cancelOrder(s, l.stop_order_id).catch(() => undefined);
    const size = Math.min(q, pos.size);
    const id = await kraken.placeOrder(s, { symbol: l.pair!, side: "buy", type: "mkt", size, reduceOnly: true });
    const exit = (await filledPriceEur(s, id)) ?? fallbackExit ?? (await markEur(ws, l.pair!)) ?? entry;
    await done({ exit_price: exit, buy_order_id: id, result: shortResult(size, entry, exit), note: `Cerrado en Kraken: ${reason}` });
    return null;
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 200) : "error";
    await prisma.trading_mirror_legs.update({
      where: { id: l.id },
      data: { status: "abierta", note: `No se pudo cerrar en Kraken (se reintenta): ${msg}`, sell_attempts: { increment: 1 }, updated_at: new Date() },
    });
    return `${l.symbol}: ${msg}`;
  }
}

/** Precio de ahora del perpetuo, en euros. */
async function markEur(workspaceId: string, pair: string): Promise<number | null> {
  const s = await session(workspaceId).catch(() => null);
  if (!s) return null;
  const t = await kraken.getTicker(s, pair).catch(() => null);
  const usd = t?.markPrice ?? t?.last ?? null;
  const rate = await usdPerEur((await kraken.getAccount(s).catch(() => null))?.eurUsdRate);
  return usd && rate ? usd / rate : null;
}

/** De cada perpetuo: decimales de cantidad (contractValueTradePrecision) y paso de precio (tickSize). */
type Instrument = { qty: number; tick: number | null };
async function instruments(s: BrokerSession) {
  const raw = await createKrakenApi()(s, "instruments", { public: true });
  const out = new Map<string, Instrument>();
  for (const i of (raw.instruments as { symbol?: string; contractValueTradePrecision?: number; tickSize?: number }[] | undefined) ?? []) {
    if (i.symbol) out.set(i.symbol.toUpperCase(), { qty: Number(i.contractValueTradePrecision ?? 0), tick: Number(i.tickSize) > 0 ? Number(i.tickSize) : null });
  }
  return out;
}

const toTick = (price: number, tick: number | null) => {
  if (!tick) return Number(price.toPrecision(6));
  const decimals = Math.max(0, Math.ceil(-Math.log10(tick)));
  return Number((Math.round(price / tick) * tick).toFixed(decimals));
};

/** Marca en la nota de la copia: su stop en Kraken ya salta con el precio de marca (10/12/2026). */
const MARK_NOTE = "stop con precio de marca";

/**
 * El stop del corto vive en Kraken: una orden stop de compra, solo para reducir, que se ejecuta a mercado. Salta con
 * el precio de marca (desde el 10/12/2026; antes, con el último precio negociado): así un pico suelto en el libro del
 * perpetuo no lo dispara. Si el precio pega un tirón entre revisiones, Kraken cierra en el stop y no cinco minutos
 * después. Cuando el agente mueve su stop (lo va persiguiendo), o el stop aún salta con el último precio, se pone el
 * nuevo y después se quita el viejo: el corto nunca se queda sin stop. Si Kraken no admite los dos a la vez, se
 * hace como antes (quitar y poner).
 */
async function syncStop(s: BrokerSession, l: trading_mirror_legs, stopEur: number | null | undefined, inst: Instrument | undefined, rate: number | null): Promise<string | null> {
  if (!stopEur || !(stopEur > 0) || !rate || !l.pair || !(l.quantity && l.quantity > 0)) return null;
  const stopUsd = toTick(stopEur * rate, inst?.tick ?? null);
  const step = inst?.tick ?? stopUsd * 1e-5;
  const marked = (l.note ?? "").includes(MARK_NOTE);
  if (l.stop_order_id && l.stop_price && Math.abs(l.stop_price - stopUsd) < step / 2 && marked) return null;
  const place = () => kraken.placeOrder(s, { symbol: l.pair!, side: "buy", type: "stp", size: l.quantity!, stopPrice: stopUsd, reduceOnly: true, triggerSignal: "mark" });
  const baseNote = (l.note ?? "").startsWith("Sin stop en Kraken") ? `Corto${(l.leverage ?? 1) > 1 ? ` x${l.leverage}` : ""} en Kraken` : (l.note ?? "").replace(` · ${MARK_NOTE}`, "");
  const saved = (id: string) =>
    prisma.trading_mirror_legs.update({ where: { id: l.id }, data: { stop_order_id: id, stop_price: stopUsd, note: `${baseNote} · ${MARK_NOTE}`, updated_at: new Date() } });
  const old = l.stop_order_id;
  // 1) Primero el nuevo y luego se quita el viejo: sin ningún momento sin stop.
  let fresh: string | null = null;
  try {
    fresh = await place();
  } catch {
    fresh = null;
  }
  if (fresh) {
    if (old) {
      try {
        await kraken.cancelOrder(s, old);
      } catch {
        // El viejo no se pudo quitar: seguramente ya saltó. Se quita el nuevo y se deja el viejo apuntado (su precio
        // de ejecución es el que registra el cierre en la siguiente revisión).
        await kraken.cancelOrder(s, fresh).catch(() => undefined);
        return `${l.symbol}: no se pudo mover el stop (¿ya saltó?)`;
      }
    }
    await saved(fresh);
    return null;
  }
  // 2) Kraken no admitió el nuevo con el viejo puesto: como antes, quitar el viejo y poner el nuevo.
  if (old) {
    try {
      await kraken.cancelOrder(s, old);
    } catch {
      return `${l.symbol}: no se pudo mover el stop (¿ya saltó?)`;
    }
    await prisma.trading_mirror_legs.update({ where: { id: l.id }, data: { stop_order_id: null, updated_at: new Date() } });
  }
  try {
    await saved(await place());
    return null;
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 160) : "error";
    await prisma.trading_mirror_legs.update({ where: { id: l.id }, data: { note: `Sin stop en Kraken (se reintenta): ${msg}`, updated_at: new Date() } });
    return `${l.symbol}: no se pudo poner el stop en Kraken (${msg})`;
  }
}

/** Una sola revisión a la vez (dev y producción, o dos avisos del cron que se solapan). */
async function takeLock(): Promise<boolean> {
  await prisma.$executeRaw`CREATE TABLE IF NOT EXISTS trading_locks (name text PRIMARY KEY, until timestamptz NOT NULL)`;
  const rows = await prisma.$queryRaw<{ name: string }[]>`
    INSERT INTO trading_locks (name, until) VALUES ('kraken-copy', now() + interval '4 minutes')
    ON CONFLICT (name) DO UPDATE SET until = EXCLUDED.until WHERE trading_locks.until < now()
    RETURNING name`;
  return rows.length === 1;
}
const releaseLock = () => prisma.$executeRaw`UPDATE trading_locks SET until = now() WHERE name = 'kraken-copy'`.catch(() => undefined);

export async function krakenCopyTurn(): Promise<{ agent: string; text: string }[]> {
  if (!(await takeLock().catch(() => false))) return [];
  try {
    return await copyTurn();
  } finally {
    await releaseLock();
  }
}

async function copyTurn(): Promise<{ agent: string; text: string }[]> {
  const actions: { agent: string; text: string }[] = [];
  // Cortos que siguen abiertos en copias que ya no están activas (despediste al agente y el cierre falló):
  // se siguen intentando cerrar, nunca se quedan sueltos. Y lo que se quedó a medio cerrar, vuelve a intentarse.
  await prisma.trading_mirror_legs.updateMany({
    where: { status: "vendiendo", pair: { startsWith: "PF_" }, updated_at: { lt: new Date(Date.now() - 10 * 60_000) } },
    data: { status: "abierta", updated_at: new Date() },
  });
  // Una apertura que se quedó a medias (la revisión se cortó tras apuntarla): se marca para revisarla en Kraken.
  await prisma.trading_mirror_legs.updateMany({
    where: { status: "abriendo", pair: { startsWith: "PF_" }, created_at: { lt: new Date(Date.now() - 10 * 60_000) } },
    data: { status: "error", note: "La apertura se quedó a medias: revisa en Kraken si hay un corto suelto", updated_at: new Date() },
  });
  const orphans = await prisma.trading_mirror_legs.findMany({ where: { status: "abierta", pair: { startsWith: "PF_" }, mirror: { active: false } } });
  for (const l of orphans) {
    const err = await closeKrakenLeg(l, "ya no copias a este agente");
    actions.push({ agent: "kraken", text: err ? `Kraken: no pudo cerrar ${err}` : `Kraken: cierra ${l.symbol} (copia desactivada)` });
  }
  const mirrors = (await prisma.trading_mirrors.findMany({ where: { active: true } })).filter((m) => isShortSwarm(m.agent));
  if (!mirrors.length) return actions;
  // Cada copia opera en el Kraken de su dueño: lo de cada espacio se lee una vez por revisión.
  type Ctx = { s: BrokerSession | null; inst: Map<string, Instrument>; rate: number | null; shortPairs: Set<string> | null; freeMargin: number | null };
  const ctxs = new Map<string, Ctx>();
  const ctxFor = async (ws: string, needsReal: boolean): Promise<Ctx> => {
    const hit = ctxs.get(ws);
    if (hit) return hit;
    const s = needsReal && !(await krakenProblem(ws)) ? await session(ws).catch(() => null) : null;
    const ctx: Ctx = {
      s,
      inst: s ? await instruments(s).catch(() => new Map<string, Instrument>()) : new Map<string, Instrument>(),
      rate: s ? await usdPerEur((await kraken.getAccount(s).catch(() => null))?.eurUsdRate) : null,
      // Cortos abiertos de verdad en su Kraken (null si no se pudo leer: entonces no se da nada por cerrado).
      shortPairs: s ? await kraken.getOpenPositions(s).then((ps) => new Set(ps.filter((p) => p.side === "short" && p.size > 0).map((p) => p.symbol)), () => null) : null,
      // Margen libre de verdad en su Kraken: ningún corto se abre con más garantía de la que hay.
      freeMargin: s ? ((await krakenFundsEur(ws).catch(() => null))?.free ?? null) : null,
    };
    ctxs.set(ws, ctx);
    return ctx;
  };

  for (const m of mirrors) {
    const say = (text: string) => actions.push({ agent: m.agent, text });
    const ctx = await ctxFor(m.workspace_id, mirrors.some((x) => x.workspace_id === m.workspace_id && x.mode === "real"));
    const { s, inst, rate, shortPairs } = ctx;
    const def = kamikazeByKey(m.agent);
    // Apalancamiento: el que elegiste para tu copia o, si no, el del agente.
    const lev = m.leverage ?? def?.leverage ?? 1;
    const real = m.mode === "real";
    const state = await accountState(AGENTS_WORKSPACE, m.agent);
    const legs = await prisma.trading_mirror_legs.findMany({ where: { mirror_id: m.id } });
    const done = new Set(legs.map((l) => l.source_position_id));
    const byId = new Map(state.positions.map((p) => [p.id, p]));

    // 1) Cierres: el agente ya no tiene abierta la posición copiada.
    for (const l of legs.filter((l) => l.status === "abierta" && byId.get(l.source_position_id)?.status !== "abierta")) {
      const src = byId.get(l.source_position_id);
      const err = await closeKrakenLeg(l, "el agente cierra", src?.exitPrice ?? src?.lastPrice ?? null);
      say(err ? `Kraken: no pudo cerrar ${err}` : `Kraken${l.mode === "real" ? "" : " (ensayo)"}: cierra ${l.symbol}`);
    }

    // 2) Stops en Kraken de lo que sigue abierto. Si en Kraken ya no está (saltó su stop), se apunta cerrado con el
    //    precio real; si sigue, se pone el stop si falta y se mueve cuando el agente lo mueve.
    if (s && shortPairs)
      for (const l of await prisma.trading_mirror_legs.findMany({ where: { mirror_id: m.id, status: "abierta", mode: "real" } })) {
        const age = Date.now() - (l.opened_at?.getTime() ?? 0);
        if (!shortPairs.has(l.pair ?? "") && age > 2 * 60_000) {
          const err = await closeKrakenLeg(l, "saltó su stop en Kraken");
          say(err ? `Kraken: no pudo cerrar ${err}` : `Kraken: ${l.symbol} cerrado por su stop`);
          continue;
        }
        const err = await syncStop(s, l, byId.get(l.source_position_id)?.stop, inst.get(l.pair ?? ""), rate);
        if (err) say(`Kraken: ${err}`);
      }

    // 3) Aperturas: cortos nuevos del agente que aún no están copiados (en pausa no se abre nada).
    if (m.paused) continue;
    const fresh = state.positions.filter((p) => p.status === "abierta" && p.direction === "short" && !done.has(p.id) && Date.now() - new Date(p.createdAt).getTime() < FRESH_MS);
    for (const p of fresh) {
      const base = p.symbol.replace(/-EUR$/, "");
      const pair = perp(base);
      const entry = p.entryPrice ?? p.plannedEntry;
      // Como en la simulación: un % de lo que el agente tiene de verdad (lo que le diste + lo que lleva ganado o
      // perdido en este modo), no de lo que le diste. Si pierde, apuesta menos; si gana, más (interés compuesto).
      const realized = legs.filter((l) => l.mode === m.mode && l.status === "cerrada").reduce((a, l) => a + (l.result ?? 0), 0);
      const equity = Math.max(0, m.budget + realized);
      // Con «stop ×N» el agente abre cortos N veces más pequeños (mismos euros en riesgo): la copia, igual.
      // Volumen según la volatilidad (detector V v1) si el agente lo usa: igual que el agente (×1,2 / ×0,6).
      let margin = ((equity * ((def?.sizeOfEquityPct ?? 10) / 100)) / (def?.stopMul && def.stopMul > 0 ? def.stopMul : 1)) * (await volumeFactor(def?.volSizing));
      if (real) {
        if (ctx.freeMargin === null) {
          // Sin lectura del margen no se abre; se reintenta en la siguiente revisión mientras el corto sea reciente.
          say(`Kraken: ${base} esperando (no se pudo leer el margen)`);
          continue;
        }
        margin = Math.min(margin, ctx.freeMargin * 0.95);
        if (margin < 1) {
          await prisma.trading_mirror_legs.create({ data: { mirror_id: m.id, source_position_id: p.id, mode: m.mode, symbol: p.symbol, pair, status: "omitida", note: `Sin margen libre en Kraken (hay ${ctx.freeMargin.toFixed(2)} €)` } });
          say(`Kraken: ${base} omitido (sin margen libre)`);
          continue;
        }
      }
      const d = inst.get(pair)?.qty ?? 6;
      const size = Math.floor(((margin * lev) / entry) * 10 ** d) / 10 ** d;
      const leg = { mirror_id: m.id, source_position_id: p.id, mode: m.mode, symbol: p.symbol, pair, amount: Math.round(margin * 100) / 100, quantity: size, entry_price: entry, leverage: lev };
      if (!(size > 0)) {
        await prisma.trading_mirror_legs.create({ data: { ...leg, status: "omitida", note: "Por debajo del tamaño mínimo de Kraken" } });
        say(`Kraken: ${base} omitido (tamaño mínimo)`);
        continue;
      }
      // Se apunta antes de enviar la orden: la copia de cada corto es única, así dos revisiones nunca abren dos veces.
      const reserved = await prisma.trading_mirror_legs.create({ data: { ...leg, status: "abriendo" } }).catch(() => null);
      if (!reserved) continue;
      try {
        let openId: string | null = null;
        if (real) {
          if (!s) throw new Error((await krakenProblem(m.workspace_id)) ?? "Kraken no disponible");
          openId = await kraken.placeOrder(s, { symbol: pair, side: "sell", type: "mkt", size });
        }
        const filled = real && s ? await filledPriceEur(s, openId) : null;
        if (real && ctx.freeMargin !== null) ctx.freeMargin -= margin;
        const opened = await prisma.trading_mirror_legs.update({
          where: { id: reserved.id },
          data: { ...(filled ? { entry_price: filled } : {}), status: "abierta", sell_order_id: openId, opened_at: new Date(), updated_at: new Date(), note: `Corto${lev > 1 ? ` x${lev}` : ""} en Kraken${real ? "" : " (ensayo: no se envía)"}` },
        });
        say(`Kraken${real ? "" : " (ensayo)"}: corto ${base} ${size}`);
        if (real && s) {
          const err = await syncStop(s, opened, p.stop, inst.get(pair), rate);
          if (err) say(`Kraken: ${err}`);
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message.slice(0, 200) : "error";
        await prisma.trading_mirror_legs.update({ where: { id: reserved.id }, data: { status: "error", note: msg, updated_at: new Date() } });
        say(`Kraken: no pudo abrir ${base} (${msg})`);
      }
    }
  }
  return actions;
}
