// lib/trading/wallets.ts
// Tu dinero real: saldo de cada exchange/bróker conectado y, del que usa la cartera de Trading,
// el resultado de las copias de agentes en real. Solo lectura.
import "server-only";
import { eurUsd } from "./market-data";
import { prisma } from "@/lib/prisma";
import * as brokers from "@/lib/brokers/gateway";
import { brokerRegistry } from "@/lib/brokers/providers";
import type { BrokerActor } from "@/lib/brokers/types";
import { referencePrice } from "./kamikaze/market";
import { legResult } from "./mirror/logic";
import { madridDay } from "./accounts";
import { dayDate, dayKey } from "./sync";
import { agentByKey, ARCHIVED_AGENTS } from "./agents/roster";
import { chipByKey } from "./chip/roster";
import { ARCHIVED_KAMIKAZES, kamikazeByKey } from "./kamikaze/roster";

/** Los saldos se piden como mucho una vez por minuto (el panel lateral se refresca solo). */
const TTL_MS = 60_000;
const cache = new Map<string, { at: number; value: { total: number; cash: number; currency: string; hasOpenPositions: boolean | null } }>();

async function balance(actor: BrokerActor, connectionId: string, operating: boolean) {
  const key = `${connectionId}:${operating}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const accounts = await brokers.getAccounts(actor, connectionId);
  const a = accounts[0];
  // Posiciones abiertas en el exchange (con cualquier permiso): es lo que pinta el punto verde/amarillo del panel.
  const hasOpenPositions = await brokers.getPositions(actor, connectionId)
    .then((positions) => positions.some((position) => position.quantity !== 0), () => null);
  // Saldos en dólares (Kraken sin euros en la cartera): se pasan a euros para que cuenten en Mi cartera.
  let rate = 1;
  let currency = a?.currency ?? "EUR";
  if (currency === "USD") {
    const c = await eurUsd(1).catch(() => []);
    const last = c[c.length - 1]?.c;
    if (last && last > 0) {
      rate = last;
      currency = "EUR";
    }
  }
  const value = { total: (a?.totalValue ?? 0) / rate, cash: (a?.cashAvailable ?? 0) / rate, currency, hasOpenPositions };
  cache.set(key, { at: Date.now(), value });
  return value;
}

/** Resultado de las copias en dinero real: lo cerrado más lo abierto a precio de ahora. */
async function copiesResult(workspaceId: string) {
  const mirrors = await prisma.trading_mirrors.findMany({
    where: { workspace_id: workspaceId, mode: "real" },
    include: { legs: { where: { mode: "real" } } },
  });
  if (!mirrors.length) return null;
  let realized = 0;
  let unrealized = 0;
  for (const m of mirrors)
    for (const l of m.legs) {
      if (l.result !== null && l.status === "cerrada") realized += l.result;
      else if (l.status === "abierta" && l.quantity && l.entry_price) {
        const price = await referencePrice(l.symbol).catch(() => null);
        if (price) unrealized += legResult(l.quantity, l.entry_price, price);
      }
    }
  const budget = mirrors.filter((m) => m.active).reduce((s, m) => s + m.budget, 0);
  const result = realized + unrealized;
  return { result, pct: budget > 0 ? (result / budget) * 100 : null, budget, copies: mirrors.filter((m) => m.active).length };
}

export async function getWallets(actor: Extract<BrokerActor, { kind: "user" }>, includeHistory = false) {
  const { connections } = await brokers.listIntegrations(actor);
  const live = connections.filter((c) => c.status !== "disconnected");
  const items = await Promise.all(
    live.map(async (c) => {
      const info = brokerRegistry.list().find((p) => p.id === c.provider);
      const base = {
        id: c.id,
        provider: c.provider,
        name: info?.name ?? c.provider,
        logo: info?.logo ?? null,
        environment: c.environment,
        usedByTrading: c.usedByTrading,
        operating: c.usedByTrading && c.permissions.includes("auto"),
      };
      try {
        const b = await balance(actor, c.id, base.operating);
        // Foto del día para la gráfica de Mi cartera (la última del día se queda).
        if (c.environment === "real" && b.total > 0)
          await prisma.trading_wallet_snapshots
            .upsert({
              where: { connection_id_day: { connection_id: c.id, day: dayDate(madridDay()) } },
              create: { connection_id: c.id, workspace_id: actor.workspaceId, day: dayDate(madridDay()), total: b.total, currency: b.currency },
              update: { total: b.total, currency: b.currency, updated_at: new Date() },
            })
            .catch(() => undefined);
        // Las copias reales de los agentes van a Kraken Futures: si hay alguna abierta, esa conexión está operando
        // aunque el exchange no haya devuelto sus posiciones.
        const copiesOpen = c.provider === "kraken" && c.environment === "real" && b.hasOpenPositions !== true
          ? (await prisma.trading_mirror_legs.count({ where: { mode: "real", status: "abierta", mirror: { workspace_id: actor.workspaceId } } }).catch(() => 0)) > 0
          : false;
        return { ...base, ...b, hasOpenPositions: copiesOpen ? true : b.hasOpenPositions, error: null as string | null, copies: c.usedByTrading ? await copiesResult(actor.workspaceId) : null };
      } catch (e) {
        return { ...base, total: null, cash: null, currency: c.currency ?? "EUR", error: e instanceof Error ? e.message : "No se pudo leer el saldo", hasOpenPositions: null, copies: null };
      }
    }),
  );
  // Primero el que opera, luego los reales y al final las demos.
  items.sort((a, b) => Number(b.operating) - Number(a.operating) || Number(b.environment === "real") - Number(a.environment === "real"));
  const realEur = items.filter((i) => i.environment === "real" && i.currency === "EUR");
  const total = realEur.reduce((s, i) => s + (i.total ?? 0), 0);

  // Solo una lectura válida y completa se guarda: una conexión fallida no debe verse como
  // una caída artificial de patrimonio. El muestreo es idempotente por franja de 5 min.
  const samplingNow = Date.now();
  const bucket = new Date(Math.floor(samplingNow / (5 * 60_000)) * (5 * 60_000));
  if (realEur.length > 0 && realEur.every((i) => i.total !== null && Number.isFinite(i.total))) {
    await prisma.trading_wallet_intraday.upsert({
      where: {
        user_id_workspace_id_sampled_at: {
          user_id: actor.userId,
          workspace_id: actor.workspaceId,
          sampled_at: bucket,
        },
      },
      create: { user_id: actor.userId, workspace_id: actor.workspaceId, sampled_at: bucket, total },
      update: { total },
    }).catch((e) => console.error("[trading] No se pudo guardar el saldo intradía", e));
    // Retención acotada (7 días) para que la tabla no crezca indefinidamente.
    if (bucket.getUTCMinutes() === 0)
      await prisma.trading_wallet_intraday.deleteMany({
        where: {
          user_id: actor.userId,
          workspace_id: actor.workspaceId,
          sampled_at: { lt: new Date(samplingNow - 7 * 86_400_000) },
        },
      }).catch((e) => console.error("[trading] No se pudo limpiar el historial intradía", e));
  }
  // El panel lateral pide solo saldos; el histórico (hasta ~2.000 puntos) lo solicita Mi cartera.
  const history = includeHistory
    ? await prisma.trading_wallet_intraday.findMany({
        where: { user_id: actor.userId, workspace_id: actor.workspaceId, sampled_at: { gte: new Date(samplingNow - 7 * 86_400_000) } },
        orderBy: { sampled_at: "asc" },
        select: { sampled_at: true, total: true },
      }).then((points) => points.map((p) => ({ day: p.sampled_at.toISOString(), equity: p.total })))
        .catch(() => [] as { day: string; equity: number }[]) // Migración aún no aplicada: no bloquear la cartera.
    : [] as { day: string; equity: number }[];

  return { total, items, history };
}


const isActiveAgent = (key: string) => !ARCHIVED_AGENTS.has(key) && !ARCHIVED_KAMIKAZES.has(key);

/** Agentes del usuario (como mucho MAX_OWN) y la evolución de su dinero real. */
export const MAX_OWN = 3;

export async function myAgents(workspaceId: string) {
  const [owned, snaps] = await Promise.all([
    prisma.trading_user_agents.findMany({ where: { workspace_id: workspaceId }, orderBy: { created_at: "asc" } }),
    prisma.trading_wallet_snapshots.findMany({ where: { workspace_id: workspaceId, currency: "EUR" }, orderBy: { day: "asc" } }),
  ]);
  // Suma por día de todos los exchanges (cada uno arrastra su último valor).
  const last = new Map<string, number>();
  const byDay = new Map<string, number>();
  for (const s of snaps) {
    last.set(s.connection_id, s.total);
    byDay.set(dayKey(s.day), [...last.values()].reduce((a, b) => a + b, 0));
  }
  return {
    // Los archivados ya no cuentan ni se enseñan (su historial sigue en la base de datos).
    owned: owned.map((o) => o.agent).filter(isActiveAgent),
    max: MAX_OWN,
    history: [...byDay.entries()].map(([day, equity]) => ({ day, equity })),
  };
}

/** Añade un agente del catálogo a «Tus agentes» (como mucho MAX_OWN). */
export async function addMyAgent(workspaceId: string, key: unknown) {
  const agent = String(key ?? "");
  if (!(agentByKey(agent) || kamikazeByKey(agent) || chipByKey(agent))) throw new Error("Ese agente no existe");
  if (!isActiveAgent(agent)) throw new Error("Ese agente está archivado");
  const owned = (await prisma.trading_user_agents.findMany({ where: { workspace_id: workspaceId }, select: { agent: true } })).filter((o) => isActiveAgent(o.agent));
  if (owned.some((o) => o.agent === agent)) return { ok: true };
  if (owned.length >= MAX_OWN) throw new Error(`Ya tienes ${MAX_OWN} agentes: quita uno para dejar hueco`);
  await prisma.trading_user_agents.create({ data: { workspace_id: workspaceId, agent } });
  return { ok: true };
}

/** Quita un agente de «Tus agentes» para dejar hueco. Solo si no tiene dinero tuyo trabajando. */
export async function removeMyAgent(workspaceId: string, key: unknown) {
  const agent = String(key ?? "");
  const mirror = await prisma.trading_mirrors.findFirst({ where: { workspace_id: workspaceId, agent, active: true }, select: { id: true } });
  if (mirror) throw new Error("Tiene dinero tuyo: despídelo primero desde «Gestionar»");
  await prisma.trading_user_agents.deleteMany({ where: { workspace_id: workspaceId, agent } });
  return { ok: true };
}
