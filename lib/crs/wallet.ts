import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { MODEL_PRICES } from "@/lib/ai/usage";

/**
 * Moneda CRS: cada negocio (espacio de trabajo) tiene una cuota mensual (5 € = 500 CRS al mes) y un saldo, que es la
 * suma de sus movimientos. Cada mensaje del asistente cobra lo que ha costado de verdad en OpenAI (sus tokens) con un
 * margen, pasado a CRS: así, cuando un negocio ha gastado sus 5 €, lo que tú has pagado a OpenAI por él es menos de lo
 * que te queda de esos 5 € (después del IVA y la comisión del cobro). Sin cuota activa o sin saldo, el asistente no
 * responde; el resto de la app sigue igual. Mientras no haya pasarela, la cuota se activa a mano (provider «manual»)
 * y se renueva sola cada mes si auto_renew.
 */
export const MONTHLY_CRS = 500;
export const PRICE_EUR = 5;
/** Cambio interno: 1 CRS = 0,01 € de lo que paga el cliente (IVA incluido). */
export const EUR_PER_CRS = 0.01;
/**
 * Lo que de verdad te queda de los 5 €: menos el 21 % de IVA (0,87 €) y la comisión del cobro con tarjeta (~0,35 €)
 * son ~3,78 €. Para que 500 CRS de consumo no cuesten en OpenAI más de eso, cada euro de OpenAI se cobra ×1,35
 * (500 CRS → como mucho 3,70 € en OpenAI). Súbelo para ganar margen.
 */
export const COST_MARGIN = 1.35;
const USD_EUR = 0.92;
/** OpenAI cobra la parte del contexto que ya tenía en caché a una décima parte. */
const CACHED_FACTOR = 0.1;

export type Usage = { model: string; input: number; cachedInput: number; output: number };

/** What the answer cost in OpenAI, in euros (unknown model: priced as the most expensive, so it never costs you). */
export function openAiCostEur(u: Usage): number {
  const p = MODEL_PRICES[u.model] ?? MODEL_PRICES[u.model.replace(/-\d{4}-\d{2}-\d{2}$/, "")] ?? Object.values(MODEL_PRICES).reduce((a, b) => (a.input > b.input ? a : b));
  const cached = Math.min(u.cachedInput, u.input);
  return (((u.input - cached) * p.input + cached * p.input * CACHED_FACTOR + u.output * p.output) / 1_000_000) * USD_EUR;
}

/** The CRS an answer costs: its OpenAI cost with the margin, at least 1. */
export const crsForCost = (eur: number) => Math.max(1, Math.ceil((eur * COST_MARGIN) / EUR_PER_CRS));

export type SubscriptionStatus = "activa" | "pendiente" | "vencida" | "cancelada";
export type Movement = { id: string; delta: number; kind: string; note: string | null; at: string };
export type Wallet = {
  status: SubscriptionStatus; provider: string | null; priceEur: number; monthlyCrs: number; autoRenew: boolean;
  periodEnd: string | null; balance: number; movements: Movement[];
  /** What the last answers cost on average, in CRS (null until there are some). */
  averageMessage: number | null;
};

type SubRow = { status: string; provider: string; price_eur: Prisma.Decimal | number; monthly_crs: number; auto_renew: boolean; period_end: Date | null };

const addMonth = (d: Date) => { const n = new Date(d); n.setMonth(n.getMonth() + 1); return n; };

async function subscription(workspaceId: string): Promise<SubRow | null> {
  const rows = await prisma.$queryRaw<SubRow[]>(Prisma.sql`
    SELECT status, provider, price_eur, monthly_crs, auto_renew, period_end FROM crs_subscriptions WHERE workspace_id = ${workspaceId}::uuid`);
  return rows[0] ?? null;
}

/**
 * A manual subscription that auto-renews gets its new months (and their CRS) when its period has ended; one that does
 * not renew becomes «vencida». Idempotent: the period only moves forward once per month.
 */
async function renew(workspaceId: string, sub: SubRow): Promise<void> {
  if (sub.status !== "activa" || !sub.period_end || sub.period_end > new Date()) return;
  if (!sub.auto_renew || sub.provider !== "manual") {
    await prisma.$executeRaw(Prisma.sql`UPDATE crs_subscriptions SET status = 'vencida', updated_at = now() WHERE workspace_id = ${workspaceId}::uuid AND status = 'activa'`);
    return;
  }
  let end = sub.period_end;
  while (end <= new Date()) {
    const start = end, next = addMonth(end);
    // Only the request that moves the period forward credits the month.
    const moved = await prisma.$executeRaw(Prisma.sql`
      UPDATE crs_subscriptions SET period_start = ${start}, period_end = ${next}, updated_at = now()
      WHERE workspace_id = ${workspaceId}::uuid AND period_end = ${start}`);
    if (moved) await prisma.$executeRaw(Prisma.sql`
      INSERT INTO crs_ledger (workspace_id, delta, kind, note) VALUES (${workspaceId}::uuid, ${sub.monthly_crs}, 'cuota', ${`Cuota de ${start.toLocaleDateString("es-ES", { month: "long", year: "numeric" })}`})`);
    end = next;
  }
}

async function balanceOf(workspaceId: string): Promise<number> {
  const rows = await prisma.$queryRaw<{ balance: bigint | number | null }[]>(Prisma.sql`SELECT coalesce(sum(delta), 0) AS balance FROM crs_ledger WHERE workspace_id = ${workspaceId}::uuid`);
  return Number(rows[0]?.balance ?? 0);
}

export async function getWallet(workspaceId: string): Promise<Wallet> {
  let sub = await subscription(workspaceId);
  if (sub) { await renew(workspaceId, sub); sub = await subscription(workspaceId); }
  const [balance, movements, average] = await Promise.all([
    balanceOf(workspaceId),
    prisma.$queryRaw<{ id: string; delta: number; kind: string; note: string | null; created_at: Date }[]>(Prisma.sql`
      SELECT id::text, delta, kind, note, created_at FROM crs_ledger WHERE workspace_id = ${workspaceId}::uuid ORDER BY created_at DESC LIMIT 30`),
    prisma.$queryRaw<{ avg: number | null }[]>(Prisma.sql`
      SELECT avg(-delta)::float AS avg FROM (SELECT delta FROM crs_ledger WHERE workspace_id = ${workspaceId}::uuid AND kind = 'mensaje' ORDER BY created_at DESC LIMIT 50) m`),
  ]);
  return {
    status: (sub?.status as SubscriptionStatus) ?? "pendiente", provider: sub?.provider ?? null,
    priceEur: Number(sub?.price_eur ?? PRICE_EUR), monthlyCrs: sub?.monthly_crs ?? MONTHLY_CRS, autoRenew: sub?.auto_renew ?? true,
    periodEnd: sub?.period_end?.toISOString() ?? null, balance, averageMessage: average[0]?.avg != null ? Math.round(average[0].avg) : null,
    movements: movements.map(m => ({ id: m.id, delta: m.delta, kind: m.kind, note: m.note, at: m.created_at.toISOString() })),
  };
}

/** Why the assistant cannot answer in this business, in words for the person (null = it can). */
export async function assistantBlock(workspaceId: string): Promise<string | null> {
  const wallet = await getWallet(workspaceId);
  if (wallet.status !== "activa")
    return wallet.status === "vencida"
      ? "La cuota mensual del asistente ha vencido. Renuévala desde el icono de CRS (arriba a la derecha) para seguir usándolo."
      : "Para usar el asistente, este negocio necesita la cuota mensual de 5 €. Actívala desde el icono de CRS (arriba a la derecha).";
  if (wallet.balance <= 0)
    return "Se ha gastado el saldo de CRS de este mes. Recarga desde el icono de CRS (arriba a la derecha) o espera a la próxima cuota.";
  return null;
}

/**
 * One answered message: what it cost in OpenAI (all its calls), with the margin, out of the business's balance. The
 * note keeps the cost, so the movements show what each answer really cost you.
 */
export async function chargeMessage(workspaceId: string, userId: string, title: string, usage: Usage): Promise<number> {
  const eur = openAiCostEur(usage);
  const crs = crsForCost(eur);
  const note = `${title.slice(0, 80)} · OpenAI ${eur.toLocaleString("es-ES", { minimumFractionDigits: 3, maximumFractionDigits: 3 })} €`;
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO crs_ledger (workspace_id, user_id, delta, kind, note) VALUES (${workspaceId}::uuid, ${userId}::uuid, ${-crs}, 'mensaje', ${note})`);
  return crs;
}

/** Turns the monthly subscription on by hand (until there is a payment gateway): one month from now and its CRS. */
export async function activateManually(workspaceId: string, userId: string): Promise<void> {
  const now = new Date(), end = addMonth(now);
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO crs_subscriptions (workspace_id, status, provider, period_start, period_end, updated_at)
    VALUES (${workspaceId}::uuid, 'activa', 'manual', ${now}, ${end}, now())
    ON CONFLICT (workspace_id) DO UPDATE SET status = 'activa', provider = 'manual', period_start = ${now}, period_end = ${end}, updated_at = now()`);
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO crs_ledger (workspace_id, user_id, delta, kind, note) VALUES (${workspaceId}::uuid, ${userId}::uuid, ${MONTHLY_CRS}, 'cuota', 'Cuota activada a mano')`);
}

export async function cancelSubscription(workspaceId: string): Promise<void> {
  await prisma.$executeRaw(Prisma.sql`UPDATE crs_subscriptions SET status = 'cancelada', updated_at = now() WHERE workspace_id = ${workspaceId}::uuid`);
}

/** A manual adjustment of the balance (a recharge paid outside the app, a gift, a correction). */
export async function adjustBalance(workspaceId: string, userId: string, delta: number, note: string): Promise<void> {
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO crs_ledger (workspace_id, user_id, delta, kind, note) VALUES (${workspaceId}::uuid, ${userId}::uuid, ${Math.trunc(delta)}, ${delta > 0 ? "recarga" : "ajuste"}, ${note.slice(0, 120)})`);
}
