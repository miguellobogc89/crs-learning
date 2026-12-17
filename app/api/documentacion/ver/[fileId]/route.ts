import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { knowledgeLibraryReadWhere } from "@/lib/knowledge/access-control";
import { getActiveWorkspaceContext } from "@/lib/services/workspace.service";
import { OFFICE, shareToken } from "@/lib/documentacion/share";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ fileId: string }> };

/**
 * «Abrir original», online: PDF and pictures open in the browser as they are; Excel, Word and PowerPoint open in the
 * Office online viewer through a temporary link (15 minutes) to the file.
 */
export async function GET(request: Request, context: Context) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const { fileId } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(fileId)) return NextResponse.json({ error: "Documento no válido" }, { status: 400 });
  const { activeWorkspace } = await getActiveWorkspaceContext(session.user.id);
  const file = await prisma.knowledge_import_files.findFirst({
    where: { id: fileId, knowledge_imports: { knowledge_libraries: knowledgeLibraryReadWhere(session.user.id, activeWorkspace.id) } },
    select: { file_name: true, storage_path: true } });
  if (!file?.storage_path) return NextResponse.json({ error: "Documento no encontrado" }, { status: 404 });
  const origin = new URL(request.url).origin;
  if (!OFFICE.test(file.file_name)) return NextResponse.redirect(`${origin}/api/knowledge/intake/files/${fileId}`, 302);
  const src = `${origin}/api/documentacion/publico/${shareToken(fileId)}/${encodeURIComponent(file.file_name)}`;
  return NextResponse.redirect(`https://view.officeapps.live.com/op/view.aspx?src=${encodeURIComponent(src)}`, 302);
}
