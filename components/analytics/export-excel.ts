import type { CellValue, Column } from "@/lib/analytics/compute";

/**
 * «Descargar Excel» of an Analítica table: the rows as the person sees them (search, filters and order applied, every
 * page) and the visible columns in their order, titles included. Numbers stay numbers and dates real dates, so the
 * sheet can be summed and filtered; a document becomes a «Ver» link to it.
 */
export async function downloadTableExcel(title: string, columns: Column[], rows: Record<string, CellValue>[]) {
  const XLSX = await import("xlsx");
  const value = (v: CellValue, c: Column): string | number | Date | null => {
    if (v === null || v === undefined || v === "") return null;
    if (c.kind === "document") return "Ver";
    if (typeof v === "boolean") return v ? "Sí" : "No";
    if (c.kind === "date" && typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) return new Date(`${v.slice(0, 10)}T00:00:00`);
    return v;
  };
  const sheet = XLSX.utils.aoa_to_sheet([columns.map(c => c.label), ...rows.map(r => columns.map(c => value(r[c.key] ?? null, c)))],
    { cellDates: true, dateNF: "dd/mm/yyyy" });
  // Links to the original documents, and amounts and prices with the decimals the table shows.
  columns.forEach((c, ci) => rows.forEach((r, ri) => {
    const cell = sheet[XLSX.utils.encode_cell({ r: ri + 1, c: ci })];
    if (!cell) return;
    if (c.kind === "document" && typeof r[c.key] === "string") cell.l = { Target: `${window.location.origin}/api/knowledge/intake/files/${r[c.key]}` };
    else if (c.kind === "money" && typeof cell.v === "number") cell.z = Math.abs(cell.v) > 0 && Math.abs(cell.v) < 0.1 ? '#,##0.00###" €"' : '#,##0.00" €"';
  }));
  sheet["!cols"] = columns.map(c => ({ wch: Math.min(45, Math.max(10, c.label.length + 2)) }));
  sheet["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: Math.max(0, columns.length - 1) } }) };
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, title.slice(0, 31).replace(/[\\/?*[\]:]/g, "") || "Datos");
  XLSX.writeFile(book, `${title.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "tabla"}.xlsx`);
}
