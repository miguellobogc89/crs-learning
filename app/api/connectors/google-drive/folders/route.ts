import { NextResponse } from "next/server";
import { accessToken, ConnectionError, connectorContext } from "@/lib/connectors/google-drive/connection";
import { DriveError, listFolders, listImportableFiles } from "@/lib/connectors/google-drive/drive";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Subfolders of ?parent= ("root" = Mi unidad, "shared" = Compartido conmigo), optionally filtered by ?q=, and the documents it holds. */
export async function GET(request: Request) {
  const ctx = await connectorContext();
  if (!ctx) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  const url = new URL(request.url);
  try {
    const token = await accessToken(ctx.workspaceId, ctx.userId, url.origin);
    const parent = url.searchParams.get("parent") ?? "root", q = url.searchParams.get("q") ?? undefined;
    // Besides its subfolders, the documents of the folder (so it never opens empty and you see what you would import).
    const [folders, files] = await Promise.all([listFolders(token, parent, q),
      parent === "shared" || q ? Promise.resolve(null) : listImportableFiles(token, parent).catch(() => null)]);
    return NextResponse.json({ ...folders, files: files ? files.files.slice(0, 200).map(f => ({ id: f.id, name: f.name, modifiedAt: f.modifiedAt })) : [], filesTotal: files?.files.length ?? 0, filesMore: !!files?.capped });
  } catch (error) {
    if (error instanceof ConnectionError) return NextResponse.json({ error: error.message, reconnect: true }, { status: 409 });
    if (error instanceof DriveError) return NextResponse.json({ error: error.message }, { status: error.status === 400 ? 400 : 502 });
    throw error;
  }
}
