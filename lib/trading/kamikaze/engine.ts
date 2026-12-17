// lib/trading/kamikaze/engine.ts
// Motor de los agentes que toman las ideas de FARO. Cada pocos minutos (cuando alguien usa el módulo o
// lo pide el cron):
//   1) vigilancia sin IA: precio al momento de Binance, stop y objetivo, protección del stop;
//   2) con hueco libre (sus operaciones a la vez), toma la mejor idea publicada de su estilo (solo las
//      que deja pasar el filtro de FARO; ninguna IA propia). Las salidas son reglas: stop, objetivo y
//      stop protegido a partir de +30 %.
// Sin rondas ni metas: una fila de estado por agente (trading_kamikaze_rounds, número 1) guarda la pausa
// tras una pérdida y la última nota.
// Opera en su cartera virtual de siempre (accounts.ts): mismas órdenes, mismos costes.
import { cryptoAttackNow } from "../crypto-phase";
import "server-only";
import { Prisma, type trading_kamikaze_rounds } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { volumeFactor } from "../detectores/volatilidad";
import { accountState, closePosition, costOf, ensureAccount, madridDay, placeOrder } from "../accounts";
import { AGENTS_WORKSPACE } from "../agents/roster";
import { ensureFresh } from "../agents/restart";
import { runMirrors } from "../mirror/service";
import { dayDate } from "../sync";
import { boardIdeas, faroTick, lastMarketView, noiseScan, setLive } from "../faro/engine";
import { chooseIdea, trailingStop, type BoardIdea } from "../faro/logic";
import { allInQuantity, exitNow, noiseLevels, noiseStop, positionBudget, protectedStop, type Ticker } from "./logic";
import { barsSince, dailyCloses, eurPairs, hourly, hourlyN, priceEur, tickers } from "./market";
import { KAMIKAZES, kamikazeByKey, type KamikazeDef } from "./roster";
import { CARTA, isCartaKind, noiseIdea, refuerzoStop } from "../carta";
import { attackDays } from "../lab/swarm";
import { AVALANCHA, crashIdea } from "./avalancha";
import { REBOTE, bounceShortIdea } from "./rebote";
import { krakenCopyTurn } from "../kraken-copy";
import { semaforoToday } from "../semaforo";
import { gestorTick, recordAdvice } from "../gestor/service";
import { ADD_AT_R, gainR } from "../gestor/logic";

const WS = AGENTS_WORKSPACE;
const DAY = 86_400_000;
const env = (k: string, d: number) => {
  const n = Number(process.env[k]);
  return Number.isFinite(n) && n > 0 ? n : d;
};
const COOLDOWN_MIN = () => env("TRADING_KAMIKAZE_COOLDOWN_MINUTES", 30);
const TICK_GAP_MS = 2 * 60_000;
const HOUR = 3_600_000;
/** Tras un stop, no vuelve a la misma moneda en estas horas. */
const NO_REENTRY_HOURS = () => env("TRADING_NO_REENTRY_HOURS", 12);
/** Un tipo se apaga solo si, con al menos estas ideas cerradas, pierde de media. */
const SHUTOFF_MIN_IDEAS = 50;
const REFUERZO_TAG = ":refuerzo";
/** Id de la idea de FARO de una posición (signal_key «faro:<idea>:<agente>:<fila>[:refuerzo]»). */
const ideaIdOf = (key: string | null) => (key?.startsWith("faro:") ? key.split(":")[1] : null);

const ensureKamikaze = (def: KamikazeDef) => ensureAccount(WS, def.key, { name: def.name, capital: def.capital, settings: def.settings });
/** Par de Binance de un valor de CRS: el de euros si existe; si no, el de USDC. */
const pairFor = (symbol: string, rules: Map<string, unknown>) => {
  const base = symbol.replace(/-EUR$/, "");
  return rules.has(`${base}EUR`) ? `${base}EUR` : `${base}USDC`;
};

// ---------------------------------------------------------------------------
// Estado (sin rondas)
// ---------------------------------------------------------------------------
/** Cuenta del agente; si cambió su capital, lo anterior se archiva y empieza de cero (agents/restart). */
const freshAccount = (def: KamikazeDef) => ensureFresh(def.key, { name: def.name, capital: def.capital, settings: def.settings });

/** Fila de estado del agente (pausa tras pérdida, última nota). Una sola, que no termina. */
async function stateRow(def: KamikazeDef) {
  const found = await prisma.trading_kamikaze_rounds.findFirst({ where: { agent: def.key, status: "en_curso" } });
  if (found) return found;
  return prisma.trading_kamikaze_rounds.create({
    data: { agent: def.key, number: 1, start_capital: def.capital, goal: def.capital * 1000, deadline: new Date(Date.now() + 3650 * DAY), best_equity: def.capital },
  });
}

async function snapshotEquity(accountId: string, equity: number, cash: number, invested: number) {
  const day = dayDate(madridDay());
  await prisma.trading_equity.upsert({
    where: { account_id_day: { account_id: accountId, day } },
    create: { account_id: accountId, day, equity, cash, invested },
    update: { equity, cash, invested },
  });
}

// ---------------------------------------------------------------------------
// Ciclo
// ---------------------------------------------------------------------------
let running: Promise<KamikazeTickSummary> | null = null;
let lastTick = 0;

export type KamikazeTickSummary = { agents: { key: string; actions: string[] }[]; skipped?: string };

/** Revisión de FARO y de los kamikazes. `force`: análisis de FARO ya y ese kamikaze busca idea sin pausa. */
export function kamikazeTick(opts: { force?: string } = {}): Promise<KamikazeTickSummary> {
  if (running) return running;
  if (!opts.force && Date.now() - lastTick < TICK_GAP_MS) return Promise.resolve({ agents: [], skipped: "reciente" });
  lastTick = Date.now();
  running = tick(opts.force ?? null).finally(() => {
    running = null;
  });
  return running;
}

async function tick(force: string | null): Promise<KamikazeTickSummary> {
  const out: KamikazeTickSummary = { agents: KAMIKAZES.map((k) => ({ key: k.key, actions: [] as string[] })) };
  const rules = await eurPairs();
  const market: Ticker[] = await tickers();
  // SEMÁFORO: decide una vez al día en qué mercado estamos y lo guarda (los demás leen esa decisión).
  await semaforoToday(market).catch((e) => console.error("[agentes] semáforo", e instanceof Error ? e.message.slice(0, 200) : e));
  // FARO primero: puntúa sus ideas y, si toca, publica nuevas (una sola llamada a la IA para todos).
  const faro = await faroTick(market, rules, { force: !!force });
  if (faro.ran) out.agents.forEach((a) => a.actions.push(`FARO: ${faro.ran}`));
  // Escáner de ruido en cada revisión (no espera al análisis de FARO): es de poco recorrido y rota rápido.
  const noise = await noiseScan(market, rules).catch((e) => {
    console.error("[agentes] escáner de ruido", e instanceof Error ? e.message.slice(0, 200) : e);
    return 0;
  });
  if (noise) out.agents.forEach((a) => a.actions.push(`Escáner de ruido: ${noise} nuevas`));
  // Solo lo que publica FARO (su filtro ya ha quitado las descartadas), y solo crypto: estos agentes
  // vigilan y operan con precios de Binance. Las ideas de acciones de EE. UU. aún no las toma ninguno.
  const off = await kindsOff();
  if (off.length) out.agents.forEach((a) => a.actions.push(`Tipos apagados por perder de media: ${off.join(", ")}`));
  const board = (await boardIdeas()).filter((i) => i.market === "crypto" && !off.includes(i.kind));
  const priceOf = (pair: string) => market.find((t) => t.pair === pair)?.price ?? null;
  await Promise.all(KAMIKAZES.map((def, i) => one(def, out.agents[i].actions)));
  // Copia con dinero real en Kraken Futures del agente de cortos elegido (si está habilitado el dinero real).
  const copied = await krakenCopyTurn().catch((e) => {
    console.error("[agentes] copia en Kraken", e instanceof Error ? e.message.slice(0, 200) : e);
    return [];
  });
  for (const c of copied) out.agents.find((a) => a.key === c.agent)?.actions.push(c.text);
  // Copia al instante: si un agente ha comprado o vendido, sus copias en tu exchange lo repiten ya,
  // sin esperar a la siguiente pasada del cron.
  const moved = out.agents.filter((a) => a.actions.some((x) => x.startsWith("Entró") || x.startsWith("Refuerza") || / (stop|objetivo)$/.test(x) || /: tiempo/.test(x))).map((a) => a.key);
  if (moved.length) {
    const r = await runMirrors({ agents: moved }).catch((e) => ({ mirrors: 0, actions: [`copias: error (${e instanceof Error ? e.message.slice(0, 120) : e})`] }));
    for (const a of out.agents) if (moved.includes(a.key)) a.actions.push(...r.actions.filter((x) => x.startsWith(`${a.key} `) || x.startsWith("copias")));
  }
  // GESTOR: apunta qué haría con cada corto abierto. Solo opina (no mueve posiciones) y va después de las copias.
  await gestorTick(market).catch((e) => console.error("[agentes] gestor", e instanceof Error ? e.message.slice(0, 200) : e));
  return out;

  async function one(def: KamikazeDef, actions: string[]) {
    const account = await freshAccount(def);
    // Turno: evita que dos servidores muevan al mismo agente a la vez.
    const got = await prisma.$executeRaw(Prisma.sql`UPDATE public.trading_accounts SET meeting_lease_until = now() + interval '3 minutes'
      WHERE id = ${account.id}::uuid AND (meeting_lease_until IS NULL OR meeting_lease_until < now())`);
    if (got !== 1) {
      actions.push("ocupado");
      return;
    }
    try {
      if (def.engine === "tramos") {
        await tramosTurn(def, account.id, market, rules, actions);
        return;
      }
      if (def.engine === "enjambre-corto" || def.engine === "avalancha" || def.engine === "rebote") {
        await shortSwarmTurn(def, account.id, market, rules, actions);
        return;
      }
      let row = await stateRow(def);
      const slots = def.slots ?? 1;

      // 1) Vigilancia sin IA de cada posición abierta.
      let state = await accountState(WS, def.key);
      const keys = await signalKeys(account.id);
      const kinds = await ideaKinds([...keys.values()].map(ideaIdOf).filter((x): x is string => !!x));
      const kindOf = (posId: string) => kinds.get(ideaIdOf(keys.get(posId) ?? null) ?? "") ?? null;
      for (const pos of state.positions.filter((p) => p.status === "abierta")) {
        const price = await priceEur(pairFor(pos.symbol, rules));
        if (!price) continue;
        const inst = await prisma.market_instruments.findUnique({ where: { symbol: pos.symbol }, select: { id: true } });
        if (inst) await setLive(inst.id, price);
        const hit = exitNow({ stop: pos.stop, target: pos.target }, price);
        if (hit) {
          // Como en un exchange con la orden puesta: el stop sale en el stop y el objetivo en el objetivo.
          await closePosition(WS, pos.id, def.key, hit === "stop" ? "stop" : "objetivo", hit === "stop" ? pos.stop : pos.target);
          const lost = price - (pos.entryPrice ?? price) < 0;
          row = await prisma.trading_kamikaze_rounds.update({
            where: { id: row.id },
            data: { trades: { increment: 1 }, ...(lost ? { cooldown_until: new Date(Date.now() + COOLDOWN_MIN() * 60_000) } : {}) },
          });
          actions.push(`${pos.symbol}: ${hit}`);
          continue;
        }
        const entry = pos.entryPrice ?? price;
        const kind = kindOf(pos.id);
        const card = kind && isCartaKind(kind) ? CARTA[kind] : null;
        const ageH = (Date.now() - new Date(pos.createdAt).getTime()) / HOUR;
        // Plazo máximo de su tipo (carta): el dinero parado también cuesta.
        if (card?.maxHoldHours && ageH >= card.maxHoldHours) {
          await closePosition(WS, pos.id, def.key, "tiempo");
          row = await prisma.trading_kamikaze_rounds.update({ where: { id: row.id }, data: { trades: { increment: 1 } } });
          actions.push(`${pos.symbol}: tiempo (${card.maxHoldHours} h)`);
          continue;
        }
        // Refuerzo: pronto y ganando, compra otra vez lo mismo y sube el stop para no arriesgar más que al principio.
        const isExtra = (keys.get(pos.id) ?? "").endsWith(REFUERZO_TAG);
        if (def.refuerzo && card?.refuerzo && !isExtra && ageH <= (card.refuerzoHours ?? 0) && ((price - entry) / entry) * 100 >= (card.refuerzoGainPct ?? Infinity)) {
          const done = await reinforce(def, account.id, pos, price, keys.get(pos.id) ?? null);
          if (done) {
            actions.push(done);
            continue;
          }
        }
        let stop = protectedStop({ entry, stop: pos.stop }, price);
        // Tendencia larga: deja correr con un stop que sube con el precio.
        if (def.exitMode === "trail" || kind === "tendencia") stop = Math.max(stop, trailingStop({ entry, initialStop: pos.initialStop, stop: pos.stop }, price));
        if (def.exitMode === "noise") stop = Math.max(stop, noiseStop({ entry, stop: pos.stop }, price));
        if (stop > pos.stop) {
          await prisma.trading_positions.update({ where: { id: pos.id }, data: { stop, updated_at: new Date() } });
          actions.push(`${pos.symbol}: stop sube a ${stop.toFixed(4)}`);
        }
      }
      state = await accountState(WS, def.key);
      const s = state.summary;
      await snapshotEquity(account.id, s.equity, s.cash, s.invested);
      if (s.equity > (row.best_equity ?? 0)) row = await prisma.trading_kamikaze_rounds.update({ where: { id: row.id }, data: { best_equity: s.equity } });

      // 2) Huecos libres: la mejor idea publicada de su estilo. Si no entra, deja dicho por qué.
      const note = (text: string | null) => prisma.trading_kamikaze_rounds.update({ where: { id: row.id }, data: { last_note: text, last_note_at: new Date() } });
      const keysNow = await signalKeys(account.id);
      const open = state.positions.filter((p) => (p.status === "abierta" || p.status === "pendiente") && !(keysNow.get(p.id) ?? "").endsWith(REFUERZO_TAG));
      if (open.length >= slots) {
        if (row.last_note) await note(null);
        return;
      }
      if (force !== def.key && row.cooldown_until && row.cooldown_until.getTime() > Date.now()) {
        const until = new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" }).format(row.cooldown_until);
        await note(`En pausa tras una pérdida hasta las ${until}`);
        return;
      }
      // Agentes de compra: solo con el mercado en ataque, como CAMALEÓN. En defensa, comprar es remar a contracorriente
      // (los datos de noviembre lo confirman). Lo abierto se sigue vigilando arriba con su stop y su objetivo.
      const attack = await cryptoAttackNow();
      if (attack !== true) {
        await note(attack === false ? "Mercado en defensa: no compra (espera a que pase a ataque)" : "Sin datos de la fase del mercado: no compra");
        return;
      }
      // Una idea solo se toma una vez, y nunca dos operaciones en la misma moneda.
      const mine = await prisma.trading_positions.findMany({ where: { account_id: account.id, signal_key: { startsWith: "faro:" } }, select: { signal_key: true } });
      const taken = new Set<string>(mine.map((p) => p.signal_key?.split(":")[1] ?? ""));
      const held = new Set(open.map((p) => p.symbol));
      // Tras un stop, esa moneda descansa unas horas.
      const stopped = await prisma.trading_positions.findMany({
        where: { account_id: account.id, exit_reason: "stop", updated_at: { gte: new Date(Date.now() - NO_REENTRY_HOURS() * HOUR) } },
        select: { symbol: true },
      });
      for (const p of stopped) held.add(p.symbol);
      let free = slots - open.length;
      let last: string | null = null;
      while (free > 0) {
        const mineBoard = board.filter((i) => !held.has(i.symbol) && (!def.coins || def.coins.includes(i.symbol.replace(/-EUR$/, ""))));
        const choice = chooseIdea(def.style, mineBoard, priceOf, Date.now(), taken, {
          maxChasePct: def.maxChasePct,
          stopMode: def.stopMode,
          minConviction: def.minConviction,
          kinds: def.kinds,
          ideaLevels: !!def.kinds,
        });
        if ("reason" in choice) {
          // Si ya entró en algo en esta revisión, la nota es esa entrada; si no, por qué no entra.
          if (!last) last = choice.reason;
          break;
        }
        const done = await takeIdea(def, row, choice.pick, slots);
        taken.add(choice.pick.idea.id);
        held.add(choice.pick.idea.symbol);
        actions.push(done);
        last = done;
        free--;
      }
      await note(last);
    } catch (e) {
      actions.push(`error: ${e instanceof Error ? e.message.slice(0, 160) : "desconocido"}`);
      console.error("[agentes de FARO]", def.key, e);
    } finally {
      await prisma.trading_accounts.update({ where: { id: account.id }, data: { meeting_lease_until: null } }).catch(() => undefined);
    }
  }
}

/** Suma del funding de Kraken (perpetuo PF_<moneda>USD) en las últimas 24 h; null si no hay datos. Negativo: los cortos pagan. */
async function krakenFunding24h(base: string): Promise<number | null> {
  try {
    const sym = `PF_${base === "BTC" ? "XBT" : base}USD`;
    const res = await fetch(`https://futures.kraken.com/derivatives/api/v3/historical-funding-rates?symbol=${sym}`, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return null;
    const j = (await res.json()) as { rates?: { timestamp: string; relativeFundingRate: number }[] };
    const since = Date.now() - 24 * HOUR;
    const last = (j.rates ?? []).filter((r) => Date.parse(r.timestamp) >= since);
    return last.length ? last.reduce((s, r) => s + (Number(r.relativeFundingRate) || 0), 0) : null;
  } catch {
    return null;
  }
}

/** Variación de Bitcoin en las últimas 24 h (velas de 1 h), para el contexto de cada entrada. */
async function btcChange24h(): Promise<number | null> {
  const bars = await hourly("BTCEUR").catch(() => []);
  const last = bars[bars.length - 1]?.c, prev = bars[bars.length - 25]?.c;
  return last && prev ? Math.round((last / prev - 1) * 10_000) / 100 : null;
}

/** Precio al que el stop de Kraken cerró la copia real de una entrada (misma moneda, abierta a la vez), si la cerró. */
async function realStopFor(symbol: string, openedAt: Date, signalKey: string | null): Promise<number | null> {
  const legs = await prisma.trading_mirror_legs.findMany({
    where: {
      mode: "real", symbol, status: "cerrada", note: "Cerrado en Kraken por su stop",
      opened_at: { gte: new Date(openedAt.getTime() - 10 * 60_000), lte: new Date(openedAt.getTime() + 10 * 60_000) },
    },
    select: { exit_price: true, source_position_id: true },
  });
  // Solo la misma señal (ENJAMBRE con ENJAMBRE, no un REBOTE de la misma moneda a la misma hora).
  const family = (signalKey ?? "").split(":")[0];
  for (const l of legs) {
    if (!l.exit_price || !l.source_position_id) continue;
    const src = await prisma.trading_positions.findUnique({ where: { id: l.source_position_id }, select: { signal_key: true } });
    if (family && (src?.signal_key ?? "").split(":")[0] === family) return l.exit_price;
  }
  return null;
}

/**
 * ENJAMBRE (cortos): la regla probada en el laboratorio (lib/trading/lab/swarm.ts, side «short»).
 *  - Cada revisión (5 min): stop de cada corto; si no salta, baja detrás del precio a medio rango.
 *  - Una vez por hora y solo en defensa (Detector B con Bitcoin diario): en las monedas grandes que llevan 24 h
 *    de lado en un rango estrecho y ya están en su parte baja, abre un corto con un 10 % del dinero (hasta 10).
 *    Stop inicial a mitad del rango; sin objetivo ni límite de tiempo.
 */
/** Marcas en signal_key de OLEADA: el corto añadido y el corto al que ya se le añadió. */
const ADDED = ":anadido";
const DID_ADD = ":anadio";

/**
 * TRAMOS (13/12/2026): largo de días o semanas en los tramos de subida. Si el SEMÁFORO dice «fuerte» (el índice sobre
 * su media de 20 días y subiendo en 7) y Bitcoin está en fase de ataque, tiene compradas las monedas grandes a partes
 * iguales; si deja de cumplirse, lo vende todo. Sin stop ni objetivo de verdad: sale cuando se acaba el tramo
 * (lab: …/lab/swarm?regla=semaforo2&alcistas=1, «mercado fuerte y Bitcoin en ataque»).
 */
/** GESTOR de TRAMOS: a partir de qué ganancia del tramo dobla la posición. */
const TRAMOS_ADD_AT = 0.1;

async function tramosTurn(def: KamikazeDef, accountId: string, market: Ticker[], rules: Map<string, unknown>, actions: string[]) {
  const row = await stateRow(def);
  const note = (text: string | null) => prisma.trading_kamikaze_rounds.update({ where: { id: row.id }, data: { last_note: text, last_note_at: new Date() } });
  // Hueco para doblar: 12 monedas + 12 posiciones del GESTOR.
  await prisma.trading_accounts.updateMany({ where: { id: accountId, max_open_positions: { lt: 24 } }, data: { max_open_positions: 24 } });
  let state = await accountState(WS, def.key);
  const open = state.positions.filter((p) => p.status === "abierta" || p.status === "pendiente");
  for (const pos of open) {
    const price = await priceEur(pairFor(pos.symbol, rules)).catch(() => null);
    const inst = await prisma.market_instruments.findUnique({ where: { symbol: pos.symbol }, select: { id: true } });
    if (price && inst) await setLive(inst.id, price);
  }
  const sig = await semaforoToday(market).catch(() => null);
  const phase = (sig?.inputs as { btcPhase?: string } | undefined)?.btcPhase ?? null;
  const on = !!sig && sig.state === "fuerte" && phase === "ataque";
  if (!on) {
    for (const pos of open) {
      await closePosition(WS, pos.id, def.key, "fin del tramo");
      actions.push(`${pos.symbol}: fin del tramo`);
    }
    state = await accountState(WS, def.key);
    await snapshotEquity(accountId, state.summary.equity, state.summary.cash, state.summary.invested);
    const why = !sig
      ? "Sin señal del semáforo hoy: no compra"
      : sig.state !== "fuerte"
        ? `El semáforo no ve tramo de subida (${sig.state}): fuera del mercado`
        : "El mercado está fuerte, pero Bitcoin no está en fase de ataque: fuera del mercado";
    return void (await note(open.length ? `Vende todo: ${why.charAt(0).toLowerCase()}${why.slice(1)}` : why));
  }
  // GESTOR de TRAMOS (15/12/2026, lab «tramos2»): cuando el tramo ya gana un +10 % desde que entró, otra posición
  // igual en cada moneda (a crédito, como un x1 extra) hasta que se acabe el tramo. Una sola vez por tramo.
  const isAdd = (k: string | null | undefined) => !!k && k.includes(":doble:");
  const metas = await prisma.trading_positions.findMany({ where: { id: { in: open.map((p) => p.id) } }, select: { id: true, signal_key: true } });
  const addIds = new Set(metas.filter((m) => isAdd(m.signal_key)).map((m) => m.id));
  const base = open.filter((p) => !addIds.has(p.id) && p.entryPrice);
  if (base.length && !addIds.size) {
    let cost = 0, value = 0;
    for (const p of base) {
      const px = market.find((t) => `${t.base}-EUR` === p.symbol)?.price ?? p.lastPrice ?? p.entryPrice!;
      cost += p.quantity * p.entryPrice!;
      value += p.quantity * px;
    }
    const gain = cost > 0 ? value / cost - 1 : 0;
    if (gain >= TRAMOS_ADD_AT) {
      const doubled: string[] = [];
      for (const p of base) {
        const px = market.find((t) => `${t.base}-EUR` === p.symbol)?.price ?? null;
        if (!px) continue;
        try {
          await placeOrder(
            WS,
            null,
            {
              symbol: p.symbol,
              direction: "long",
              quantity: p.quantity,
              stop: px * 0.3,
              target: px * 10,
              execution: "now",
              maxHoldDays: null,
              margin: true,
              notes: `${def.name}: el tramo ya gana un ${(gain * 100).toFixed(1).replace(".", ",")} %. El GESTOR dobla la posición hasta que se acabe el tramo.`,
              source: "agente",
              signalKey: `tramos:doble:${p.symbol}:${Date.now()}`,
              features: { engine: def.engine, gestor: "T v1", tramoGainPct: gain * 100 },
            },
            def.key,
          );
          doubled.push(p.symbol.replace(/-EUR$/, ""));
        } catch (e) {
          actions.push(`${p.symbol}: no pudo doblar (${e instanceof Error ? e.message.slice(0, 100) : "error"})`);
        }
      }
      if (doubled.length) {
        actions.push(`Refuerza: dobla ${doubled.join(", ")} (el tramo gana +${(gain * 100).toFixed(1).replace(".", ",")} %)`);
        state = await accountState(WS, def.key);
        await snapshotEquity(accountId, state.summary.equity, state.summary.cash, state.summary.invested);
        return void (await note(`Tramo de subida que ya gana +${(gain * 100).toFixed(1).replace(".", ",")} %: dobla la posición`));
      }
    }
  }
  // Tramo de subida: las monedas grandes que falten, a partes iguales del patrimonio.
  const coins = (def.coins ?? []).filter((b) => market.some((t) => t.base === b && t.price > 0));
  const held = new Set(open.map((p) => p.symbol.replace(/-EUR$/, "")));
  // Ya doblado: no compra más monedas sueltas (el tramo sigue con lo que tiene).
  if (addIds.size) {
    state = await accountState(WS, def.key);
    await snapshotEquity(accountId, state.summary.equity, state.summary.cash, state.summary.invested);
    return void (await note(`Tramo de subida, doblado: mantiene ${base.length} monedas grandes x2`));
  }
  const missing = coins.filter((b) => !held.has(b));
  const bought: string[] = [];
  for (const b of missing) {
    const st = await accountState(WS, def.key);
    const budget = Math.min(st.summary.available, st.summary.equity / Math.max(1, coins.length));
    if (budget < 10) break;
    const t = market.find((x) => x.base === b && x.price > 0)!;
    const px = (await priceEur(t.pair).catch(() => null)) ?? null;
    if (!px) continue;
    const symbol = `${b}-EUR`;
    const inst = await prisma.market_instruments.findUnique({ where: { symbol }, select: { id: true } });
    if (!inst) continue;
    await setLive(inst.id, px);
    try {
      await placeOrder(
        WS,
        null,
        {
          symbol,
          direction: "long",
          quantity: allInQuantity(budget, px, costOf(st.account)),
          // Simbólicos: sale cuando se acaba el tramo, no por precio.
          stop: px * 0.3,
          target: px * 10,
          execution: "now",
          maxHoldDays: null,
          notes: `${def.name}: tramo de subida (semáforo «fuerte» y Bitcoin en ataque). Compra ${b} con una parte igual del dinero y la mantiene hasta que se acabe el tramo.`,
          source: "agente",
          signalKey: `tramos:${b}:${Date.now()}`,
          features: { engine: def.engine, semaforo: sig.state, btcPhase: phase },
        },
        def.key,
      );
      bought.push(b);
    } catch (e) {
      actions.push(`${b}: no pudo comprar (${e instanceof Error ? e.message.slice(0, 100) : "error"})`);
    }
  }
  if (bought.length) actions.push(`Entró en ${bought.join(", ")}`);
  state = await accountState(WS, def.key);
  await snapshotEquity(accountId, state.summary.equity, state.summary.cash, state.summary.invested);
  await note(bought.length ? `Tramo de subida: compra ${bought.join(", ")}` : `Tramo de subida: mantiene ${held.size} monedas grandes`);
}

/**
 * GESTOR «G v1» sobre un corto abierto (lib/trading/gestor/logic.ts). Devuelve true si lo ha cerrado.
 *  - Semáforo apagado (no deja abrir cortos): cierra a mercado.
 *  - Semáforo en «flojo» y la última hora completa cierra ganando la mitad de lo arriesgado: otro corto igual en la
 *    misma moneda, una sola vez, con el mismo stop (que sigue bajando detrás del precio, como el primero).
 */
async function gestorTurn(
  def: KamikazeDef,
  pos: { id: string; symbol: string; entryPrice: number | null; initialStop: number; quantity: number; stop: number },
  key: string,
  createdAt: Date,
  price: number,
  stopNow: number,
  pair: string,
  sig: { state: string; allow_shorts: boolean },
  actions: string[],
): Promise<boolean> {
  const entry = pos.entryPrice;
  if (!entry) return false;
  const r = gainR(entry, pos.initialStop, price);
  const inputs = { gainPct: (1 - price / entry) * 100, gainR: r, gainEur: pos.quantity * (entry - price), stop: stopNow, semaforo: sig.state, hoursOpen: (Date.now() - createdAt.getTime()) / HOUR };
  if (!sig.allow_shorts) {
    await closePosition(WS, pos.id, def.key, "gestor", price);
    await recordAdvice({ positionId: pos.id, agent: def.key, symbol: pos.symbol, advice: "cerrar", price, inputs, reason: `El semáforo está en «${sig.state}» y ya no deja abrir cortos: cierra.` }).catch(() => undefined);
    actions.push(`${pos.symbol}: cierra (semáforo en «${sig.state}»)`);
    return true;
  }
  if (key.endsWith(ADDED) || key.endsWith(DID_ADD) || !(pos.initialStop > entry)) return false;
  // Como en el estudio: cuenta el cierre de la última hora completa, no un pico entre medias.
  const now = Date.now();
  const done = (await hourly(pair).catch(() => [])).filter((b) => b.t + HOUR <= now && b.t >= createdAt.getTime());
  const hc = done.length ? done[done.length - 1].c : null;
  if (hc === null || gainR(entry, pos.initialStop, hc) < ADD_AT_R || !(stopNow > price)) return false;
  await prisma.trading_positions.update({ where: { id: pos.id }, data: { signal_key: `${key}${DID_ADD}` } });
  const st = await accountState(WS, def.key);
  const budget = Math.min(st.summary.available, st.summary.equity * ((def.sizeOfEquityPct ?? 10) / 100));
  const mul = def.stopMul && def.stopMul > 0 ? def.stopMul : 1;
  const [fam, base, trailText] = key.split(":");
  if (budget < 10) {
    actions.push(`${pos.symbol}: el gestor aumentaría, pero no queda dinero libre`);
    return false;
  }
  try {
    await placeOrder(
      WS,
      null,
      {
        symbol: pos.symbol,
        direction: "short",
        quantity: allInQuantity(budget * (def.leverage ?? 1), price, costOf(st.account)) / mul,
        stop: stopNow,
        target: price * 0.5,
        execution: "now",
        maxHoldDays: null,
        notes: `${def.name}: el corto en ${base} ya gana ${r.toFixed(1).replace(".", ",")} veces lo que arriesgaba y el semáforo sigue en «flojo». El GESTOR añade otro corto igual, con el mismo stop.`,
        source: "agente",
        signalKey: `${fam}:${base}:${trailText}:${Date.now()}${ADDED}`,
        features: { engine: def.engine, leverage: def.leverage ?? 1, addTo: pos.id, gainR: r, gestor: def.gestor ?? null },
      },
      def.key,
    );
    await recordAdvice({ positionId: pos.id, agent: def.key, symbol: pos.symbol, advice: "aumentar", price, inputs, reason: `Gana ${r.toFixed(1).replace(".", ",")} veces lo que arriesgaba y el semáforo sigue en «flojo»: otro corto igual.` }).catch(() => undefined);
    actions.push(`${pos.symbol}: Refuerza (el gestor añade otro corto)`);
  } catch (e) {
    actions.push(`${pos.symbol}: no pudo aumentar (${e instanceof Error ? e.message.slice(0, 100) : "error"})`);
  }
  return false;
}

async function shortSwarmTurn(def: KamikazeDef, accountId: string, market: Ticker[], rules: Map<string, unknown>, actions: string[]) {
  await prisma.trading_accounts.updateMany({ where: { id: accountId, allow_short: false }, data: { allow_short: true } });
  let row = await stateRow(def);
  const note = (text: string | null) => prisma.trading_kamikaze_rounds.update({ where: { id: row.id }, data: { last_note: text, last_note_at: new Date() } });
  // GESTOR (G v1): manda sobre los cortos abiertos. Hace falta sitio para los cortos añadidos.
  const gsig = def.gestor ? await semaforoToday(market).catch(() => null) : null;
  if (def.gestor) await prisma.trading_accounts.updateMany({ where: { id: accountId, max_open_positions: { lt: 20 } }, data: { max_open_positions: 20 } });
  // 1) Vigilancia.
  let state = await accountState(WS, def.key);
  for (const pos of state.positions.filter((p) => p.status === "abierta" && p.direction === "short")) {
    const pair = pairFor(pos.symbol, rules);
    const price = await priceEur(pair);
    if (!price) continue;
    const inst = await prisma.market_instruments.findUnique({ where: { symbol: pos.symbol }, select: { id: true } });
    if (inst) await setLive(inst.id, price);
    const meta = await prisma.trading_positions.findUnique({ where: { id: pos.id }, select: { signal_key: true, created_at: true, updated_at: true } });
    if (!meta) continue;
    // Si la copia real de esta misma entrada ya la cerró el stop de Kraken, la virtual se cierra igual y al mismo
    // precio: es lo que pasó de verdad (un tirón entre dos revisiones que aquí no se vio).
    const realStop = await realStopFor(pos.symbol, meta.created_at, meta.signal_key);
    if (realStop) {
      // OLEADA mueve su stop por su cuenta (a la entrada al añadir): si el suyo estaba más abajo, salió antes, en el suyo.
      await closePosition(WS, pos.id, def.key, "stop", def.pyramid ? Math.min(realStop, pos.stop) : realStop);
      actions.push(`${pos.symbol}: stop (como su copia en Kraken)`);
      continue;
    }
    // El precio solo se mira cada 5 min: también cuenta el máximo de las velas de 5 min desde que se fijó el stop
    // (con el stop de Kraken un tirón entre revisiones lo saca, y la virtual tiene que contarlo igual).
    const since = Math.max(meta.updated_at.getTime(), Date.now() - 15 * 60_000);
    const wick = Math.max(price, ...(await barsSince(pair, since).catch(() => [])).filter((b) => b.t >= since - 5 * 60_000).map((b) => b.h));
    if (wick >= pos.stop) {
      // La copia real tiene su stop puesto en Kraken: sale en el stop, no en el precio de esta revisión.
      await closePosition(WS, pos.id, def.key, "stop", pos.stop);
      actions.push(`${pos.symbol}: stop`);
      continue;
    }
    const trail = Number(meta.signal_key?.split(":")[2]);
    if (trail > 0 && price + trail < pos.stop) {
      await prisma.trading_positions.update({ where: { id: pos.id }, data: { stop: price + trail, updated_at: new Date() } });
      actions.push(`${pos.symbol}: stop baja a ${(price + trail).toFixed(4)}`);
    }
    if (def.gestor && gsig && (await gestorTurn(def, pos, meta.signal_key ?? "", meta.created_at, price, Math.min(pos.stop, trail > 0 ? price + trail : Infinity), pair, gsig, actions))) continue;
    // OLEADA: añadir a la que funciona (lib/trading/lab/swarm.ts, «pyramid»). Al ganar armR veces lo que arriesgaba
    // (R = entrada → stop inicial), otro corto igual en la misma moneda; el stop de los dos, a la entrada del primero.
    const key = meta.signal_key ?? "";
    const entry = pos.entryPrice;
    const risk = entry ? pos.initialStop - entry : 0;
    if (def.pyramid && entry && risk > 0 && !key.endsWith(ADDED) && !key.endsWith(DID_ADD) && entry - price >= def.pyramid.armR * risk) {
      const safe = Math.min(pos.stop, price + (trail > 0 ? trail : Infinity), entry * (1 - 0.001));
      await prisma.trading_positions.update({ where: { id: pos.id }, data: { stop: safe, signal_key: `${key}${DID_ADD}`, updated_at: new Date() } });
      const st = await accountState(WS, def.key);
      const budget = Math.min(st.summary.available, st.summary.equity * ((def.sizeOfEquityPct ?? 10) / 100));
      const [fam, base, trailText] = key.split(":");
      if (budget >= 10 && safe > price) {
        try {
          await placeOrder(
            WS,
            null,
            {
              symbol: pos.symbol,
              direction: "short",
              quantity: allInQuantity(budget * (def.leverage ?? 1), price, costOf(st.account)),
              stop: safe,
              target: price * 0.5,
              execution: "now",
              maxHoldDays: null,
              notes: `${def.name}: el corto en ${base} ya gana lo que arriesgaba. Añade otro igual y pone el stop de los dos en la entrada del primero: si se da la vuelta, el primero sale a cero.`,
              source: "agente",
              signalKey: `${fam}:${base}:${trailText}:${Date.now()}${ADDED}`,
              features: { engine: def.engine, leverage: def.leverage ?? 1, addTo: pos.id, gainR: (entry - price) / risk },
            },
            def.key,
          );
          actions.push(`${pos.symbol}: añade otro corto (el primero, a salvo)`);
        } catch (e) {
          actions.push(`${pos.symbol}: no pudo añadir (${e instanceof Error ? e.message.slice(0, 100) : "error"})`);
        }
      }
    }
  }
  state = await accountState(WS, def.key);
  await snapshotEquity(accountId, state.summary.equity, state.summary.cash, state.summary.invested);
  // 2) Escaneo, una vez por hora.
  if (row.last_decision_at && Math.floor(row.last_decision_at.getTime() / HOUR) === Math.floor(Date.now() / HOUR)) return;
  row = await prisma.trading_kamikaze_rounds.update({ where: { id: row.id }, data: { last_decision_at: new Date() } });
  if (def.engine === "avalancha") return crashScan(def, state, market, rules, actions, note);
  // Texto de la fase para las notas: «En defensa» con la fase de Bitcoin; con el freno H, cómo está el índice.
  let phaseTxt = "En defensa";
  if (def.marketGate === "semaforo") {
    // Sigue al SEMÁFORO (lib/trading/semaforo.ts): solo abre cortos con el mercado «flojo». Sin señal, nada nuevo.
    const sig = await semaforoToday(market).catch(() => null);
    if (!sig) {
      await note("Sin señal del semáforo: no abre cortos");
      return;
    }
    if (!sig.allow_shorts) {
      await note(`Semáforo en «${sig.state}»: no abre cortos. ${sig.reason ?? ""}`.trim());
      return;
    }
    phaseTxt = `Semáforo en «flojo» (índice ${(sig.inputs.vsMa20 * 100).toFixed(1).replace(".", ",")} % frente a su media de 20 días)`;
  } else {
    const btcPair = market.find((t) => t.base === "BTC" && t.pair.endsWith("EUR"))?.pair ?? "BTCEUR";
    const phase = attackDays(await dailyCloses(btcPair, 240)).get(new Date().toISOString().slice(0, 10));
    if (phase !== false) {
      await note(phase ? "Mercado en ataque: no abre cortos (espera a que el mercado pase a defensa)" : "Sin datos de la fase del mercado");
      return;
    }
  }
  if (def.engine === "rebote") return reboteScan(def, state, market, actions, note);
  const open = state.positions.filter((p) => p.status === "abierta" || p.status === "pendiente");
  // Los añadidos de OLEADA no ocupan hueco: son parte de su corto.
  const adds = def.pyramid ? await prisma.trading_positions.count({ where: { id: { in: open.map((p) => p.id) }, signal_key: { endsWith: ADDED } } }) : 0;
  let free = (def.slots ?? 10) - (open.length - adds);
  if (free <= 0) return note(null).then(() => undefined);
  const held = new Set(open.map((p) => p.symbol.replace(/-EUR$/, "")));
  const pool = market
    .filter((t) => def.coins?.includes(t.base) && !held.has(t.base) && t.price > 0)
    .filter((t, i, all) => all.findIndex((x) => x.base === t.base) === i)
    .sort((a, b) => b.volume24h - a.volume24h);
  const entered: string[] = [];
  const skippedFunding: string[] = [];
  // Como mucho 3 cortos nuevos por escaneo (uno por hora): las monedas se mueven juntas y abrir 6 u 8 a la vez
  // hace que un tirón al alza los cierre todos de golpe. En la simulación de 6 meses sale algo mejor que sin límite.
  const maxNew = 3;
  for (const t of pool) {
    if (free <= 0 || entered.length >= maxNew) break;
    // Las 24 velas de 1 h ya cerradas.
    const bars = (await hourly(t.pair).catch(() => [])).slice(-25, -1);
    const px = (await priceEur(t.pair).catch(() => null)) ?? null;
    if (!px) continue;
    const r = noiseIdea(bars, px);
    // ENJAMBRE FUNDING: si en esta moneda ya está casi todo el mundo en corto, no se apunta.
    if (r && def.fundingFilter === "coin") {
      const f = await krakenFunding24h(t.base);
      if (f !== null && f < 0) {
        skippedFunding.push(t.base);
        continue;
      }
    }
    if (!r || r.entry < px) continue; // no está en la parte baja de un rango
    const w = (r.target - r.invalidation) / 1.1;
    const lo = r.invalidation + 0.3 * w;
    // «stop ×N»: el stop y su distancia al bajar, N veces más lejos; el tamaño, N veces menor (mismos euros en riesgo).
    const mul = def.stopMul && def.stopMul > 0 ? def.stopMul : 1;
    const stop = px + mul * (lo + 0.5 * w - px);
    const st = await accountState(WS, def.key);
    // Volumen según la volatilidad (detector V v1) si el agente lo usa: ×1,2 normal, ×0,6 agitado.
    const vf = await volumeFactor(def.volSizing);
    const budget = Math.min(st.summary.available, st.summary.equity * ((def.sizeOfEquityPct ?? 10) / 100) * vf);
    if (budget < 10) break;
    const symbol = `${t.base}-EUR`;
    // Con apalancamiento, el corto es `leverage` veces el margen (el 10 % de su dinero).
    const quantity = allInQuantity(budget * (def.leverage ?? 1), px, costOf(st.account)) / mul;
    const inst = await prisma.market_instruments.findUnique({ where: { symbol }, select: { id: true } });
    if (inst) await setLive(inst.id, px);
    try {
      await placeOrder(
        WS,
        null,
        {
          symbol,
          direction: "short",
          quantity,
          stop,
          target: px * 0.5,
          execution: "now",
          maxHoldDays: null,
          notes: `${def.name}: ${t.base} pierde el suelo de su rango de 24 h (${r.width.toFixed(1).replace(".", ",")} %) con el mercado en defensa. Corto${(def.leverage ?? 1) > 1 ? ` x${def.leverage}` : ""} con stop a mitad del rango que baja detrás del precio.`,
          source: "agente",
          // Distancia del stop que baja detrás del precio: medio rango (la lee la vigilancia).
          // Con «stop ×N» la familia es otra: el stop real de la copia de ENJAMBRE x3 no debe cerrar estos cortos.
          signalKey: `${mul > 1 ? "enjambre-ancho" : "enjambre"}:${t.base}:${(0.5 * w * mul).toPrecision(6)}:${Date.now()}`,
          features: {
            engine: def.engine,
            leverage: def.leverage ?? 1,
            rangeWidthPct: r.width,
            btcCh24hLive: await btcChange24h(),
            posInRange: w > 0 ? (px - lo) / w : null,
            stopPct: ((stop - px) / px) * 100,
            coinCh24h: t.ch24h,
            coinVolume24h: t.volume24h,
            coinFromLow24hPct: t.low24h > 0 ? (px / t.low24h - 1) * 100 : null,
            coinFromHigh24hPct: t.high24h > 0 ? (px / t.high24h - 1) * 100 : null,
            batchIndex: entered.length,
            ...(mul > 1 ? { stopMul: mul } : {}),
          },
        },
        def.key,
      );
      entered.push(t.base);
      free--;
    } catch (e) {
      actions.push(`${t.base}: no pudo abrir (${e instanceof Error ? e.message.slice(0, 100) : "error"})`);
    }
  }
  if (entered.length) actions.push(`Entró en corto en ${entered.join(", ")}`);
  const fundingNote = skippedFunding.length ? ` (descarta ${skippedFunding.join(", ")}: funding negativo, ya está todo el mundo en corto)` : "";
  await note((entered.length ? `Abre cortos en ${entered.join(", ")}` : `${phaseTxt}, pero ninguna moneda grande está ahora en la parte baja de un rango`) + fundingNote);
}

/**
 * AVALANCHA: escaneo de cada hora (la vigilancia de los stops es la del ENJAMBRE). Regla en ./avalancha.ts, la misma
 * que simula el laboratorio. En cualquier fase del mercado.
 */
async function reboteScan(
  def: KamikazeDef,
  state: Awaited<ReturnType<typeof accountState>>,
  market: Ticker[],
  actions: string[],
  note: (text: string | null) => Promise<unknown>,
) {
  const open = state.positions.filter((p) => p.status === "abierta" || p.status === "pendiente");
  let free = (def.slots ?? 10) - open.length;
  if (free <= 0) return void (await note(null));
  const held = new Set(open.map((p) => p.symbol.replace(/-EUR$/, "")));
  // Pausa por moneda: no vuelve a una en la que acaba de cerrar un corto.
  const recent = await prisma.trading_positions.findMany({
    where: { account_id: state.account.id, status: "cerrada", updated_at: { gte: new Date(Date.now() - REBOTE.cooldownHours * HOUR) } },
    select: { symbol: true },
  });
  const cooling = new Set(recent.map((p) => p.symbol.replace(/-EUR$/, "")));
  const pool = market
    .filter((t) => def.coins?.includes(t.base) && !held.has(t.base) && !cooling.has(t.base) && t.price > 0)
    .filter((t, i, all) => all.findIndex((x) => x.base === t.base) === i)
    .sort((a, b) => b.volume24h - a.volume24h);
  const entered: string[] = [];
  for (const t of pool) {
    if (free <= 0) break;
    // 20 días de velas de 1 h ya cerradas (la de ahora, sin terminar, fuera).
    const bars = (await hourlyN(t.pair, REBOTE.maPeriod + 2).catch(() => [])).slice(0, -1);
    const r = bounceShortIdea(bars);
    if (!r) continue;
    const px = (await priceEur(t.pair).catch(() => null)) ?? null;
    // Si desde el cierre de la hora ya ha vuelto por encima del stop, el rebote sigue: no entra.
    if (!px || px >= r.stop) continue;
    const st = await accountState(WS, def.key);
    const budget = Math.min(st.summary.available, st.summary.equity * ((def.sizeOfEquityPct ?? 10) / 100));
    if (budget < 10) break;
    const symbol = `${t.base}-EUR`;
    const quantity = allInQuantity(budget * (def.leverage ?? 1), px, costOf(st.account));
    const inst = await prisma.market_instruments.findUnique({ where: { symbol }, select: { id: true } });
    if (inst) await setLive(inst.id, px);
    try {
      await placeOrder(
        WS,
        null,
        {
          symbol,
          direction: "short",
          quantity,
          stop: r.stop,
          target: px * 0.5,
          execution: "now",
          maxHoldDays: null,
          notes: `${def.name}: ${t.base} rebota un ${r.bouncePct.toFixed(1).replace(".", ",")} % dentro de su caída (por debajo de su media de 20 días) y se gira. Corto${(def.leverage ?? 1) > 1 ? ` x${def.leverage}` : ""} con el stop justo encima del rebote, que baja detrás del precio.`,
          source: "agente",
          // Distancia del stop que baja detrás del precio: el riesgo inicial (la lee la vigilancia).
          signalKey: `rebote:${t.base}:${r.risk.toPrecision(6)}:${Date.now()}`,
          features: {
            engine: def.engine,
            leverage: def.leverage ?? 1,
            bouncePct: r.bouncePct,
            btcCh24hLive: await btcChange24h(),
            stopPct: ((r.stop - px) / px) * 100,
            coinCh24h: t.ch24h,
            coinVolume24h: t.volume24h,
            batchIndex: entered.length,
          },
        },
        def.key,
      );
      entered.push(t.base);
      free--;
    } catch (e) {
      actions.push(`${t.base}: no pudo abrir (${e instanceof Error ? e.message.slice(0, 100) : "error"})`);
    }
  }
  if (entered.length) actions.push(`Entró en corto en ${entered.join(", ")}`);
  await note(entered.length ? `Abre cortos en ${entered.join(", ")}` : "En defensa, pero ninguna moneda grande está ahora girándose tras un rebote");
}

async function crashScan(
  def: KamikazeDef,
  state: Awaited<ReturnType<typeof accountState>>,
  market: Ticker[],
  rules: Map<string, unknown>,
  actions: string[],
  note: (text: string | null) => Promise<unknown>,
) {
  const btc = market.filter((t) => t.base === "BTC").sort((a, b) => b.volume24h - a.volume24h)[0];
  const btc24 = btc ? btc.ch24h : null;
  if (btc24 === null || btc24 > -AVALANCHA.btcDropPct) {
    await note(`Bitcoin ${btc24 === null ? "sin datos" : `${btc24 >= 0 ? "+" : ""}${btc24.toFixed(1).replace(".", ",")} % en 24 h`}: no hay caída del mercado`);
    return;
  }
  const open = state.positions.filter((p) => p.status === "abierta" || p.status === "pendiente");
  let free = (def.slots ?? 10) - open.length;
  if (free <= 0) return void (await note(null));
  const held = new Set(open.map((p) => p.symbol.replace(/-EUR$/, "")));
  // Pausa por moneda: no vuelve a una en la que acaba de cerrar un corto.
  const recent = await prisma.trading_positions.findMany({
    where: { account_id: state.account.id, status: "cerrada", updated_at: { gte: new Date(Date.now() - AVALANCHA.cooldownHours * HOUR) } },
    select: { symbol: true },
  });
  const cooling = new Set(recent.map((p) => p.symbol.replace(/-EUR$/, "")));
  const pool = market
    .filter((t) => def.coins?.includes(t.base) && !held.has(t.base) && !cooling.has(t.base) && t.price > 0)
    .filter((t, i, all) => all.findIndex((x) => x.base === t.base) === i)
    .sort((a, b) => b.volume24h - a.volume24h);
  const entered: string[] = [];
  for (const t of pool) {
    if (free <= 0) break;
    // Las 25 velas de 1 h ya cerradas (la de ahora, sin terminar, fuera).
    const bars = (await hourly(t.pair).catch(() => [])).slice(-26, -1);
    const r = crashIdea(bars, btc24);
    if (!r) continue;
    const px = (await priceEur(t.pair).catch(() => null)) ?? null;
    // Si desde el cierre de la hora ya ha rebotado por encima del stop, la caída se ha frenado.
    if (!px || px >= r.stop) continue;
    const st = await accountState(WS, def.key);
    const budget = Math.min(st.summary.available, st.summary.equity * ((def.sizeOfEquityPct ?? 10) / 100));
    if (budget < 10) break;
    const symbol = `${t.base}-EUR`;
    const quantity = allInQuantity(budget * (def.leverage ?? 1), px, costOf(st.account));
    const inst = await prisma.market_instruments.findUnique({ where: { symbol }, select: { id: true } });
    if (inst) await setLive(inst.id, px);
    try {
      await placeOrder(
        WS,
        null,
        {
          symbol,
          direction: "short",
          quantity,
          stop: r.stop,
          target: px * 0.5,
          execution: "now",
          maxHoldDays: null,
          notes: `${def.name}: ${t.base} cae un ${r.dropPct.toFixed(1).replace(".", ",")} % en 24 h y marca mínimo nuevo, con Bitcoin ${btc24.toFixed(1).replace(".", ",")} %. Corto${(def.leverage ?? 1) > 1 ? ` x${def.leverage}` : ""} con stop que baja detrás del precio.`,
          source: "agente",
          // Distancia del stop que baja detrás del precio (la lee la vigilancia).
          signalKey: `avalancha:${t.base}:${r.trail.toPrecision(6)}:${Date.now()}`,
          features: {
            engine: def.engine,
            leverage: def.leverage ?? 1,
            dropPct: r.dropPct,
            btc24h: btc24,
            stopPct: ((r.stop - px) / px) * 100,
            coinCh24h: t.ch24h,
            coinVolume24h: t.volume24h,
            batchIndex: entered.length,
          },
        },
        def.key,
      );
      entered.push(t.base);
      free--;
    } catch (e) {
      actions.push(`${t.base}: no pudo abrir (${e instanceof Error ? e.message.slice(0, 100) : "error"})`);
    }
  }
  if (entered.length) actions.push(`Entró en corto en ${entered.join(", ")}`);
  await note(entered.length ? `Abre cortos en ${entered.join(", ")}` : `Bitcoin ${btc24.toFixed(1).replace(".", ",")} % en 24 h, pero ninguna moneda grande está ahora en plena caída`);
}

/** signal_key de las posiciones del agente, por id. */
async function signalKeys(accountId: string) {
  const rows = await prisma.trading_positions.findMany({ where: { account_id: accountId, status: { in: ["abierta", "pendiente"] } }, select: { id: true, signal_key: true } });
  return new Map<string, string>(rows.map((r: { id: string; signal_key: string | null }) => [r.id, r.signal_key ?? ""]));
}

/** Tipo de cada idea de FARO, por id. */
async function ideaKinds(ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await prisma.trading_faro_ideas.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, kind: true } });
  return new Map<string, string>(rows.map((r: { id: string; kind: string }) => [r.id, r.kind]));
}

/** Tipos que se apagan solos: con al menos 50 ideas cerradas, sus últimas 50 pierden de media. */
async function kindsOff(): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ kind: string; n: bigint; avg: number | null }[]>(Prisma.sql`
    SELECT kind, count(*) AS n, avg(result_pct) AS avg FROM (
      SELECT kind, result_pct, row_number() OVER (PARTITION BY kind ORDER BY resolved_at DESC) AS rn
      FROM public.trading_faro_ideas WHERE status IN ('acierto','fallo','caducada') AND result_pct IS NOT NULL
    ) t WHERE rn <= ${SHUTOFF_MIN_IDEAS} GROUP BY kind`).catch(() => []);
  return rows.filter((r) => Number(r.n) >= SHUTOFF_MIN_IDEAS && (r.avg ?? 0) < 0).map((r) => r.kind);
}

/**
 * Refuerzo: compra lo mismo otra vez (como mucho lo de la primera compra) y sube el stop de las dos para
 * que, si salta, no pierda más de lo que arriesgaba al principio. Nunca para promediar a la baja.
 */
async function reinforce(def: KamikazeDef, accountId: string, pos: { id: string; symbol: string; quantity: number; entryPrice: number | null; stop: number; initialStop: number; target: number }, price: number, key: string | null) {
  if (!key) return null;
  const extraKey = `${key}${REFUERZO_TAG}`;
  if (await prisma.trading_positions.findFirst({ where: { account_id: accountId, signal_key: extraKey } })) return null;
  const state = await accountState(WS, def.key);
  const entry = pos.entryPrice ?? price;
  const q2 = Math.min(pos.quantity, (state.summary.available * 0.98) / price);
  if (!(q2 * price >= 10)) return null;
  const stop = refuerzoStop({ q1: pos.quantity, entry, stop: pos.initialStop, q2, price });
  if (stop === null) return null;
  await placeOrder(
    WS,
    null,
    { symbol: pos.symbol, direction: "long", quantity: q2, stop, target: pos.target, execution: "now", maxHoldDays: null, notes: `${def.name} refuerza: la idea se ha confirmado pronto`, source: "agente", signalKey: extraKey },
    def.key,
  );
  await prisma.trading_positions.update({ where: { id: pos.id }, data: { stop: Math.max(stop, pos.stop), updated_at: new Date() } });
  return `Refuerza ${pos.symbol.replace(/-EUR$/, "")} (stop a ${stop.toPrecision(5)})`;
}

// ---------------------------------------------------------------------------
// Tomar una idea de FARO
// ---------------------------------------------------------------------------
type Pick = { idea: BoardIdea & { symbol: string; rationale: string; runId: string | null }; price: number; stop: number; target: number };

async function takeIdea(def: KamikazeDef, round: trading_kamikaze_rounds, pick: Pick, slots: number) {
  const state = await accountState(WS, def.key);
  const { idea } = pick;
  const px = (await priceEur(idea.pair)) ?? pick.price;
  const inst = await prisma.market_instruments.findUnique({ where: { symbol: idea.symbol }, select: { id: true } });
  if (inst) await setLive(inst.id, px);
  // Salida «de ruido»: objetivo +3 % y stop cercano, en vez de los niveles de la idea.
  if (def.exitMode === "noise") Object.assign(pick, noiseLevels(px, pick.idea.invalidation));
  // Por operación: según su riesgo (lo que pierde si salta el stop), un % fijo o su capital ÷ operaciones.
  const budget = positionBudget({
    equity: state.summary.equity,
    available: state.summary.available,
    capital: def.capital,
    slots,
    price: px,
    stop: pick.stop,
    riskPct: def.riskPct,
    sizeOfEquityPct: def.sizeOfEquityPct,
  });
  if (budget < 10) return `No entra en ${idea.symbol.replace(/-EUR$/, "")}: le quedan menos de 10 € para esta operación`;
  const quantity = allInQuantity(budget, px, costOf(state.account));
  // «Corre»: sin objetivo de venta real y con stop que sube con el precio. Con `targetFraction`, vende antes.
  const target =
    def.exitMode === "trail"
      ? Math.max(pick.target, px * 10)
      : def.targetFraction
        ? px + Math.max(0, pick.target - px) * def.targetFraction
        : pick.target;
  const view = await lastMarketView();
  const run = await prisma.trading_committee_runs.create({
    data: { workspace_id: WS, agent: def.key, as_of: dayDate(madridDay()), status: "ok", market_view: view?.marketView ?? null, context: { faro: idea.id } as Prisma.InputJsonValue },
  });
  let status = "ejecutada";
  let rejection: string | null = null;
  let positionId: string | null = null;
  try {
    const placed = await placeOrder(
      WS,
      null,
      {
        symbol: idea.symbol,
        direction: "long",
        quantity,
        stop: pick.stop,
        target,
        execution: "now",
        maxHoldDays: null,
        notes: `${def.name} toma una idea de ${idea.kind}: ${idea.rationale}`,
        source: "agente",
        signalKey: `faro:${idea.id}:${def.key}:${round.id}`,
        // El contexto completo de la idea ya está en trading_faro_ideas/controls (features): aquí solo cómo entró.
        features: { engine: "faro", faroIdeaId: idea.id, kind: idea.kind, chasePct: pick.price > 0 ? (px / pick.price - 1) * 100 : null, stopPct: ((pick.stop - px) / px) * 100 },
      },
      def.key,
    );
    positionId = placed.id;
    await prisma.trading_kamikaze_rounds.update({ where: { id: round.id }, data: { last_decision_at: new Date(), last_decision_price: px } });
  } catch (e) {
    status = "descartada";
    rejection = `No se pudo ejecutar: ${e instanceof Error ? e.message.slice(0, 200) : "error"}`;
  }
  await prisma.trading_proposals.create({
    data: {
      run_id: run.id,
      workspace_id: WS,
      agent: def.key,
      symbol: idea.symbol,
      name: idea.symbol.replace(/-EUR$/, ""),
      market: "crypto",
      action: "comprar",
      conviction: idea.conviction,
      horizon_days: 1,
      price: px,
      stop: pick.stop,
      target,
      quantity,
      rationale: idea.rationale,
      risks: null,
      status,
      rejection,
      position_id: positionId,
      decided_at: new Date(),
    },
  });
  return rejection ? `No pudo entrar en ${idea.symbol}: ${rejection}` : `Entró en ${idea.symbol.replace(/-EUR$/, "")} (idea de ${idea.kind})`;
}

// ---------------------------------------------------------------------------
// Para la interfaz y las acciones manuales
// ---------------------------------------------------------------------------
export async function kamikazeView(key: string) {
  const def = kamikazeByKey(key);
  if (!def) return null;
  const row = await prisma.trading_kamikaze_rounds.findFirst({ where: { agent: key, status: "en_curso" } });
  return {
    style: def.style,
    capital: def.capital,
    slots: def.slots ?? 1,
    /** No vende en un objetivo: el stop va siguiendo al precio (el «objetivo» guardado es solo un tope técnico). */
    noTarget: def.engine === "enjambre-corto" || def.engine === "avalancha" || def.engine === "rebote" || def.engine === "tramos",
    /** Qué está haciendo ahora (o por qué no entra) y si está en pausa tras una pérdida. */
    note: row?.last_note ?? null,
    noteAt: row?.last_note_at?.toISOString() ?? null,
    cooldownUntil: row?.cooldown_until?.toISOString() ?? null,
  };
}

/** «Reunir ahora» de un kamikaze: análisis de FARO ya y, si hay idea de su estilo, entra. */
export async function runKamikazeNow(key: string) {
  const r = await kamikazeTick({ force: key });
  const a = r.agents.find((x) => x.key === key);
  return { id: key, auto: (a?.actions ?? []).map((detail) => ({ symbol: key, ok: !detail.startsWith("error") && !detail.startsWith("IA:"), detail })) };
}

/** Reinicia un kamikaze: borra sus rondas y su cartera; la siguiente revisión empieza la ronda 1. */
export async function resetKamikaze(key: string) {
  const def = kamikazeByKey(key);
  if (!def) throw new Error("Agente desconocido");
  const account = await ensureKamikaze(def);
  await prisma.$transaction([
    prisma.trading_positions.deleteMany({ where: { account_id: account.id } }),
    prisma.trading_transactions.deleteMany({ where: { account_id: account.id } }),
    prisma.trading_equity.deleteMany({ where: { account_id: account.id } }),
    prisma.trading_kamikaze_rounds.deleteMany({ where: { agent: key } }),
    prisma.trading_accounts.update({ where: { id: account.id }, data: { cash: def.capital, initial_capital: def.capital, ...def.settings, created_at: new Date(), updated_at: new Date() } }),
  ]);
}


