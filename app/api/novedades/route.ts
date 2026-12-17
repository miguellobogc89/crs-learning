import { NextResponse } from "next/server";
import { templateContext } from "@/lib/knowledge/intake/templates/access";
import { markSeen, novelties } from "@/lib/documentacion/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Menu blue dots. `?en=<page>`: opening Documentación or Analítica counts as having seen what is new there. */
export async function GET(request: Request) {
  const ctx = await templateContext();
  if (!ctx) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  const en = new URL(request.url).searchParams.get("en") ?? "";
  if (en.startsWith("/documentacion")) await markSeen(ctx.userId, ctx.workspaceId, "documentacion");
  if (en.startsWith("/analytics")) await markSeen(ctx.userId, ctx.workspaceId, "analitica");
  return NextResponse.json(await novelties(ctx.userId, ctx.workspaceId));
}
