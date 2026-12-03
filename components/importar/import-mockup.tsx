"use client";

import { useState } from "react";
import { Check, ChevronRight, CloudUpload, Copy, FileText, Folder, FolderOpen, Loader2, RefreshCw, TriangleAlert, Upload } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * MOCKUP of «Importar» (no functionality, sample data): to decide how it looks before building it. Two ways in —
 * drop files from the computer, or the connected Drive folder — and, for each document, whether it is already in
 * the business data or not yet.
 */
type Estado = "guardada" | "sin_traer" | "repetida" | "revisar" | "leyendo";
type Doc = { nombre: string; fecha: string; estado: Estado; detalle?: string };

const ESTADO: Record<Estado, { label: string; className: string; icon: typeof Check }> = {
  guardada: { label: "Guardada", className: "bg-emerald-50 text-emerald-700", icon: Check },
  sin_traer: { label: "Sin traer", className: "bg-blue-50 text-[#0A58FF]", icon: CloudUpload },
  repetida: { label: "Repetida", className: "bg-slate-100 text-slate-600", icon: Copy },
  revisar: { label: "Revisar", className: "bg-amber-50 text-amber-700", icon: TriangleAlert },
  leyendo: { label: "Leyendo…", className: "bg-violet-50 text-violet-700", icon: Loader2 },
};

const DRIVE: { carpeta: string; docs: Doc[] }[] = [
  { carpeta: "Noviembre 2026", docs: [
    { nombre: "Factura JLA 26.118.pdf", fecha: "28/11/2026", estado: "sin_traer" },
    { nombre: "Mercadona 3831-016-702114.pdf", fecha: "27/11/2026", estado: "sin_traer" },
    { nombre: "Loop Electricidad noviembre.pdf", fecha: "25/11/2026", estado: "sin_traer" },
    { nombre: "Aguas de Cádiz 4T.pdf", fecha: "21/11/2026", estado: "sin_traer" },
    { nombre: "Factura JLA 26.097.pdf", fecha: "14/11/2026", estado: "sin_traer" },
    { nombre: "Nómina noviembre Patricia.pdf", fecha: "30/11/2026", estado: "sin_traer" },
  ] },
  { carpeta: "Octubre 2026", docs: [
    { nombre: "Factura JLA 25.906.pdf", fecha: "29/10/2026", estado: "guardada" },
    { nombre: "Factura JLA 25.906 (1).pdf", fecha: "29/10/2026", estado: "repetida", detalle: "Igual que «Factura JLA 25.906.pdf»" },
    { nombre: "Loop Electricidad octubre.pdf", fecha: "24/10/2026", estado: "guardada" },
    { nombre: "Ticket parking.jpg", fecha: "18/10/2026", estado: "revisar", detalle: "No se lee bien el importe" },
  ] },
  { carpeta: "Septiembre 2026", docs: [
    { nombre: "Factura JLA 25.512.pdf", fecha: "29/09/2026", estado: "guardada" },
    { nombre: "Mercadona 3831-016-655201.pdf", fecha: "22/09/2026", estado: "guardada" },
  ] },
];

const SUBIDOS: Doc[] = [
  { nombre: "Factura Borges 1182.pdf", fecha: "hace 1 min", estado: "leyendo" },
  { nombre: "Recibo alquiler noviembre.pdf", fecha: "hace 2 min", estado: "guardada", detalle: "Alquiler · 1.277,13 €" },
  { nombre: "IMG_2211.jpg", fecha: "hace 2 min", estado: "revisar", detalle: "¿Es de JOAQUÍN LÓPEZ ARAGÓN? El NIF no se lee bien" },
];

const FILTROS = [{ key: "todos", label: "Todos" }, { key: "sin_traer", label: "Sin traer" }, { key: "guardada", label: "Ya en la app" }] as const;

function Chip({ estado }: { estado: Estado }) {
  const e = ESTADO[estado];
  return <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", e.className)}>
    <e.icon className={cn("size-3", estado === "leyendo" && "animate-spin")} />{e.label}
  </span>;
}

function DocRow({ d }: { d: Doc }) {
  return <li className="flex items-center gap-3 px-3 py-2.5">
    <FileText className="size-4 shrink-0 text-slate-400" />
    <div className="min-w-0 flex-1">
      <p className="truncate text-[13px] text-slate-800">{d.nombre}</p>
      <p className="truncate text-[11px] text-slate-500">{d.fecha}{d.detalle ? ` · ${d.detalle}` : ""}</p>
    </div>
    <Chip estado={d.estado} />
  </li>;
}

export function ImportMockup() {
  const [over, setOver] = useState(false);
  const [filtro, setFiltro] = useState<(typeof FILTROS)[number]["key"]>("todos");
  const [abiertas, setAbiertas] = useState<string[]>(["Noviembre 2026", "Octubre 2026"]);
  const todos = DRIVE.flatMap(c => c.docs);
  const sinTraer = todos.filter(d => d.estado === "sin_traer").length;
  const visibles = (docs: Doc[]) => docs.filter(d => filtro === "todos" || (filtro === "guardada" ? d.estado !== "sin_traer" : d.estado === "sin_traer"));
  const toggle = (c: string) => setAbiertas(a => a.includes(c) ? a.filter(x => x !== c) : [...a, c]);

  return <div className="space-y-4 pt-4">
    <p className="inline-flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800">
      <TriangleAlert className="size-3.5" />Maqueta: datos de ejemplo, los botones aún no hacen nada.
    </p>

    <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      {/* Desde el ordenador */}
      <section className="flex min-w-0 flex-col gap-3">
        <h2 className="text-sm font-semibold text-slate-900">Desde tu ordenador</h2>
        <div onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); }}
          className={cn("flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-6 py-12 text-center transition-colors",
            over ? "border-[#0A58FF] bg-[#EDF3FF]" : "border-slate-200 bg-white")}>
          <span className="flex size-14 items-center justify-center rounded-2xl bg-[#EDF3FF] text-[#0A58FF]"><Upload className="size-7" /></span>
          <div>
            <p className="text-base font-semibold text-slate-900">Arrastra aquí tus facturas</p>
            <p className="mt-1 text-sm text-slate-500">PDF o fotos. Se leen solas y se guardan en tus tablas.</p>
          </div>
          <button type="button" className="inline-flex h-10 items-center gap-2 rounded-xl bg-[#0A58FF] px-4 text-sm font-medium text-white hover:bg-blue-700">
            <Upload className="size-4" />Elegir archivos
          </button>
          <p className="text-xs text-slate-400">Si una factura ya está en la app, no se duplica.</p>
        </div>

        <div className="rounded-2xl border border-slate-200/80 bg-white">
          <p className="border-b border-slate-100 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Subidos ahora</p>
          <ul className="divide-y divide-slate-100">{SUBIDOS.map(d => <DocRow key={d.nombre} d={d} />)}</ul>
        </div>
      </section>

      {/* Desde Google Drive */}
      <section className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Desde Google Drive</h2>
          <span className="text-xs text-slate-500">Conectado como mige891@gmail.com · <button type="button" className="text-[#0A58FF] hover:underline">cambiar carpeta</button></span>
        </div>
        <div className="rounded-2xl border border-slate-200/80 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2.5">
            <nav aria-label="Ruta" className="flex min-w-0 items-center gap-1 text-[13px] text-slate-500">
              <span>Mi unidad</span><ChevronRight className="size-3.5" /><span className="truncate font-medium text-slate-900">Heladería D&apos;Plocia</span>
            </nav>
            <div className="flex items-center gap-1 rounded-lg border border-slate-200 p-0.5">
              {FILTROS.map(f => <button key={f.key} type="button" onClick={() => setFiltro(f.key)}
                className={cn("rounded-md px-2.5 py-1 text-xs font-medium", filtro === f.key ? "bg-[#0A58FF] text-white" : "text-slate-600 hover:bg-slate-50")}>
                {f.label}{f.key === "sin_traer" ? ` (${sinTraer})` : ""}</button>)}
            </div>
          </div>
          <ul className="max-h-[440px] divide-y divide-slate-100 overflow-y-auto">
            {DRIVE.map(c => {
              const docs = visibles(c.docs);
              const nuevos = c.docs.filter(d => d.estado === "sin_traer").length;
              const open = abiertas.includes(c.carpeta);
              if (!docs.length) return null;
              return <li key={c.carpeta}>
                <button type="button" onClick={() => toggle(c.carpeta)} className="flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-slate-50">
                  <ChevronRight className={cn("size-3.5 text-slate-400 transition-transform", open && "rotate-90")} />
                  {open ? <FolderOpen className="size-4 text-amber-500" /> : <Folder className="size-4 text-amber-500" />}
                  <span className="flex-1 text-[13px] font-medium text-slate-800">{c.carpeta}</span>
                  <span className="text-[11px] text-slate-500">{c.docs.length} documentos{nuevos ? <> · <b className="font-semibold text-[#0A58FF]">{nuevos} sin traer</b></> : " · todo traído"}</span>
                </button>
                {open && <ul className="divide-y divide-slate-100 border-t border-slate-100 bg-slate-50/40 pl-6">{docs.map(d => <DocRow key={d.nombre} d={d} />)}</ul>}
              </li>;
            })}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-3 py-2.5">
            <span className="text-xs text-slate-500">Última vez: 31 oct, 13:16</span>
            <button type="button" className="inline-flex h-9 items-center gap-2 rounded-xl bg-[#0A58FF] px-3.5 text-sm font-medium text-white hover:bg-blue-700">
              <RefreshCw className="size-4" />Traer las {sinTraer} nuevas
            </button>
          </div>
        </div>
      </section>
    </div>
  </div>;
}
