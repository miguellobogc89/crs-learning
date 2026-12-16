import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * A document type without a table that the business chose to leave in «Otros documentos»: the app stops asking
 * whether to create a table for it. The documents stay listed there (and the assistant can read them). SQL directo.
 */
export type TypeRef = { familia: string; tipo: string; subtipo: string | null };
export const typeKeyOf = (t: TypeRef) => `${t.familia}|${t.tipo}|${t.subtipo ?? ""}`;

export async function otrosTypes(workspaceId: string): Promise<Set<string>> {
  const rows = await prisma.$queryRaw<{ familia: string; tipo: string; subtipo: string }[]>(Prisma.sql`
    SELECT familia, tipo, subtipo FROM intake_type_decisions WHERE workspace_id = ${workspaceId}::uuid AND decision = 'otros'`).catch(() => []);
  return new Set(rows.map(r => typeKeyOf({ ...r, subtipo: r.subtipo || null })));
}

export async function leaveInOtros(workspaceId: string, userId: string, t: TypeRef, undo = false): Promise<void> {
  if (undo) {
    await prisma.$executeRaw(Prisma.sql`DELETE FROM intake_type_decisions WHERE workspace_id = ${workspaceId}::uuid AND familia = ${t.familia} AND tipo = ${t.tipo} AND subtipo = ${t.subtipo ?? ""}`);
    return;
  }
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO intake_type_decisions (workspace_id, familia, tipo, subtipo, decision, decided_by_user_id)
    VALUES (${workspaceId}::uuid, ${t.familia}, ${t.tipo}, ${t.subtipo ?? ""}, 'otros', ${userId}::uuid)
    ON CONFLICT (workspace_id, familia, tipo, subtipo) DO UPDATE SET decision = 'otros', decided_by_user_id = ${userId}::uuid, created_at = now()`);
}
