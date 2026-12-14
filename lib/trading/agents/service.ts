// lib/trading/agents/service.ts
// Los agentes en marcha: cada uno con su cartera virtual, sus reuniones y su marcador.
import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { accountState, ensureAccount, processAccount, resetAccount, type PositionView } from "../accounts";
import { runCommittee, view as proposalView } from "../committee/service";
import { CRYPTO_BENCHMARK, INDEX_SYMBOL } from "../market-data";
import { dayKey, loadSeries } from "../sync";
import { meetingDue, meetingIntervalMinutes } from "../live-logic";
import { AGENTS, AGENTS_WORKSPACE, agentByKey, copyKey, type AgentDef } from "./roster";
import { isKamikaze, kamikazeByKey, KAMIKAZES, type KamikazeDef } from "../kamikaze/roster";
import { kamikazeView, resetKamikaze, runKamikazeNow } from "../kamikaze/engine";
import { CHIP_AGENTS, chipByKey, isChip, type ChipDef } from "../chip/roster";
import { chipSpec, kamikazeSpec } from "./spec";
import { ensureFresh } from "./restart";
import { btcReferences } from "./references";
import { chipModeOf, resetChip, runChipNow } from "../chip/engine";
import { agentVenues } from "./venues";

const WS = AGENTS_WORKSPACE;

type AnyDef = AgentDef | KamikazeDef | ChipDef;
/** Todos los agentes en activo. Todos toman de la misma carta (ideas de FARO y escáner, más el contexto). */
const CATALOG: AnyDef[] = [...AGENTS, ...CHIP_AGENTS, ...KAMIKAZES];

/** Ficha estándar (null solo para los antiguos del comité, que ya no están en activo). */
function specOf(key: string) {
  const k = kamikazeByKey(key);
  if (k) return kamikazeSpec(k);
  const c = chipByKey(key);
  if (c) return chipSpec(c);
  return null;
}

/** Los agentes en activo empiezan de cero si cambió su capital (agents/restart); los demás, tal cual. */
async function ensureAgent(a: AnyDef) {
  const d = { name: a.name, capital: a.capital, settings: a.settings };
  return isKamikaze(a.key) || isChip(a.key) ? ensureFresh(a.key, d) : ensureAccount(WS, a.key, d);
}

/** Rentabilidad de un índice desde un día (para comparar). */
function changeSince(candles: { t: number; c: number }[], since: number) {
  if (!candles.length) return null;
  const start = candles.find((c) => c.t >= since) ?? null;
  const last = candles[candles.length - 1];
  if (!start || start === last) return 0;
  return ((last.c - start.c) / start.c) * 100;
}

/** Los agentes son iguales para todos; `workspaceId` solo sirve para saber a cuáles copias tú. */
export async function getAgents(workspaceId?: string) {
  const accounts = await Promise.all(CATALOG.map((a) => ensureAgent(a)));
  const copies = workspaceId
    ? await prisma.trading_accounts.findMany({ where: { workspace_id: workspaceId, agent: { in: [...AGENTS, ...CHIP_AGENTS].map((a) => copyKey(a.key)) }, copy_weight_pct: { not: null } } })
    : [];
  // Tus copias: la virtual (subcartera con su peso) y la de dinero real/ensayo en tu exchange.
  const copyReturns = new Map<string, number>(
    await Promise.all(copies.map(async (c) => [c.agent, (await accountState(c.workspace_id, c.agent)).summary.returnPct] as const)),
  );
  const mirrors = workspaceId
    ? await prisma.trading_mirrors.findMany({ where: { workspace_id: workspaceId, active: true }, include: { legs: { select: { result: true, status: true } } } })
    : [];
  const owned = new Set(
    workspaceId ? (await prisma.trading_user_agents.findMany({ where: { workspace_id: workspaceId }, select: { agent: true } })).map((o) => o.agent) : [],
  );
  // Qué opera cada uno y dónde se le puede copiar (sobre su universo; listas públicas guardadas unas horas).
  const venues = await agentVenues(CATALOG.map((a) => a.key));
  const started = Math.min(...accounts.map((a) => a.created_at.getTime()));
  const benchInst = await prisma.market_instruments.findMany({ where: { symbol: { in: [INDEX_SYMBOL, CRYPTO_BENCHMARK] } } });
  const benchSeries = await loadSeries(benchInst.map((i) => i.id), new Date(started - 5 * 86_400_000));
  const bench = (s: string) => {
    const i = benchInst.find((x) => x.symbol === s);
    return i ? benchSeries.get(i.id) ?? [] : [];
  };

  const agents = await Promise.all(
    CATALOG.map(async (def, k) => {
      const account = accounts[k];
      const kamikaze = isKamikaze(def.key) ? await kamikazeView(def.key) : null;
      const [state, equity, runs, proposals] = await Promise.all([
        accountState(WS, def.key),
        prisma.trading_equity.findMany({ where: { account_id: account.id }, orderBy: { day: "asc" }, take: 1000 }),
        prisma.trading_committee_runs.findMany({ where: { workspace_id: WS, agent: def.key }, orderBy: { created_at: "desc" }, take: 1 }),
        prisma.trading_proposals.findMany({ where: { workspace_id: WS, agent: def.key }, orderBy: { created_at: "desc" }, take: 40 }),
      ]);
      const last = runs[0] ?? null;
      const since = account.created_at.getTime();
      return {
        kind: (kamikaze ? "kamikaze" : isChip(def.key) ? "chip" : "agente") as "kamikaze" | "agente" | "chip",
        /** Ficha estándar: de dónde saca las ideas, cuáles coge, cuánto pone y cuándo sale. */
        spec: specOf(def.key),
        /** Agentes de dos modos: si están en ataque o en defensa, y por qué. */
        chip: isChip(def.key) && last ? chipModeOf(last.context) : null,
        kamikaze,
        key: def.key,
        name: def.name,
        /** De prueba (solo para el admin): marcado así en su definición. Los que aún no operan también se ven ahí. */
        // true: de prueba; false: público aunque aún no haya operado; null: público en cuanto opere.
        testing: "testing" in def && typeof def.testing === "boolean" ? def.testing : null,
        profile: def.profile as AnyDef["profile"],
        tagline: def.tagline,
        color: def.color,
        /** Crypto, valores o los dos, y los exchanges donde se le puede copiar (null si no se pudo saber). */
        venues: venues?.get(def.key) ?? null,
        rules: def.rules,
        settings: {
          riskPerTradePct: def.settings.risk_per_trade_pct,
          maxPositionPct: def.settings.max_position_pct,
          maxOpenPositions: def.settings.max_open_positions,
        },
        startedAt: account.created_at.toISOString(),
        /** Es uno de tus agentes (los que mueven tu dinero real). */
        mine: owned.has(def.key),
        copyWeightPct: copies.find((c) => c.agent === copyKey(def.key))?.copy_weight_pct ?? null,
        /** Rentabilidad de tu copia virtual desde que la empezaste. */
        copyReturnPct: copyReturns.get(copyKey(def.key)) ?? null,
        /** Tu copia en el exchange (ensayo o dinero real): presupuesto y resultado cerrado. */
        mirror: (() => {
          const m = mirrors.find((x) => x.agent === def.key);
          if (!m) return null;
          const result = m.legs.reduce((s, l) => s + (l.status === "cerrada" ? l.result ?? 0 : 0), 0);
          return { mode: m.mode as "ensayo" | "real", budget: m.budget, result, resultPct: m.budget > 0 ? (result / m.budget) * 100 : 0, since: m.started_at.toISOString() };
        })(),
        /** Fecha de la última operación ejecutada, no de la última reunión del agente. */
        lastMovementAt: [
          ...proposals.filter((p) => p.status === "ejecutada").map((p) => p.created_at.toISOString()),
          ...state.positions.filter((p) => p.status === "cerrada" && p.exitDay).map((p) => `${p.exitDay}T00:00:00.000Z`),
          ...state.positions.filter((p) => p.entryDay && p.status !== "pendiente").map((p) => `${p.entryDay}T00:00:00.000Z`),
        ].sort().at(-1) ?? null,
        summary: state.summary,
        positions: state.positions.filter((p) => p.status === "abierta" || p.status === "pendiente"),
        closed: state.positions.filter((p) => p.status === "cerrada").slice(0, 20),
        equity: equity.map((e) => ({ day: dayKey(e.day), equity: e.equity })),
        lastRun: last
          ? { id: last.id, at: last.created_at.toISOString(), status: last.status, error: last.error, marketView: last.market_view }
          : null,
        proposals: proposals.map(proposalView),
        benchmark: { ibexPct: changeSince(bench(INDEX_SYMBOL), since), btcPct: changeSince(bench(CRYPTO_BENCHMARK), since) },
      };
    }),
  );
  // Referencias desde el día en que empezaron los agentes en activo (no son agentes: solo para comparar).
  const activeSince = Math.min(...accounts.filter((_, k) => isKamikaze(CATALOG[k].key) || isChip(CATALOG[k].key)).map((a) => a.created_at.getTime()));
  const btcLive = await prisma.market_instruments
    .findFirst({ where: { symbol: CRYPTO_BENCHMARK }, select: { live_price: true } })
    .then((i) => i?.live_price ?? null)
    .catch(() => null);
  const references = Number.isFinite(activeSince) ? btcReferences(bench(CRYPTO_BENCHMARK), activeSince, btcLive) : [];
  return { agents, moves: movesOf(agents), references, referencesSince: Number.isFinite(activeSince) ? new Date(activeSince).toISOString() : null };
}

export type AgentMove = {
  id: string;
  agent: string;
  name: string;
  color: string;
  at: string;
  kind: "compra" | "venta" | "protege" | "stop" | "objetivo" | "tiempo";
  asset: string;
  /** Símbolo del valor (para su icono). */
  symbol: string;
  text: string | null;
  /** Precio de stop propuesto, si se registró. */
  stop: number | null;
  /** Resultado realizado en cierre o resultado actual (latente) de la posición. */
  pnl: number | null;
  pnlType: "realizado" | "latente" | null;
  /** Detalle de la posición (para el panel lateral). */
  detail: {
    status: "abierta" | "pendiente" | "cerrada" | null;
    quantity: number | null;
    entryPrice: number | null;
    entryDay: string | null;
    lastPrice: number | null;
    exitPrice: number | null;
    exitDay: string | null;
    exitReason: string | null;
    stop: number | null;
    target: number | null;
    /** Resultado en % sobre lo invertido. */
    pnlPct: number | null;
    conviction: number | null;
  };
};

type MovePosition = Pick<
  PositionView,
  "id" | "status" | "quantity" | "entryPrice" | "plannedEntry" | "entryDay" | "lastPrice" | "exitPrice" | "exitDay" | "exitReason" | "stop" | "target" | "pnl" | "unrealized"
>;

function detailOf(pos: MovePosition | null | undefined, pnl: number | null, fallback: { price?: number | null; stop?: number | null; target?: number | null; quantity?: number | null; conviction?: number | null } = {}): AgentMove["detail"] {
  const entry = pos?.entryPrice ?? pos?.plannedEntry ?? fallback.price ?? null;
  const qty = pos?.quantity ?? fallback.quantity ?? null;
  const invested = entry !== null && qty ? entry * qty : null;
  return {
    status: pos ? (pos.status === "cerrada" ? "cerrada" : pos.status === "pendiente" ? "pendiente" : "abierta") : null,
    quantity: qty,
    entryPrice: entry,
    entryDay: pos?.entryDay ?? null,
    lastPrice: pos?.lastPrice ?? null,
    exitPrice: pos?.exitPrice ?? null,
    exitDay: pos?.exitDay ?? null,
    exitReason: pos?.exitReason ?? null,
    stop: pos?.stop ?? fallback.stop ?? null,
    target: pos?.target ?? fallback.target ?? null,
    pnlPct: pnl !== null && invested ? (pnl / invested) * 100 : null,
    conviction: fallback.conviction ?? null,
  };
}

/** Últimos movimientos de los agentes: decisiones ejecutadas y cierres por stop, objetivo o tiempo. */
function movesOf(
  agents: {
    key: string;
    name: string;
    color: string;
    proposals: ReturnType<typeof proposalView>[];
    positions: MovePosition[];
    closed: (MovePosition & { name: string; symbol: string })[];
  }[],
): AgentMove[] {
  const out: AgentMove[] = [];
  for (const a of agents) {
    for (const p of a.proposals) {
      if (p.status !== "ejecutada") continue;
      const kind = p.action === "comprar" ? "compra" : p.action === "vender" ? "venta" : p.action === "mantener" ? "protege" : null;
      if (!kind) continue;
      // P/L mostrado con su naturaleza: no atribuir ganancias realizadas a posiciones abiertas.
      const openPosition = p.positionId ? a.positions.find((pos) => pos.id === p.positionId) : null;
      const closedPosition = p.positionId ? a.closed.find((pos) => pos.id === p.positionId) : null;
      const pnl = openPosition?.unrealized ?? closedPosition?.pnl ?? null;
      const pnlType = openPosition?.unrealized != null ? "latente" : closedPosition?.pnl != null ? "realizado" : null;
      out.push({
        id: p.id, agent: a.key, name: a.name, color: a.color, at: p.createdAt, kind,
        asset: p.name, symbol: p.symbol, text: p.rationale, stop: p.stop, pnl, pnlType,
        detail: detailOf(openPosition ?? closedPosition, pnl, { price: p.price, stop: p.stop, target: p.target, quantity: p.quantity, conviction: p.conviction }),
      });
    }
    for (const c of a.closed) {
      const r = (c.exitReason ?? "").toLowerCase();
      const kind = r.includes("stop") || r.includes("break") ? "stop" : r.includes("objetivo") ? "objetivo" : r.includes("tiempo") ? "tiempo" : null;
      if (!kind || !c.exitDay) continue;
      out.push({
        id: c.id, agent: a.key, name: a.name, color: a.color, at: `${c.exitDay}T17:30:00.000Z`,
        kind, asset: c.name, symbol: c.symbol, text: null, stop: null,
        pnl: c.pnl, pnlType: c.pnl === null ? null : "realizado",
        detail: detailOf(c, c.pnl),
      });
    }
  }
  return out.sort((x, y) => y.at.localeCompare(x.at)).slice(0, 20);
}

/** Reunión de un agente: pone al día su cartera, decide y ejecuta. */
export async function runAgent(key: string, userId: string | null) {
  if (isKamikaze(key)) return runKamikazeNow(key);
  if (isChip(key)) return runChipNow(key);
  const def = agentByKey(key);
  if (!def) throw new Error("Agente desconocido");
  const account = await ensureAgent(def);
  await processAccount(account.id);
  return runCommittee(WS, userId, def.key);
}

/** Los agentes son de toda la plataforma: solo los dirige quien la administra (o cualquiera en local). */
export function canDirectAgents(workspaceId: string) {
  if (process.env.NODE_ENV === "development") return true;
  const allowed = (process.env.TRADING_AGENTS_ADMIN_WORKSPACES ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return allowed.includes(workspaceId);
}

/** Vuelve a empezar con el capital inicial y los ajustes de su perfil. */
export async function resetAgent(key: string) {
  if (isKamikaze(key)) return resetKamikaze(key);
  if (isChip(key)) return resetChip(key);
  const def = agentByKey(key);
  if (!def) throw new Error("Agente desconocido");
  const account = await ensureAgent(def);
  await resetAccount(WS, def.capital, def.key);
  await prisma.trading_accounts.update({ where: { id: account.id }, data: { ...def.settings, name: def.name, created_at: new Date(), updated_at: new Date() } });
}

/** Cron: reunión diaria de los tres agentes, en paralelo. */
export async function runAgentsDaily() {
  const runs = await Promise.allSettled(AGENTS.map((a) => runAgent(a.key, null)));
  return {
    results: runs.map((r, k) => ({
      agent: AGENTS[k].key,
      ok: r.status === "fulfilled",
      detail: r.status === "fulfilled" ? `${r.value.auto.filter((x) => x.ok).length} órdenes` : r.reason instanceof Error ? r.reason.message : "error",
    })),
  };
}

// ---------------------------------------------------------------------------
// Reuniones durante el día
// ---------------------------------------------------------------------------
let ticking = false;

/**
 * Si a algún agente le toca reunirse (cada hora con la bolsa abierta, cada 4 h fuera; configurable),
 * reúne al que lleve más tiempo sin hacerlo. Uno por llamada: cada reunión tarda hasta un minuto.
 * Un «turno» en la base de datos impide que dos servidores reúnan al mismo agente a la vez.
 */
export async function maybeRunAgents(userId: string | null = null) {
  if (ticking) return { ran: null as string | null, skipped: "en curso" };
  const interval = meetingIntervalMinutes();
  if (interval <= 0) return { ran: null, skipped: "reuniones durante el día desactivadas" };
  ticking = true;
  try {
    const last = await Promise.all(
      AGENTS.map(async (a) => {
        const run = await prisma.trading_committee_runs.findFirst({ where: { workspace_id: WS, agent: a.key }, orderBy: { created_at: "desc" }, select: { created_at: true } });
        return { key: a.key, at: run?.created_at.getTime() ?? null };
      }),
    );
    const due = last.filter((l) => meetingDue(l.at, interval)).sort((x, y) => (x.at ?? 0) - (y.at ?? 0));
    for (const d of due) {
      const def = agentByKey(d.key)!;
      const account = await ensureAgent(def);
      // Turno de 5 minutos: solo un servidor lo consigue.
      const got = await prisma.$executeRaw(Prisma.sql`UPDATE public.trading_accounts SET meeting_lease_until = now() + interval '5 minutes'
        WHERE id = ${account.id}::uuid AND (meeting_lease_until IS NULL OR meeting_lease_until < now())`);
      if (got !== 1) continue;
      try {
        await runAgent(def.key, userId);
      } finally {
        await prisma.trading_accounts.update({ where: { id: account.id }, data: { meeting_lease_until: null } }).catch(() => undefined);
      }
      return { ran: def.key, skipped: null };
    }
    return { ran: null, skipped: "a ningún agente le toca" };
  } finally {
    ticking = false;
  }
}
