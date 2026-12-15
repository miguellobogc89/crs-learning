import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { MONTHLY_CRS, PRICE_EUR } from "@/lib/crs/wallet";

/**
 * Pago de la cuota mensual con Stripe (sin SDK: su API REST). El negocio paga en la página de pago de Stripe
 * (Checkout, suscripción mensual de 5 €); Stripe avisa por webhook y cada factura pagada activa la cuota hasta el fin
 * de su periodo y carga 500 CRS. La renovación, los reintentos y la baja los lleva Stripe.
 *
 * Variables en Vercel: STRIPE_SECRET_KEY (sk_…) y STRIPE_WEBHOOK_SECRET (whsec_… del endpoint
 * /api/crs/stripe/webhook, eventos checkout.session.completed, invoice.paid y customer.subscription.deleted).
 */
const API = "https://api.stripe.com/v1";

export const stripeConfigured = () => !!process.env.STRIPE_SECRET_KEY;

/** Stripe's form encoding: nested keys as a[b][c]=v. */
function form(params: Record<string, string | number | undefined>): string {
  return Object.entries(params).filter(([, v]) => v !== undefined).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join("&");
}

async function stripe<T>(path: string, params: Record<string, string | number | undefined>): Promise<T> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("El pago con tarjeta todavía no está configurado.");
  const r = await fetch(`${API}${path}`, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded" }, body: form(params) });
  const json = await r.json() as T & { error?: { message?: string } };
  if (!r.ok) throw new Error(json.error?.message ?? `Stripe respondió ${r.status}`);
  return json;
}

/** The Stripe payment page for the monthly subscription of a business. */
/** Stripe's payment page: the monthly subscription, or (topUp) a one-off payment of the same amount for 500 CRS more. */
export async function checkoutUrl(workspaceId: string, workspaceName: string, email: string | null, origin: string, topUp = false): Promise<string> {
  const session = await stripe<{ url: string }>("/checkout/sessions", {
    mode: topUp ? "payment" : "subscription",
    "line_items[0][quantity]": 1,
    "line_items[0][price_data][currency]": "eur",
    "line_items[0][price_data][unit_amount]": Math.round(PRICE_EUR * 100),
    ...(topUp ? {} : { "line_items[0][price_data][recurring][interval]": "month" }),
    "line_items[0][price_data][product_data][name]": topUp ? `Recarga del asistente Crussader · ${MONTHLY_CRS} CRS` : `Asistente Crussader · ${MONTHLY_CRS} CRS al mes`,
    "line_items[0][price_data][product_data][description]": `${topUp ? "Recarga" : "Cuota"} de ${workspaceName}`.slice(0, 200),
    client_reference_id: workspaceId,
    "metadata[workspace_id]": workspaceId,
    "metadata[kind]": topUp ? "recarga" : "cuota",
    ...(topUp ? {} : { "subscription_data[metadata][workspace_id]": workspaceId }),
    customer_email: email ?? undefined,
    locale: "es",
    success_url: `${origin}/dashboard?crs=pagado`,
    cancel_url: `${origin}/dashboard?crs=cancelado`,
  });
  return session.url;
}

/** Stripe's page where the business changes its card or cancels. */
export async function portalUrl(workspaceId: string, origin: string): Promise<string | null> {
  const rows = await prisma.$queryRaw<{ customer: string | null }[]>(Prisma.sql`SELECT stripe_customer AS customer FROM crs_subscriptions WHERE workspace_id = ${workspaceId}::uuid`);
  const customer = rows[0]?.customer;
  if (!customer) return null;
  const session = await stripe<{ url: string }>("/billing_portal/sessions", { customer, return_url: `${origin}/dashboard` });
  return session.url;
}

/** Checks the Stripe-Signature header (HMAC-SHA256 of "timestamp.payload"), with 5 minutes of tolerance. */
export function verifySignature(payload: string, header: string | null, secret: string, now = Date.now()): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(",").map(p => p.split("=") as [string, string]).filter(p => p.length === 2).map(([k, v]) => [k.trim(), v]));
  const t = Number(parts.t);
  const signatures = header.split(",").filter(p => p.trim().startsWith("v1=")).map(p => p.trim().slice(3));
  if (!t || !signatures.length || Math.abs(now / 1000 - t) > 300) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex"));
  return signatures.some(s => { const b = Buffer.from(s); return b.length === expected.length && timingSafeEqual(b, expected); });
}

type StripeEvent = { id: string; type: string; data: { object: Record<string, unknown> } };
type Obj = Record<string, unknown>;
const get = (o: unknown, ...path: string[]): unknown => path.reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Obj)[k] : undefined), o);
const str = (v: unknown) => (typeof v === "string" && v ? v : null);

async function workspaceForSubscription(subscriptionId: string | null): Promise<string | null> {
  if (!subscriptionId) return null;
  const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT workspace_id::text AS id FROM crs_subscriptions WHERE external_id = ${subscriptionId}`);
  return rows[0]?.id ?? null;
}

/** What each Stripe event does to the business's subscription and balance. Idempotent (an event can arrive twice). */
export async function handleStripeEvent(event: StripeEvent): Promise<string> {
  const o = event.data.object;
  if (event.type === "checkout.session.completed") {
    const workspaceId = str(get(o, "metadata", "workspace_id")) ?? str(o.client_reference_id);
    if (!workspaceId) return "sin negocio";
    // A one-off top-up: its CRS, once per payment.
    if (o.mode === "payment") {
      if (o.payment_status !== "paid") return "recarga sin pagar";
      const note = `Recarga con tarjeta · ${str(o.id)}`;
      const done = await prisma.$queryRaw<{ n: bigint }[]>(Prisma.sql`SELECT count(*) AS n FROM crs_ledger WHERE workspace_id = ${workspaceId}::uuid AND note = ${note}`);
      if (!Number(done[0]?.n ?? 0)) await prisma.$executeRaw(Prisma.sql`INSERT INTO crs_ledger (workspace_id, delta, kind, note) VALUES (${workspaceId}::uuid, ${MONTHLY_CRS}, 'recarga', ${note})`);
      return "recarga";
    }
    await prisma.$executeRaw(Prisma.sql`
      INSERT INTO crs_subscriptions (workspace_id, status, provider, external_id, stripe_customer, updated_at)
      VALUES (${workspaceId}::uuid, 'pendiente', 'stripe', ${str(o.subscription)}, ${str(o.customer)}, now())
      ON CONFLICT (workspace_id) DO UPDATE SET provider = 'stripe', external_id = ${str(o.subscription)}, stripe_customer = ${str(o.customer)}, updated_at = now()`);
    return "suscripción enlazada";
  }
  if (event.type === "invoice.paid") {
    const subscriptionId = str(o.subscription) ?? str(get(o, "parent", "subscription_details", "subscription"));
    const workspaceId = str(get(o, "subscription_details", "metadata", "workspace_id")) ?? str(get(o, "parent", "subscription_details", "metadata", "workspace_id"))
      ?? await workspaceForSubscription(subscriptionId);
    if (!workspaceId) return "sin negocio";
    const invoiceId = str(o.id)!;
    // The paid month: the end of the subscription line's period.
    const end = Number(get(o, "lines", "data", "0", "period", "end") ?? o.period_end);
    const periodEnd = Number.isFinite(end) && end > 0 ? new Date(end * 1000) : new Date(Date.now() + 31 * 86_400_000);
    // Once per invoice: the note carries its id.
    const note = `Cuota pagada con tarjeta · ${invoiceId}`;
    const done = await prisma.$queryRaw<{ n: bigint }[]>(Prisma.sql`SELECT count(*) AS n FROM crs_ledger WHERE workspace_id = ${workspaceId}::uuid AND note = ${note}`);
    await prisma.$executeRaw(Prisma.sql`
      INSERT INTO crs_subscriptions (workspace_id, status, provider, external_id, stripe_customer, period_start, period_end, updated_at)
      VALUES (${workspaceId}::uuid, 'activa', 'stripe', ${subscriptionId}, ${str(o.customer)}, now(), ${periodEnd}, now())
      ON CONFLICT (workspace_id) DO UPDATE SET status = 'activa', provider = 'stripe', external_id = coalesce(${subscriptionId}, crs_subscriptions.external_id),
        stripe_customer = coalesce(${str(o.customer)}, crs_subscriptions.stripe_customer), period_start = now(), period_end = ${periodEnd}, updated_at = now()`);
    if (!Number(done[0]?.n ?? 0))
      await prisma.$executeRaw(Prisma.sql`INSERT INTO crs_ledger (workspace_id, delta, kind, note) VALUES (${workspaceId}::uuid, ${MONTHLY_CRS}, 'cuota', ${note})`);
    return "cuota activada";
  }
  if (event.type === "customer.subscription.deleted") {
    const workspaceId = str(get(o, "metadata", "workspace_id")) ?? await workspaceForSubscription(str(o.id));
    if (!workspaceId) return "sin negocio";
    await prisma.$executeRaw(Prisma.sql`UPDATE crs_subscriptions SET status = 'cancelada', updated_at = now() WHERE workspace_id = ${workspaceId}::uuid`);
    return "cuota cancelada";
  }
  return "ignorado";
}
