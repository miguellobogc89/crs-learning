/**
 * «Documentación»: a sheet or a read table shown as it is, split into the tables it really holds. Pure.
 *
 * Rules (no AI): empty rows separate tables; a first row with a single text (or a number and a text, «1 HELADO FRESA»)
 * is that table's title; a row of only texts followed by a row with numbers is its header. Columns that are empty in a
 * whole table are dropped. A table without a header gets «Columna 1, 2…».
 */
export type DocTable = { titulo: string | null; columnas: string[]; filas: string[][]; numericas: boolean[] };

const clean = (v: unknown) => (v === null || v === undefined ? "" : String(v)).trim();
export const isNumber = (v: string) => /^[-+]?[\d.,]+\s?(%|€)?$/.test(v) && /\d/.test(v);
const filled = (row: string[]) => row.filter(Boolean);

function isTitle(row: string[]) {
  const f = filled(row);
  if (f.length === 1) return !isNumber(f[0]);
  return f.length === 2 && /^\d+$/.test(f[0]) && !isNumber(f[1]);
}

export function splitTables(raw: (string | null)[][], header?: (string | null)[]): DocTable[] {
  const rows = [...(header && header.some(h => clean(h)) ? [header] : []), ...raw].map(r => r.map(clean));
  const blocks: string[][][] = [];
  let cur: string[][] = [];
  for (const r of rows) {
    if (!filled(r).length) { if (cur.length) blocks.push(cur); cur = []; }
    else cur.push(r);
  }
  if (cur.length) blocks.push(cur);

  return blocks.map(block => {
    const titles: string[] = [];
    let i = 0;
    while (i < block.length - 1 && isTitle(block[i])) { titles.push(filled(block[i]).join(" · ")); i++; }
    let body = block.slice(i);
    let head: string[] | null = null;
    if (body.length > 1 && filled(body[0]).length > 1 && filled(body[0]).every(v => !isNumber(v)) && body[1].some(isNumber)) {
      head = body[0]; body = body.slice(1);
    }
    const width = Math.max(...[head ?? [], ...body].map(r => r.length));
    const used = Array.from({ length: width }, (_, j) => j).filter(j => (head?.[j] ?? "") || body.some(r => r[j]));
    const columnas = used.map((j, k) => head?.[j] || `Columna ${k + 1}`);
    const filas = body.map(r => used.map(j => r[j] ?? ""));
    const numericas = used.map((_, k) => filas.some(r => r[k]) && filas.every(r => !r[k] || isNumber(r[k])));
    return { titulo: titles.length ? titles.join(" — ") : null, columnas, filas, numericas };
  });
}

/** Plain text of a document (for the assistant): each table as «título», header and rows separated by « | ». */
export function tablesText(tables: DocTable[]) {
  return tables.map(t => [t.titulo, t.columnas.join(" | "), ...t.filas.map(r => r.join(" | "))].filter(Boolean).join("\n")).join("\n\n");
}
