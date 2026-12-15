import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getActiveWorkspaceContext } from "@/lib/services/workspace.service";
import { contentHash, createIntakeBatch, documentProblem } from "@/lib/knowledge/intake/create-batch";
import { intakeImageMime } from "@/lib/knowledge/intake/formats";
import { ensureWorkspaceLibrary, knownHashes } from "@/lib/connectors/google-drive/sync";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * «Importar · Desde tu ordenador»: the files go to the business's import library as one batch; a file identical to one
 * already in the app is left out (and reported), so nothing is imported twice.
 */
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const { activeWorkspace } = await getActiveWorkspaceContext(session.user.id);
  if (activeWorkspace.role !== "owner" && activeWorkspace.role !== "admin")
    return NextResponse.json({ error: "Solo el propietario o un administrador del negocio puede subir documentos." }, { status: 403 });
  const form = await request.formData();
  const files = form.getAll("files").filter((f): f is File => f instanceof File);
  if (!files.length || files.length > 50 || files.reduce((n, f) => n + f.size, 0) > 150 * 1024 * 1024)
    return NextResponse.json({ error: "Sube entre 1 y 50 archivos, hasta 150 MB en total." }, { status: 400 });

  const known = await knownHashes(activeWorkspace.id);
  const documents: { fileName: string; mimeType: string; content: Uint8Array }[] = [];
  const repetidos: string[] = [], noValidos: { nombre: string; motivo: string }[] = [];
  const seen = new Set<string>();
  for (const f of files) {
    const content = new Uint8Array(await f.arrayBuffer());
    const problem = documentProblem(f.name, f.size);
    if (problem) { noValidos.push({ nombre: f.name, motivo: problem }); continue; }
    const hash = contentHash(content);
    if (known.has(hash) || seen.has(hash)) { repetidos.push(f.name); continue; }
    seen.add(hash);
    documents.push({ fileName: f.name, mimeType: f.type || intakeImageMime(f.name) || "", content });
  }
  if (!documents.length) return NextResponse.json({ loteId: null, subidos: [], repetidos, noValidos });
  const library = await ensureWorkspaceLibrary(activeWorkspace.id, session.user.id);
  const batch = await createIntakeBatch({ libraryId: library.id, userId: session.user.id, documents, originalName: "Importar · ordenador" });
  return NextResponse.json({ loteId: batch.id, subidos: batch.files.map(f => f.fileName), repetidos, noValidos });
}
