import type { DriveFile } from "./drive";

/**
 * Status of every document of the Drive folder, from three sources: the Drive listing, the record of what each sync
 * did with each file (connector_synced_files) and the state of the import batch it went into. Pure.
 */
export type BatchRow = {
  id: string; status: string; error: string | null;
  lecturaBase: string | null; clasificacion: string | null; verificacion: string | null; conciliacion: string | null;
  escritura: string | null; escrituraError: string | null;
};
export type BatchState = { estado: "procesando" | "por_guardar" | "guardado" | "error"; fase: string; error: string | null };

export function batchState(b: BatchRow): BatchState {
  if (b.escritura === "completed") return { estado: "guardado", fase: "completado", error: null };
  if (b.status === "intake_error") return { estado: "error", fase: "lectura", error: b.error ?? "La extracción se paró con un error" };
  if (b.lecturaBase === "error") return { estado: "error", fase: "lectura_base", error: b.error ?? "La lectura base falló" };
  if (b.conciliacion === "error") return { estado: "error", fase: "conciliacion", error: "La conciliación falló" };
  if (b.escritura === "error") return { estado: "error", fase: "escritura", error: b.escrituraError ?? "No se pudo guardar" };
  if (b.status === "intake_completed" && b.conciliacion === "completed") return { estado: "por_guardar", fase: "escritura", error: null };
  const done = (s: string | null) => s === "completed";
  const fase = !done(b.lecturaBase) ? "lectura_base" : !done(b.clasificacion) && b.clasificacion !== "error" ? "clasificacion"
    : b.status !== "intake_completed" ? "lectura" : !done(b.verificacion) && b.verificacion !== "error" ? "verificacion" : "conciliacion";
  return { estado: "procesando", fase, error: null };
}

export type FileStatus = "sin_traer" | "procesando" | "por_guardar" | "guardado" | "sin_datos" | "error" | "repetido" | "no_legible";
export type RegistryRow = { outcome: string; detail: string | null; md5: string | null; importId: string | null; syncedAt: string; importFileId?: string | null; hash?: string | null };
/** `archivoId`: the imported document whose data is in the app (for a copy, the original's), to open it in «Facturas». */
export type FileRow = {
  id: string; nombre: string; modificado: string | null; tamano: number | null;
  estado: FileStatus; fase: string | null; detalle: string | null; loteId: string | null; traido: string | null; archivoId: string | null;
};
/** The document already in the app with a given content: its name and imported file. */
export type Original = { nombre: string; archivoId: string };

/**
 * `withData`: import files that saved something (an invoice or ticket read with a reviewed field set, or a template's
 * records). A saved import whose file is not among them was read but kept no data: its type has no table yet.
 */
export function fileRows(files: DriveFile[], registry: Map<string, RegistryRow>, batches: Map<string, BatchState>, withData?: Set<string>,
  originals?: Map<string, Original>): FileRow[] {
  return files.map(f => {
    const base = { id: f.id, nombre: f.name, modificado: f.modifiedAt, tamano: f.size, fase: null, detalle: null, loteId: null, traido: null, archivoId: null };
    const r = registry.get(f.id);
    if (!r) return { ...base, estado: "sin_traer" as const };
    if (f.md5 && r.md5 && f.md5 !== r.md5) return { ...base, estado: "sin_traer" as const, detalle: "Cambió en Drive después de traerlo" };
    const seen = { ...base, traido: r.syncedAt };
    if (r.outcome === "duplicado") {
      // Which document it copies, when known: «Copia de "Factura JLA 25.906.pdf"».
      const original = r.hash ? originals?.get(r.hash) : undefined;
      return { ...seen, estado: "repetido" as const, detalle: original && original.nombre !== f.name ? `Copia de «${original.nombre}»` : r.detail, archivoId: original?.archivoId ?? null };
    }
    if (r.outcome === "omitido") return { ...seen, estado: "no_legible" as const, detalle: r.detail };
    const batch = r.importId ? batches.get(r.importId) : undefined;
    if (!batch) return { ...seen, estado: "error" as const, detalle: "Su importación ya no existe" };
    if (batch.estado === "guardado" && withData && r.importFileId && !withData.has(r.importFileId))
      return { ...seen, estado: "sin_datos" as const, fase: batch.fase, detalle: "Su tipo de documento todavía no tiene tabla: créala en «Documentos sin tabla»", loteId: r.importId };
    return { ...seen, estado: batch.estado, fase: batch.fase, detalle: batch.error, loteId: r.importId,
      archivoId: batch.estado === "guardado" ? r.importFileId ?? null : null };
  });
}

export function countByStatus(rows: FileRow[]): Record<FileStatus, number> {
  const counts = { sin_traer: 0, procesando: 0, por_guardar: 0, guardado: 0, sin_datos: 0, error: 0, repetido: 0, no_legible: 0 };
  for (const r of rows) counts[r.estado]++;
  return counts;
}

/** The selected files in groups of `size` (one import batch per group). */
export const chunks = <T,>(items: T[], size: number): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));
