import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { isUserAdmin } from "@/lib/auth/admin";
import { getActiveWorkspaceContext } from "@/lib/services/workspace.service";
import { activateManually, adjustBalance, cancelSubscription, getWallet } from "@/lib/crs/wallet";
import { stripeConfigured } from "@/lib/crs/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Saldo CRS y cuota del negocio activo (para el panel del icono de CRS). */
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const { activeWorkspace } = await getActiveWorkspaceContext(session.user.id);
  const [wallet, admin] = await Promise.all([getWallet(activeWorkspace.id), isUserAdmin(session.user.id)]);
  // canPay: who runs the business pays its subscription; cardReady: Stripe is set up.
  return NextResponse.json({ workspace: { id: activeWorkspace.id, name: activeWorkspace.name }, wallet, admin,
    canPay: activeWorkspace.role === "owner" || activeWorkspace.role === "admin", cardReady: stripeConfigured() });
}

/**
 * Mientras no haya pasarela de pago, el administrador de la plataforma activa o cancela la cuota a mano y suma o resta
 * CRS (una recarga pagada por fuera, un regalo, una corrección).
 */
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  if (!(await isUserAdmin(session.user.id))) return NextResponse.json({ error: "Solo el administrador puede hacerlo a mano" }, { status: 403 });
  const { activeWorkspace } = await getActiveWorkspaceContext(session.user.id);
  const body = await request.json().catch(() => ({})) as { action?: string; amount?: number; note?: string };
  if (body.action === "activar") await activateManually(activeWorkspace.id, session.user.id);
  else if (body.action === "cancelar") await cancelSubscription(activeWorkspace.id);
  else if (body.action === "ajustar" && Number.isFinite(body.amount) && body.amount) await adjustBalance(activeWorkspace.id, session.user.id, body.amount, body.note?.trim() || "Ajuste a mano");
  else return NextResponse.json({ error: "Acción no válida" }, { status: 400 });
  return NextResponse.json({ wallet: await getWallet(activeWorkspace.id) });
}
