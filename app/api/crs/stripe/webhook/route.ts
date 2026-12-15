import { NextResponse } from "next/server";
import { handleStripeEvent, verifySignature } from "@/lib/crs/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Avisos de Stripe (pago de la cuota, renovaciones, bajas), firmados con STRIPE_WEBHOOK_SECRET. */
export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "Webhook sin configurar" }, { status: 503 });
  const payload = await request.text();
  if (!verifySignature(payload, request.headers.get("stripe-signature"), secret)) return NextResponse.json({ error: "Firma no válida" }, { status: 400 });
  const event = JSON.parse(payload);
  try {
    const result = await handleStripeEvent(event);
    return NextResponse.json({ received: true, result });
  } catch (error) {
    console.error("[crs] stripe webhook", event?.type, error instanceof Error ? error.message : error);
    // 500: Stripe lo reintenta.
    return NextResponse.json({ error: "No se pudo procesar" }, { status: 500 });
  }
}
