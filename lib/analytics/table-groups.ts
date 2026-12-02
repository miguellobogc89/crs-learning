/**
 * The sections of the tables menu, so a business with many tables finds them by what they are about. Pure: a table's
 * key, name and (for tables made from documents) its analytics category in, its section out. Works for any business:
 * the base tables have a fixed place; the rest go by their category and name, else to «Otras».
 */
export const TABLE_GROUPS = ["Compras", "Ventas", "Personal", "Suministros y local", "Banco", "Producción", "Otras"] as const;
export type TableGroup = (typeof TABLE_GROUPS)[number];

const BASE: Record<string, TableGroup> = { facturas: "Compras", compras: "Compras", empresas: "Compras", suministros: "Suministros y local", ventas: "Ventas" };
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function tableGroup(key: string, label: string, categoria?: string | null): TableGroup {
  if (BASE[key]) return BASE[key];
  const name = fold(label);
  if (/banc|movimient|extracto/.test(name)) return "Banco";
  if (/recet|escandall|elaboraci|produccion/.test(name)) return "Producción";
  if (categoria === "personal" || /nomina|seguro social|cotizacion|trabajador|personal/.test(name)) return "Personal";
  if (categoria === "alquiler" || categoria === "suministros" || /alquiler|suministro|luz|agua|telefon/.test(name)) return "Suministros y local";
  if (categoria === "compras" || /catalogo|materia|producto|proveedor|compra|articulo/.test(name)) return "Compras";
  return "Otras";
}
