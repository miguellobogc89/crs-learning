"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronRight, CloudUpload, FileText, Loader2, RefreshCw, TriangleAlert, Upload, X } from "lucide-react";
import { advanceIntake } from "@/components/knowledge/import/advance-intake";
import { intakeRequest } from "@/components/knowledge/import/intake-request";
import { IntakeQueue, saveClean, type QueueItem, type SaveOutcome } from "@/components/connectors/intake-queue";
import { DriveDoubtsDialog } from "@/components/connectors/drive-doubts-dialog";
import { DriveFolderPicker } from "@/components/connectors/drive-folder-picker";
import { cn } from "@/lib/utils";
import { SinTabla } from "./sin-tabla";

/**
 * «Importar»: subir documentos desde el ordenador o pasar a la app los de la carpeta de Google Drive. Cada documento
 * se lee y, si no hay dudas, se guarda solo; si las hay, pide una decisión («Revisar»). Sin más información que eso.
 */
type DriveState = { connected: boolean; email: string | null; folder: { id: string; name: string } | null };
type FileStatus = "sin_traer" | "procesando" | "por_guardar" | "guardado" | "sin_datos" | "error" | "repetido" | "no_legible";
type DriveRow = { id: string; nombre: string; modificado: string | null; estado: FileStatus; detalle: string | null; loteId: string | null; archivoId: string | null };
type Upload = { loteId: string | null; nombres: string[]; aviso: string | null };

/** What the person sees: five plain states. */
/** «Sin tabla»: read, but its type has no table yet (the question above decides: create one, or «Otros documentos»). */
type Simple = "en_app" | "falta" | "pasando" | "revisar" | "sin_tabla" | "fallo";
const SIMPLE: Record<FileStatus, Simple> = { guardado: "en_app", repetido: "en_app", sin_traer: "falta", procesando: "pasando", por_guardar: "revisar", sin_datos: "sin_tabla", error: "fallo", no_legible: "fallo" };
const SHOW: Record<Simple, { label: string; className: string }> = {
  en_app: { label: "En la app", className: "bg-emerald-50 text-emerald-700" },
  falta: { label: "No está", className: "bg-slate-100 text-slate-600" },
  pasando: { label: "Pasando…", className: "bg-[#EDF3FF] text-[#0A58FF]" },
  revisar: { label: "Revisar", className: "bg-amber-50 text-amber-700" },
  sin_tabla: { label: "Sin tabla", className: "bg-amber-50 text-amber-700" },
  fallo: { label: "No se pudo", className: "bg-rose-50 text-rose-700" },
};
const day = (iso: string | null) => iso ? new Date(iso).toLocaleDateString("es-ES", { day: "2-digit", month: "short", year: "numeric" }) : "";
const GROUP = 20;
const chunks = <T,>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));
// A reading that finished with nothing to save (generic reading: its type has no table) is «Sin tabla», not a failure.
const fromQueue = (q: QueueItem | undefined): Simple | null => !q ? null : q.status === "guardado" ? "en_app" : q.status === "por_guardar" ? "revisar"
  : q.status === "error" ? (q.phase === "completado" ? "sin_tabla" : "fallo") : "pasando";

function Chip({ s }: { s: Simple }) {
  return <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", SHOW[s].className)}>
    {s === "pasando" ? <Loader2 className="size-3 animate-spin" /> : s === "en_app" ? <Check className="size-3" /> : s === "revisar" || s === "fallo" || s === "sin_tabla" ? <TriangleAlert className="size-3" /> : null}
    {SHOW[s].label}</span>;
}

export function Importar({ drive, canManage }: { drive: DriveState; canManage: boolean }) {
  const [queue, setQueue] = useState<Map<string, QueueItem>>(new Map());
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [uploading, setUploading] = useState(false);
  const [over, setOver] = useState(false);
  const [rows, setRows] = useState<DriveRow[] | null>(null);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [folder, setFolder] = useState(drive.folder);
  const [picker, setPicker] = useState(false);
  const [bringing, setBringing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [doubtsFor, setDoubtsFor] = useState<string[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const runner = useRef<IntakeQueue | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const saving = useRef(new Set<string>());

  const loadDrive = useCallback(async () => {
    if (!drive.connected || !folder) return;
    const r = await fetch("/api/connectors/google-drive/files", { cache: "no-store" }).catch(() => null);
    const json = await r?.json().catch(() => null);
    if (!r?.ok || !json) { setDriveError(json?.error ?? "No se pudo leer la carpeta de Drive"); return; }
    setRows(json.archivos); setDriveError(null);
    return json.archivos as DriveRow[];
  }, [drive.connected, folder]);

  // A batch that finished reading: saved right away when it has no doubts; otherwise it waits for «Revisar».
  const autoSave = useCallback(async (id: string) => {
    if (saving.current.has(id)) return;
    saving.current.add(id);
    const out: SaveOutcome = await saveClean([id], async (url, init) => { const r = await fetch(url, { cache: "no-store", ...init }); return { ok: r.ok, json: await r.json().catch(() => ({})) }; });
    if (out.guardados.includes(id)) setQueue(prev => new Map(prev).set(id, { id, status: "guardado", phase: "completado", error: null }));
    else if (out.errores.length) setQueue(prev => new Map(prev).set(id, { id, status: "error", phase: "escritura", error: out.errores[0].error }));
    void loadDrive();
  }, [loadDrive]);

  useEffect(() => {
    const q = new IntakeQueue({
      advance: id => advanceIntake(id, intakeRequest, { start: true }),
      onUpdate: item => { setQueue(prev => new Map(prev).set(item.id, item)); if (item.status === "por_guardar") void autoSave(item.id); },
      onIdle: () => { void loadDrive(); },
    });
    runner.current = q;
    // Documents already on their way (another tab, a closed page) carry on.
    void loadDrive().then(list => { if (list && canManage) q.add([...new Set(list.filter(a => a.estado === "procesando" && a.loteId).map(a => a.loteId!))]); });
    return () => q.stop();
  }, [loadDrive, autoSave, canManage]);

  async function upload(files: File[]) {
    if (!files.length) return;
    setUploading(true); setNotice(null);
    try {
      const data = new FormData();
      files.forEach(f => data.append("files", f));
      const r = await fetch("/api/importar/subir", { method: "POST", body: data });
      const json = await r.json().catch(() => null);
      if (!r.ok || !json) throw new Error(json?.error ?? "No se pudieron subir los documentos");
      const avisos = [json.repetidos.length ? `${json.repetidos.length} ya estaba${json.repetidos.length === 1 ? "" : "n"} en la app` : null,
        ...json.noValidos.map((n: { motivo: string }) => n.motivo)].filter(Boolean).join(" · ");
      setUploads(prev => [{ loteId: json.loteId, nombres: json.subidos, aviso: avisos || null }, ...prev]);
      if (json.loteId) runner.current?.add([json.loteId]);
    } catch (e) { setNotice(e instanceof Error ? e.message : String(e)); }
    finally { setUploading(false); if (input.current) input.current.value = ""; }
  }

  async function bring(ids: string[]) {
    if (!ids.length) return;
    setBringing(true); setNotice(null);
    try {
      for (const group of chunks(ids, GROUP)) {
        const r = await fetch("/api/connectors/google-drive/sync", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ fileIds: group, limit: GROUP }) });
        const json = await r.json();
        if (!r.ok) throw new Error(json.error ?? "No se pudo traer de Drive");
        if (json.loteId) runner.current?.add([json.loteId]);
        await loadDrive();
      }
      setSelected(new Set());
    } catch (e) { setNotice(e instanceof Error ? e.message : String(e)); }
    finally { setBringing(false); }
  }

  const driveRows = useMemo(() => (rows ?? []).map(r => ({ ...r, simple: fromQueue(r.loteId ? queue.get(r.loteId) : undefined) ?? SIMPLE[r.estado] })), [rows, queue]);
  const missing = driveRows.filter(r => r.simple === "falta").map(r => r.id);
  const chosen = missing.filter(id => selected.has(id));
  const toggle = (id: string) => setSelected(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const allChosen = missing.length > 0 && chosen.length === missing.length;
  const inApp = driveRows.filter(r => r.simple === "en_app").length;
  const toReview = [...new Set([...driveRows.filter(r => r.simple === "revisar" && r.loteId).map(r => r.loteId!),
    ...uploads.filter(u => u.loteId && fromQueue(queue.get(u.loteId)) === "revisar").map(u => u.loteId!)])];

  // Each finished document can bring a new type without a table: «SinTabla» looks again.
  const finished = [...queue.values()].filter(q => q.status === "guardado" || q.status === "por_guardar" || q.status === "error").length;

  return <div className="space-y-4 pt-4">
    <SinTabla refreshKey={finished} canManage={canManage} />
    {notice && <p className="flex items-center gap-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700"><TriangleAlert className="size-4" />{notice}
      <button type="button" aria-label="Cerrar" onClick={() => setNotice(null)} className="ml-auto"><X className="size-4" /></button></p>}
    {toReview.length > 0 && <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
      <TriangleAlert className="size-4 text-amber-700" />
      <p className="flex-1 text-sm text-amber-900">{toReview.length === 1 ? "Un documento necesita" : `${toReview.length} documentos necesitan`} que confirmes algo antes de guardarse.</p>
      <button type="button" onClick={() => setDoubtsFor(toReview)} className="h-9 rounded-xl bg-amber-600 px-3.5 text-sm font-semibold text-white hover:bg-amber-700">Revisar</button>
    </div>}

    <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      {/* Desde el ordenador */}
      <section className="flex min-w-0 flex-col gap-3">
        <h2 className="text-sm font-semibold text-slate-900">Desde tu ordenador</h2>
        <div onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={e => { e.preventDefault(); setOver(false); if (canManage) void upload([...e.dataTransfer.files]); }}
          className={cn("flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-6 py-12 text-center transition-colors",
            over ? "border-[#0A58FF] bg-[#EDF3FF]" : "border-slate-200 bg-white")}>
          <span className="flex size-14 items-center justify-center rounded-2xl bg-[#EDF3FF] text-[#0A58FF]">{uploading ? <Loader2 className="size-7 animate-spin" /> : <Upload className="size-7" />}</span>
          <div>
            <p className="text-base font-semibold text-slate-900">{uploading ? "Subiendo…" : "Arrastra aquí tus facturas"}</p>
            <p className="mt-1 text-sm text-slate-500">PDF, fotos o Excel. Se leen y se guardan en tus tablas.</p>
          </div>
          <input ref={input} type="file" multiple hidden accept=".pdf,.png,.jpg,.jpeg,.webp,.heic,.xlsx,.csv" onChange={e => void upload([...(e.target.files ?? [])])} />
          <button type="button" disabled={!canManage || uploading} onClick={() => input.current?.click()}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#0A58FF] px-4 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
            <Upload className="size-4" />Elegir archivos
          </button>
          {!canManage && <p className="text-xs text-slate-500">Solo el propietario del negocio puede subir documentos.</p>}
        </div>
        {uploads.length > 0 && <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200/80 bg-white">
          {uploads.flatMap((u, i) => [
            ...u.nombres.map(n => <li key={`${i}-${n}`} className="flex items-center gap-3 px-3 py-2.5">
              <FileText className="size-4 shrink-0 text-slate-400" /><span className="min-w-0 flex-1 truncate text-[13px] text-slate-800">{n}</span>
              {fromQueue(u.loteId ? queue.get(u.loteId) : undefined) === "fallo" && <span className="shrink-0 text-[11px] text-slate-500">vuelve a subirlo</span>}
              <Chip s={fromQueue(u.loteId ? queue.get(u.loteId) : undefined) ?? "pasando"} /></li>),
            ...(u.aviso ? [<li key={`${i}-aviso`} className="px-3 py-2 text-xs text-slate-500">{u.aviso}</li>] : []),
          ])}
        </ul>}
      </section>

      {/* Desde Google Drive */}
      <section className="flex min-w-0 flex-col gap-3">
        <h2 className="text-sm font-semibold text-slate-900">Desde Google Drive</h2>
        {!drive.connected
          ? <div className="flex flex-col items-center gap-3 rounded-2xl border border-slate-200/80 bg-white px-6 py-12 text-center">
              <CloudUpload className="size-8 text-slate-400" />
              <p className="text-sm text-slate-600">Conecta tu Google Drive y elige la carpeta donde guardas las facturas.</p>
              {canManage && <a href="/api/connectors/google-drive/connect?volver=/importar" className="inline-flex h-10 items-center rounded-xl bg-[#0A58FF] px-4 text-sm font-medium text-white hover:bg-blue-700">Conectar Google Drive</a>}
            </div>
          : !folder
          ? <div className="flex flex-col items-center gap-3 rounded-2xl border border-slate-200/80 bg-white px-6 py-12 text-center">
              <p className="text-sm text-slate-600">Elige la carpeta de Drive donde guardas las facturas.</p>
              {canManage && <button type="button" onClick={() => setPicker(true)} className="inline-flex h-10 items-center rounded-xl bg-[#0A58FF] px-4 text-sm font-medium text-white hover:bg-blue-700">Elegir carpeta</button>}
            </div>
          : <div className="rounded-2xl border border-slate-200/80 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2.5">
                <p className="flex min-w-0 items-center gap-1 text-[13px] text-slate-500">
                  <span className="truncate">{drive.email}</span><ChevronRight className="size-3.5 shrink-0" /><b className="truncate font-medium text-slate-900">{folder.name}</b>
                  {canManage && <button type="button" onClick={() => setPicker(true)} className="ml-2 shrink-0 text-xs text-[#0A58FF] hover:underline">cambiar</button>}
                </p>
                <span className="flex items-center gap-2 text-xs text-slate-500">
                  {rows && <>{inApp} en la app · {missing.length} no</>}
                  <button type="button" aria-label="Actualizar" onClick={() => void loadDrive()} className="rounded p-1 hover:bg-slate-100"><RefreshCw className="size-3.5" /></button>
                </span>
              </div>
              {/* Mark the documents to bring; «Importar» brings the marked ones. */}
              {canManage && missing.length > 0 && <div className="flex items-center gap-3 border-b border-slate-100 px-3 py-2">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600">
                  <input type="checkbox" className="size-4 accent-[#0A58FF]" checked={allChosen} onChange={() => setSelected(allChosen ? new Set() : new Set(missing))} />
                  {chosen.length ? `${chosen.length} seleccionado${chosen.length === 1 ? "" : "s"}` : "Seleccionar los que no están"}
                </label>
                <button type="button" disabled={bringing || !chosen.length} onClick={() => void bring(chosen)}
                  className="ml-auto inline-flex h-8 items-center gap-2 rounded-lg bg-[#0A58FF] px-3 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-40">
                  {bringing ? <Loader2 className="size-4 animate-spin" /> : <CloudUpload className="size-4" />}Importar{chosen.length ? ` (${chosen.length})` : ""}
                </button>
              </div>}
              {driveError ? <p className="px-3 py-6 text-sm text-rose-700">{driveError}</p>
                : !rows ? <p className="flex items-center gap-2 px-3 py-6 text-sm text-slate-500"><Loader2 className="size-4 animate-spin" />Leyendo la carpeta…</p>
                : !driveRows.length ? <p className="px-3 py-6 text-sm text-slate-500">La carpeta no tiene documentos.</p>
                : <ul className="max-h-[520px] divide-y divide-slate-100 overflow-y-auto">
                    {driveRows.map(r => <li key={r.id} className={cn("flex items-center gap-3 px-3 py-2.5", r.simple === "en_app" && "bg-emerald-50/30", selected.has(r.id) && "bg-[#EDF3FF]/60")}>
                      {canManage && r.simple === "falta"
                        ? <input type="checkbox" aria-label={`Seleccionar ${r.nombre}`} className="size-4 shrink-0 accent-[#0A58FF]" checked={selected.has(r.id)} onChange={() => toggle(r.id)} />
                        : canManage && missing.length > 0 ? <span className="size-4 shrink-0" /> : null}
                      <FileText className="size-4 shrink-0 text-slate-400" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] text-slate-800">{r.nombre}</span>
                        {(day(r.modificado) || (r.simple === "fallo" && r.detalle)) && <span className="block truncate text-[11px] text-slate-500">{r.simple === "fallo" && r.detalle ? r.detalle : day(r.modificado)}</span>}
                      </span>
                      <Chip s={r.simple} />
                    </li>)}
                  </ul>}
            </div>}
      </section>
    </div>

    {picker && <DriveFolderPicker open onOpenChange={setPicker} onChosen={({ folder: f }) => { setFolder(f); setPicker(false); setRows(null); }} />}
    {doubtsFor && <DriveDoubtsDialog open batchIds={doubtsFor} onOpenChange={next => { if (!next) setDoubtsFor(null); }}
      onDone={out => { for (const id of out.guardados) setQueue(prev => new Map(prev).set(id, { id, status: "guardado", phase: "completado", error: null })); setDoubtsFor(null); void loadDrive(); }} />}
  </div>;
}
