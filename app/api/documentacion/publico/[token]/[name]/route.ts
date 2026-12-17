import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { readKnowledgeFile } from "@/lib/storage/knowledge-storage";
import { readShareToken } from "@/lib/documentacion/share";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ token: string; name: string }> };

/** The file behind a temporary link (for the Office online viewer). Expires in minutes; never indexed or cached. */
export async function GET(_request: Request, context: Context) {
  const { token } = await context.params;
  const fileId = readShareToken(token);
  if (!fileId) return NextResponse.json({ error: "El enlace ha caducado" }, { status: 410 });
  const file = await prisma.knowledge_import_files.findUnique({ where: { id: fileId }, select: { file_name: true, mime_type: true, storage_path: true } });
  if (!file?.storage_path) return NextResponse.json({ error: "Documento no encontrado" }, { status: 404 });
  const content = await readKnowledgeFile(file.storage_path);
  return new Response(new Uint8Array(content), { headers: {
    "content-type": file.mime_type || "application/octet-stream",
    "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.file_name)}`,
    "cache-control": "no-store", "x-robots-tag": "noindex, nofollow", "x-content-type-options": "nosniff",
  } });
}
