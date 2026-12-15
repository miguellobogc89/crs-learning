import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * Moneda CRS: cada negocio (espacio de trabajo) tiene una cuota mensual (5 € = 500 CRS al mes) y un saldo, que es la
 * suma de sus movimientos. Cada mensaje del asistente cuesta MESSAGE_COST CRS. Sin cuota activa o sin saldo, el
 * asistente no responde; el resto de la app sigue igual. Mientras no haya pasarela, la cuota se activa a mano
 * (provider «manual») y se renueva sola cada mes si auto_renew.
 */
export const MESSAGE_COST = 10;
export const MONTHLY_CRS = 500;
export const PRICE_EUR = 5;
/** Cambio interno provisional para enseñar euros: 1 CRS = 0,01 €. */
export const EUR_PER_CRS = 0.01;

export type SubscriptionStatus = "activa" | "pendiente" | "vencida" | "cancelada";
export type Movement = { id: string; delta: number; kind: string; note: string | null; at: string };
export type Wallet = {
  status: SubscriptionStatus; provider: string | null; priceEur: number; monthlyCrs: number; autoRenew: boolean;
  periodEnd: string | null; balance: number; movements: Movement[]; messageCost: number;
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
  const [balance, movements] = await Promise.all([
    balanceOf(workspaceId),
    prisma.$queryRaw<{ id: string; delta: number; kind: string; note: string | null; created_at: Date }[]>(Prisma.sql`
      SELECT id::text, delta, kind, note, created_at FROM crs_ledger WHERE workspace_id = ${workspaceId}::uuid ORDER BY created_at DESC LIMIT 30`),
  ]);
  return {
    status: (sub?.status as SubscriptionStatus) ?? "pendiente", provider: sub?.provider ?? null,
    priceEur: Number(sub?.price_eur ?? PRICE_EUR), monthlyCrs: sub?.monthly_crs ?? MONTHLY_CRS, autoRenew: sub?.auto_renew ?? true,
    periodEnd: sub?.period_end?.toISOString() ?? null, balance, messageCost: MESSAGE_COST,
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
  if (wallet.balance < MESSAGE_COST)
    return `No queda saldo de CRS para este mes (cada mensaje cuesta ${MESSAGE_COST} CRS). Recarga desde el icono de CRS o espera a la próxima cuota.`;
  return null;
}

/** One answered message: MESSAGE_COST CRS out of the business's balance. */
export async function chargeMessage(workspaceId: string, userId: string, note: string): Promise<void> {
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO crs_ledger (workspace_id, user_id, delta, kind, note) VALUES (${workspaceId}::uuid, ${userId}::uuid, ${-MESSAGE_COST}, 'mensaje', ${note.slice(0, 120)})`);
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
