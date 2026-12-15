import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getActiveWorkspaceContext } from "@/lib/services/workspace.service";
import { checkoutUrl, portalUrl, stripeConfigured } from "@/lib/crs/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * La página de pago de Stripe para la cuota mensual del negocio activo (o, con {gestionar: true}, la de cambiar la
 * tarjeta o darse de baja). Paga quien lleva el negocio (propietario o administrador).
 */
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const { activeWorkspace } = await getActiveWorkspaceContext(session.user.id);
  if (activeWorkspace.role !== "owner" && activeWorkspace.role !== "admin")
    return NextResponse.json({ error: "La cuota la paga quien lleva el negocio: pídeselo al propietario." }, { status: 403 });
  if (!stripeConfigured()) return NextResponse.json({ error: "El pago con tarjeta todavía no está configurado." }, { status: 503 });
  const body = await request.json().catch(() => ({})) as { gestionar?: boolean; recarga?: boolean };
  const origin = new URL(request.url).origin;
  try {
    const url = body.gestionar ? await portalUrl(activeWorkspace.id, origin) : await checkoutUrl(activeWorkspace.id, activeWorkspace.name, session.user.email ?? null, origin, !!body.recarga);
    if (!url) return NextResponse.json({ error: "Este negocio todavía no ha pagado con tarjeta." }, { status: 404 });
    return NextResponse.json({ url });
  } catch (error) {
    console.error("[crs] stripe", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "No se pudo abrir la página de pago. Inténtalo de nuevo." }, { status: 502 });
  }
}
