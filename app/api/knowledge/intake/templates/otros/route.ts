import { NextResponse } from "next/server";
import { templateContext } from "@/lib/knowledge/intake/templates/access";
import { leaveInOtros } from "@/lib/knowledge/intake/templates/decisions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** «Dejarlo en Otros»: a document type without a table stays in «Otros documentos» ({deshacer: true} asks again). */
export async function POST(request: Request) {
  const ctx = await templateContext();
  if (!ctx) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!ctx.canManage) return NextResponse.json({ error: "Solo el propietario o un administrador puede decidirlo" }, { status: 403 });
  const body = await request.json().catch(() => null) as { familia?: unknown; tipo?: unknown; subtipo?: unknown; deshacer?: unknown } | null;
  if (typeof body?.familia !== "string" || typeof body.tipo !== "string") return NextResponse.json({ error: "Falta el tipo de documento" }, { status: 400 });
  await leaveInOtros(ctx.workspaceId, ctx.userId, { familia: body.familia, tipo: body.tipo, subtipo: typeof body.subtipo === "string" && body.subtipo ? body.subtipo : null }, body.deshacer === true);
  return NextResponse.json({ ok: true });
}
