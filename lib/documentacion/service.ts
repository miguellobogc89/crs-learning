import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { EXTRACTOR_UPLOAD_TYPE } from "@/lib/knowledge/intake/extractor/contract";
import { splitTables, tablesText, type DocTable } from "./tables";

/**
 * «Documentación»: every uploaded document the app read but keeps no data from (no table for its type), shown as it is.
 * Nothing is overwritten: each upload is its own document. Invoices waiting for review and documents still being read
 * are not here. SQL directo.
 */
export type DocSummary = { id: string; nombre: string; subido: string; nuevo: boolean };
export type DocBlock = { tipo: "texto"; texto: string } | { tipo: "tablas"; tablas: DocTable[] };
export type DocContent = { id: string; nombre: string; subido: string; paginas: { numero: number; bloques: DocBlock[] }[] };

/** Documents created before this are not «new» (the blue dots start with the feature). */
const DOTS_FROM = "2026-12-17T00:00:00Z";

function docsSql(workspaceId: string, fileId?: string) {
  return Prisma.sql`
    WITH batches AS (
      SELECT k.id, k.proposal_json AS p FROM public.knowledge_imports k
      JOIN public.knowledge_libraries l ON l.id = k.library_id AND l.workspace_id = ${workspaceId}::uuid
      WHERE k.upload_type = ${EXTRACTOR_UPLOAD_TYPE} AND k.status = 'intake_completed'
        AND k.proposal_json->'lecturaBase'->>'status' = 'completed'
        -- An invoice read and reconciled, waiting for «Guardar», is not a document without table.
        AND NOT (coalesce(k.proposal_json->'conciliacion'->>'status', '') = 'completed' AND coalesce(k.proposal_json->'escritura'->>'status', '') <> 'completed')
    ), with_data AS (
      SELECT DISTINCT f->>'archivoId' AS file_id FROM batches b
      CROSS JOIN LATERAL jsonb_array_elements(coalesce(b.p->'resultado'->'archivos', '[]'::jsonb)) f
      CROSS JOIN LATERAL jsonb_array_elements(coalesce(f->'partes', '[]'::jsonb)) pt
      WHERE pt->>'modo' = 'dirigida'
      UNION SELECT import_file_id::text FROM public.intake_template_documents WHERE workspace_id = ${workspaceId}::uuid AND status = 'completed' AND records > 0
    )
    SELECT f.id::text AS id, f.file_name AS nombre, f.created_at AS subido, b.id::text AS import_id
    FROM batches b JOIN public.knowledge_import_files f ON f.import_id = b.id
    WHERE f.id::text NOT IN (SELECT file_id FROM with_data WHERE file_id IS NOT NULL)
      ${fileId ? Prisma.sql`AND f.id = ${fileId}::uuid` : Prisma.empty}
    ORDER BY f.created_at DESC`;
}

export async function listDocuments(workspaceId: string, userId: string): Promise<DocSummary[]> {
  const [rows, seen] = await Promise.all([
    prisma.$queryRaw<Row[]>(docsSql(workspaceId)),
    seenKeys(userId, workspaceId, "doc:"),
  ]);
  return rows.map(r => ({ id: r.id, nombre: r.nombre, subido: r.subido.toISOString(), nuevo: r.subido.toISOString() >= DOTS_FROM && !seen.has(`doc:${r.id}`) }));
}

type RawBlock = { tipo: string; texto?: string; columnas?: (string | null)[]; filas?: (string | null)[][] };
type Row = { id: string; nombre: string; subido: Date; import_id: string };
type RawPage = { numero: number; bloques: RawBlock[] };

async function contents(rows: Row[]): Promise<DocContent[]> {
  if (!rows.length) return [];
  const pages = await prisma.$queryRaw<{ file_id: string; paginas: RawPage[] | null }[]>(Prisma.sql`
    SELECT a->>'archivoId' AS file_id, a->'paginas' AS paginas FROM public.knowledge_imports k
    CROSS JOIN LATERAL jsonb_array_elements(k.proposal_json->'lecturaBase'->'resultado'->'archivos') a
    WHERE k.id = ANY(${[...new Set(rows.map(r => r.import_id))]}::uuid[]) AND a->>'archivoId' = ANY(${rows.map(r => r.id)})`);
  const byFile = new Map<string, RawPage[]>(pages.map(p => [p.file_id, p.paginas ?? []] as [string, RawPage[]]));
  return rows.map(r => ({ id: r.id, nombre: r.nombre, subido: r.subido.toISOString(), paginas: toPages(byFile.get(r.id) ?? []) }));
}

export async function getDocument(workspaceId: string, fileId: string): Promise<DocContent | null> {
  const rows = await prisma.$queryRaw<Row[]>(docsSql(workspaceId, fileId));
  return (await contents(rows))[0] ?? null;
}

/** The most recent documents, read, for the assistant to search in. */
export async function recentDocuments(workspaceId: string, limit = 25): Promise<DocContent[]> {
  const rows = await prisma.$queryRaw<Row[]>(docsSql(workspaceId));
  return contents(rows.slice(0, limit));
}

function toPages(raw: RawPage[]) {
  return raw.map(p => ({
    numero: p.numero,
    bloques: (p.bloques ?? []).flatMap((b): DocBlock[] =>
      b.tipo === "texto" && b.texto?.trim() ? [{ tipo: "texto", texto: b.texto.trim() }]
        : b.tipo === "tabla" && b.filas?.length ? [{ tipo: "tablas", tablas: splitTables(b.filas, b.columnas) }] : []),
  }));
}

/** The document as plain text, for the assistant. */
export function documentText(doc: DocContent) {
  return doc.paginas.map(p => p.bloques.map(b => b.tipo === "texto" ? b.texto : tablesText(b.tablas)).join("\n\n")).join("\n\n");
}

// ── Lo ya visto (puntos azules) ─────────────────────────────────────────────────────────────────────────────────
async function seenKeys(userId: string, workspaceId: string, prefix: string) {
  const rows = await prisma.$queryRaw<{ key: string }[]>(Prisma.sql`
    SELECT key FROM user_seen WHERE user_id = ${userId}::uuid AND workspace_id = ${workspaceId}::uuid AND key LIKE ${prefix + "%"}`).catch(() => []);
  return new Set(rows.map(r => r.key));
}

export async function markSeen(userId: string, workspaceId: string, key: string) {
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO user_seen (user_id, workspace_id, key, seen_at) VALUES (${userId}::uuid, ${workspaceId}::uuid, ${key}, now())
    ON CONFLICT (user_id, workspace_id, key) DO UPDATE SET seen_at = now()`).catch(() => undefined);
}

async function seenAt(userId: string, workspaceId: string, key: string): Promise<Date> {
  const [r] = await prisma.$queryRaw<{ seen_at: Date }[]>(Prisma.sql`
    SELECT seen_at FROM user_seen WHERE user_id = ${userId}::uuid AND workspace_id = ${workspaceId}::uuid AND key = ${key}`).catch(() => []);
  return r?.seen_at ?? new Date(DOTS_FROM);
}

/**
 * The menu dots: «documentacion» when a document arrived after the person last opened Documentación; «analitica» when
 * new records (an import, by anyone) arrived after the person last opened Analítica.
 */
export async function novelties(userId: string, workspaceId: string) {
  const [docsSeen, analyticsSeen] = await Promise.all([seenAt(userId, workspaceId, "documentacion"), seenAt(userId, workspaceId, "analitica")]);
  const [docs, records] = await Promise.all([
    prisma.$queryRaw<{ subido: Date }[]>(docsSql(workspaceId)).catch(() => []),
    prisma.engine_records.count({ where: { workspace_id: workspaceId, created_at: { gt: analyticsSeen } } }).catch(() => 0),
  ]);
  return { documentacion: docs.some(d => d.subido > docsSeen), analitica: records > 0 };
}
