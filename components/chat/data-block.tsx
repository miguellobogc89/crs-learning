"use client";
import Link from "next/link";
import { Download, Table2 } from "lucide-react";
import type { DataBlock } from "@/lib/assistant/data/tools";
import type { CellValue } from "@/lib/analytics/compute";
import { fmtDate, fmtMoney, fmtNumber } from "@/components/analytics/format";
import { cn } from "@/lib/utils";

type Kind = DataBlock["columnas"][number]["kind"];
const right = (kind: Kind) => kind === "money" || kind === "number";

function show(value: CellValue, kind: Kind) {
  if (value === null || value === undefined || value === "") return <span className="text-slate-300">—</span>;
  if (typeof value === "boolean") return value ? "Sí" : "No";
  if (kind === "money" && typeof value === "number") return fmtMoney(value);
  if (typeof value === "number") return fmtNumber(value);
  if (kind === "date" && typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return fmtDate(value);
  return String(value);
}

/** Rows listed in the chat; the Excel download has all of them. */
const SHOWN = 200;

/** The result as an Excel file: headers as named in the chat, numbers as numbers and dates as dates. */
async function downloadExcel(block: DataBlock) {
  const XLSX = await import("xlsx");
  const value = (v: CellValue, kind: Kind) => v === null || v === undefined ? null
    : kind === "date" && typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? new Date(`${v.slice(0, 10)}T00:00:00`) : v;
  const rows = [block.columnas.map(c => c.label), ...block.filas.map(r => block.columnas.map(c => value(r[c.key] ?? null, c.kind)))];
  const sheet = XLSX.utils.aoa_to_sheet(rows, { cellDates: true, dateNF: "dd/mm/yyyy" });
  sheet["!cols"] = block.columnas.map(c => ({ wch: Math.min(40, Math.max(10, c.label.length + 2)) }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "Datos");
  XLSX.writeFile(book, `${block.titulo.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "datos"}.xlsx`);
}

/** A result the assistant chose to show: a compact table with its title, size, Excel download and a link to Analítica. */
export function DataBlockView({ block }: { block: DataBlock }) {
  const href = block.tablas.length === 1 ? `/analytics?view=tablas&table=${encodeURIComponent(block.tablas[0])}` : null;
  return <div className="mt-2 overflow-hidden rounded-xl border border-slate-200 bg-white">
    <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-2">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-[#0A58FF]/10 text-[#0A58FF]"><Table2 className="size-3.5" /></span>
      <p className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-900">{block.titulo}</p>
      <span className="shrink-0 text-[11px] tabular-nums text-slate-500">
        {block.truncado ? `${block.filas.length.toLocaleString("es-ES")} de ${block.total.toLocaleString("es-ES")}` : `${block.total.toLocaleString("es-ES")} ${block.total === 1 ? "fila" : "filas"}`}</span>
      <button type="button" onClick={() => void downloadExcel(block)} title="Descargar en Excel (todas las filas)"
        className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium text-[#0A58FF] hover:bg-[#0A58FF]/5"><Download className="size-3.5" />Descargar Excel</button>
    </div>
    <div className="max-h-80 overflow-auto">
      <table className="w-full border-collapse text-xs">
        <thead className="sticky top-0 bg-slate-50 text-slate-500"><tr>
          {block.columnas.map(c => <th key={c.key} className={cn("whitespace-nowrap px-3 py-2 text-left font-semibold", right(c.kind) && "text-right")}>{c.label}</th>)}
        </tr></thead>
        <tbody>{block.filas.slice(0, SHOWN).map((r, i) => <tr key={i} className="border-t border-slate-100">
          {block.columnas.map(c => <td key={c.key} className={cn("px-3 py-1.5 text-slate-700", right(c.kind) ? "whitespace-nowrap text-right tabular-nums" : c.kind === "date" && "whitespace-nowrap")}>{show(r[c.key] ?? null, c.kind)}</td>)}
        </tr>)}
        {!block.filas.length && <tr><td colSpan={block.columnas.length} className="px-3 py-6 text-center text-slate-500">Sin resultados.</td></tr>}</tbody>
      </table>
    </div>
    {block.filas.length > SHOWN && <p className="border-t border-slate-100 px-3 py-1.5 text-[11px] text-slate-500">Se ven {SHOWN} de {block.filas.length.toLocaleString("es-ES")} filas; el Excel las lleva todas.</p>}
    {href && <div className="border-t border-slate-100 px-3 py-1.5 text-right">
      <Link href={href} target="_blank" rel="noopener" className="text-[11px] font-medium text-[#0A58FF] hover:underline">Abrir la tabla en Analítica →</Link></div>}
  </div>;
}
