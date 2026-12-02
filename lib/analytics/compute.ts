import { supplyBills } from "./supplies";
import type { AnalyticsData, CustomTable, Row } from "./data";
import { extraCopies } from "@/lib/knowledge/intake/writer/duplicates";
import { normalizePurchases, packCells, PURCHASE_COLUMNS, purchaseCatalog, purchaseCells } from "@/lib/purchases/analytics";
import { LIVE_CATALOG_FIELDS, LIVE_CATALOG_LABELS, liveCatalog, type LiveCatalog, type PurchaseHistoryRow } from "@/lib/purchases/catalog";

/**
 * Pure analytics over the workspace's records: income and expenses, costs by category, products and prices,
 * electricity, and the "useful tables" (no relation or tax tables). Amounts are the values as stored (decimal
 * strings); nothing is invented: invoices without a usable date or amount are counted apart.
 *
 * Income or expense: an invoice marked "emitida" is income and one marked "recibida" an expense; otherwise it is
 * income when its issuer is one of the workspace's own companies ("Mi empresa"), and an expense in any other case.
 */
export const CATEGORIES = [
  { key: "suministros", label: "Suministros" }, { key: "compras", label: "Compras" }, { key: "servicios", label: "Servicios" },
  { key: "alquiler", label: "Alquiler" }, { key: "personal", label: "Personal" }, { key: "impuestos", label: "Impuestos" },
  { key: "rectificativas", label: "Rectificativas" }, { key: "otros", label: "Otros" },
] as const;
export type CategoryKey = (typeof CATEGORIES)[number]["key"];
export const SUBCATEGORY_LABEL: Record<string, string> = {
  electricidad: "Electricidad", gas: "Gas", agua: "Agua", telecomunicaciones: "Telecomunicaciones", compra_articulos: "Compra de artículos",
  ticket: "Tickets", servicios_profesionales: "Servicios profesionales", alquiler: "Alquiler", rectificativa_abono: "Abonos", sin_subtipo: "Sin detalle",
};

export const num = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v);
  return null;
};
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const month = (v: unknown) => { const d = str(v); return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d.slice(0, 7) : null; };
const round = (n: number) => Math.round(n * 100) / 100;
const truthy = (v: unknown) => v === true || v === "true";

export const MONTH_LABEL = (m: string) => {
  const [y, mm] = m.split("-").map(Number);
  return `${["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"][mm - 1]} ${String(y).slice(2)}`;
};
const addMonths = (m: string, delta: number) => {
  const [y, mm] = m.split("-").map(Number);
  const d = new Date(Date.UTC(y, mm - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

function indexes(data: AnalyticsData) {
  const byId = new Map<string, Row>([...data.invoices, ...data.lines, ...data.companies, ...data.supplies, ...data.consumption].map(r => [r.id, r]));
  const issuerOf = new Map(data.relations.invoice_issuer.map(([company, invoice]) => [invoice, company]));
  const customerOf = new Map(data.relations.invoice_customer.map(([company, invoice]) => [invoice, company]));
  const invoiceOfLine = new Map(data.relations.invoice_lines.map(([invoice, line]) => [line, invoice]));
  const invoiceOfConsumption = new Map(data.relations.invoice_energy_consumption.map(([invoice, c]) => [c, invoice]));
  const supplyOfInvoice = new Map(data.relations.invoice_supply_point.map(([supply, invoice]) => [invoice, supply]));
  const holderOfSupply = new Map(data.relations.supply_point_holder.map(([company, supply]) => [supply, company]));
  const own = new Set(data.companies.filter(c => truthy(c.values.is_own_company)).map(c => c.id));
  return { byId, issuerOf, customerOf, invoiceOfLine, invoiceOfConsumption, supplyOfInvoice, holderOfSupply, own };
}
type Ix = ReturnType<typeof indexes>;

/** How a company reads everywhere: its alias (trade name, «La Oveja Negra») when it has one, else its legal name. */
const companyName = (r: Row | undefined) => r ? str(r.values.trade_name) ?? str(r.values.legal_name) ?? str(r.values.tax_identifier) ?? "Sin nombre" : null;
const invoiceAmount = (inv: Row) => num(inv.values.total_amount) ?? num(inv.values.net_amount);
const category = (inv: Row): CategoryKey => {
  const c = str(inv.values.expense_category);
  return (CATEGORIES.some(x => x.key === c) ? c : "otros") as CategoryKey;
};

/** "emitida"/"recibida" as marked by the person win; otherwise an invoice issued by "Mi empresa" is income. */
export function isIncome(inv: Row, ix: { issuerOf: Map<string, string>; customerOf: Map<string, string>; own: Set<string> }): boolean {
  const direction = str(inv.values.direction)?.toLowerCase() ?? "";
  if (/emitid|venta|ingreso|issued|sale/.test(direction)) return true;
  if (/recibid|compra|gasto|received|purchase/.test(direction)) return false;
  const issuer = ix.issuerOf.get(inv.id), customer = ix.customerOf.get(inv.id);
  // Issued by my company AND addressed to someone else. "From me to me" is a misread issuer (e.g. a utility bill
  // where the holder was taken as issuer): it stays an expense until the person fixes it.
  return !!issuer && ix.own.has(issuer) && !(customer && ix.own.has(customer));
}

// ---------- period ----------
/**
 * Period of the dashboard: the last `monthsBack` months with data (default), or a calendar `year` (January to
 * December; the current year stops at the current month, so future months are not shown as zero).
 */
export type Period = number | { monthsBack?: number; year?: number; today?: Date };

/** Costs from template tables marked "sumar como gasto" (payslips, rent receipts…): one per record with date and amount. */
export function templateCosts(data: AnalyticsData): { month: string; amount: number; category: CategoryKey; templateId: string; label: string }[] {
  return (data.templates ?? []).filter(t => t.analitica.sumar && t.analitica.importe && t.analitica.fecha).flatMap(t => t.rows.flatMap(r => {
    const m = month(r.values[t.analitica.fecha!]), amount = num(r.values[t.analitica.importe!]);
    const category = (CATEGORIES.some(c => c.key === t.analitica.categoria) ? t.analitica.categoria : "otros") as CategoryKey;
    return m && amount !== null ? [{ month: m, amount, category, templateId: t.id, label: t.nombre }] : [];
  }));
}

const datedInvoices = (data: AnalyticsData) => data.invoices.filter(i => month(i.values.issue_date) && invoiceAmount(i) !== null);

/** Years with dated invoices (income or expense), most recent first (the year selector). */
export function availableYears(data: AnalyticsData): number[] {
  return [...new Set(datedInvoices(data).map(i => Number(month(i.values.issue_date)!.slice(0, 4))))].sort((a, b) => b - a);
}

export function periodMonths(data: AnalyticsData, period: Period = 12): string[] {
  const { monthsBack = 12, year, today = new Date() } = typeof period === "number" ? { monthsBack: period } : period;
  const all = datedInvoices(data).map(i => month(i.values.issue_date)!).sort();
  const latest = all.at(-1) ?? null, earliest = all[0] ?? null;
  const months: string[] = [];
  if (year) {
    const now = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
    for (let mm = 1; mm <= 12; mm++) {
      const m = `${year}-${String(mm).padStart(2, "0")}`;
      if (year === today.getFullYear() && m > now && (!latest || m > latest)) break;
      months.push(m);
    }
  } else if (latest && earliest) {
    let m = latest;
    for (let i = 0; i < monthsBack && m >= earliest; i++) { months.unshift(m); m = addMonths(m, -1); }
  }
  return months;
}

// ---------- costs (also the classic dashboard) ----------
export type Dashboard = {
  months: string[];
  spend: { month: string; values: Record<CategoryKey, number>; total: number }[];
  categories: CategoryKey[];
  kpis: { totalSpend: number; invoices: number; suppliers: number; monthlyAverage: number; lastMonth: string | null; lastMonthSpend: number; previousMonthSpend: number };
  topSuppliers: { name: string; spend: number; invoices: number }[];
  topProducts: { name: string; quantity: number; spend: number; lines: number }[];
  electricity: { month: string; kwh: number }[];
  subcategories: { key: string; label: string; category: CategoryKey; total: number; invoices: number }[];
  excluded: { withoutDate: number; withoutAmount: number; withoutCategory: number };
};

/** kWh per month the billed period ends (a printed total wins over the sum of its periods, never both). */
export function electricityByMonth(data: AnalyticsData): { month: string; kwh: number }[] {
  const ix = indexes(data);
  const kwhByMonth = new Map<string, { total: number | null; periods: number }>();
  for (const c of data.consumption) {
    const invoice = ix.byId.get(ix.invoiceOfConsumption.get(c.id) ?? "");
    const m = invoice ? month(invoice.values.period_end) ?? month(invoice.values.issue_date) : null;
    const kwh = num(c.values.energy_kwh);
    if (!m || kwh === null) continue;
    const entry = kwhByMonth.get(m) ?? { total: null, periods: 0 };
    if (/total/i.test(str(c.values.period) ?? "")) entry.total = (entry.total ?? 0) + kwh; else entry.periods += kwh;
    kwhByMonth.set(m, entry);
  }
  return [...kwhByMonth].map(([m, e]) => ({ month: m, kwh: round(e.total ?? e.periods) })).sort((a, b) => a.month.localeCompare(b.month));
}

type ProductLine = { key: string; name: string; month: string; date: string | null; quantity: number | null; unitPrice: number | null; amount: number; supplier: string | null };

/** Purchase lines that are products (not supply concepts nor sales), with their real date. */
function productLines(data: AnalyticsData, ix: Ix): ProductLine[] {
  const out: ProductLine[] = [];
  for (const line of data.lines) {
    const name = str(line.values.description);
    const amount = num(line.values.line_total_with_tax) ?? num(line.values.line_total);
    const invoice = ix.byId.get(ix.invoiceOfLine.get(line.id) ?? "");
    const date = str(line.values.source_ticket_date) ?? (invoice ? str(invoice.values.issue_date) : null);
    const m = month(date);
    if (!name || amount === null || !m) continue;
    if (invoice && (category(invoice) === "suministros" || isIncome(invoice, ix))) continue;
    out.push({ key: name.toLocaleLowerCase("es").replace(/\s+/g, " "), name, month: m, date, quantity: num(line.values.quantity),
      unitPrice: num(line.values.unit_price_with_tax) ?? num(line.values.unit_price), amount,
      supplier: invoice ? ix.issuerOf.get(invoice.id) ?? null : null });
  }
  return out;
}

export function computeDashboard(data: AnalyticsData, period: Period = 12): Dashboard {
  const ix = indexes(data);
  const months = periodMonths(data, period);
  const expenses = data.invoices.filter(i => !isIncome(i, ix));
  const dated = expenses.filter(i => month(i.values.issue_date) && invoiceAmount(i) !== null);
  const inRange = dated.filter(i => months.includes(month(i.values.issue_date)!));
  const extra = templateCosts(data).filter(c => months.includes(c.month));
  const spend = months.map(m => {
    const values = Object.fromEntries(CATEGORIES.map(c => [c.key, 0])) as Record<CategoryKey, number>;
    for (const inv of inRange.filter(i => month(i.values.issue_date) === m)) values[category(inv)] += invoiceAmount(inv)!;
    for (const c of extra.filter(x => x.month === m)) values[c.category] += c.amount;
    for (const k of Object.keys(values) as CategoryKey[]) values[k] = round(values[k]);
    return { month: m, values, total: round(Object.values(values).reduce((a, b) => a + b, 0)) };
  });
  const categories = CATEGORIES.map(c => c.key).filter(k => spend.some(s => s.values[k] !== 0));

  const suppliers = new Map<string, { name: string; spend: number; invoices: number }>();
  const subcats = new Map<string, { key: string; label: string; category: CategoryKey; total: number; invoices: number }>();
  for (const inv of inRange) {
    const company = ix.byId.get(ix.issuerOf.get(inv.id) ?? "");
    const key = company?.id ?? "sin-emisor";
    const entry = suppliers.get(key) ?? { name: companyName(company) ?? "Sin emisor identificado", spend: 0, invoices: 0 };
    entry.spend = round(entry.spend + invoiceAmount(inv)!); entry.invoices++;
    suppliers.set(key, entry);
    const sub = str(inv.values.expense_subcategory) ?? "sin_subtipo";
    const s = subcats.get(sub) ?? { key: sub, label: SUBCATEGORY_LABEL[sub] ?? sub.replace(/_/g, " "), category: category(inv), total: 0, invoices: 0 };
    s.total = round(s.total + invoiceAmount(inv)!); s.invoices++;
    subcats.set(sub, s);
  }

  for (const c of extra) {
    const s = subcats.get(`plantilla:${c.templateId}`) ?? { key: `plantilla:${c.templateId}`, label: c.label, category: c.category, total: 0, invoices: 0 };
    s.total = round(s.total + c.amount); s.invoices++;
    subcats.set(s.key, s);
  }

  const products = new Map<string, { name: string; quantity: number; spend: number; lines: number }>();
  for (const l of productLines(data, ix).filter(l => months.includes(l.month))) {
    const entry = products.get(l.key) ?? { name: l.name, quantity: 0, spend: 0, lines: 0 };
    entry.quantity = round(entry.quantity + (l.quantity ?? 0)); entry.spend = round(entry.spend + l.amount); entry.lines++;
    products.set(l.key, entry);
  }

  const totalSpend = round(spend.reduce((a, s) => a + s.total, 0));
  const lastMonth = months.at(-1) ?? null;
  return {
    months, spend, categories,
    kpis: { totalSpend, invoices: inRange.length, suppliers: new Set(inRange.map(i => ix.issuerOf.get(i.id)).filter(Boolean)).size,
      monthlyAverage: months.length ? round(totalSpend / months.length) : 0, lastMonth,
      lastMonthSpend: spend.at(-1)?.total ?? 0, previousMonthSpend: spend.at(-2)?.total ?? 0 },
    topSuppliers: [...suppliers.values()].sort((a, b) => b.spend - a.spend).slice(0, 6),
    topProducts: [...products.values()].sort((a, b) => b.spend - a.spend).slice(0, 8),
    electricity: electricityByMonth(data).filter(e => months.includes(e.month)),
    subcategories: [...subcats.values()].sort((a, b) => b.total - a.total),
    excluded: { withoutDate: expenses.filter(i => !month(i.values.issue_date)).length,
      withoutAmount: expenses.filter(i => month(i.values.issue_date) && invoiceAmount(i) === null).length,
      withoutCategory: expenses.filter(i => !str(i.values.expense_category)).length },
  };
}

// ---------- overview and income ----------
export type Overview = {
  months: string[];
  perMonth: { month: string; ingresos: number; gastos: number }[];
  totals: { ingresos: number; gastos: number; resultado: number; margen: number | null };
  invoices: { ingresos: number; gastos: number };
  hasOwnCompany: boolean;
};

export function computeOverview(data: AnalyticsData, period: Period = 12): Overview {
  const ix = indexes(data);
  const months = periodMonths(data, period);
  const perMonth = months.map(m => ({ month: m, ingresos: 0, gastos: 0 }));
  const counts = { ingresos: 0, gastos: 0 };
  for (const inv of datedInvoices(data)) {
    const slot = perMonth.find(p => p.month === month(inv.values.issue_date));
    if (!slot) continue;
    const income = isIncome(inv, ix);
    if (income) { slot.ingresos = round(slot.ingresos + invoiceAmount(inv)!); counts.ingresos++; }
    else { slot.gastos = round(slot.gastos + invoiceAmount(inv)!); counts.gastos++; }
  }
  for (const c of templateCosts(data)) {
    const slot = perMonth.find(p => p.month === c.month);
    if (slot) { slot.gastos = round(slot.gastos + c.amount); counts.gastos++; }
  }
  const ingresos = round(perMonth.reduce((a, p) => a + p.ingresos, 0)), gastos = round(perMonth.reduce((a, p) => a + p.gastos, 0));
  return { months, perMonth, totals: { ingresos, gastos, resultado: round(ingresos - gastos), margen: ingresos ? round((ingresos - gastos) / ingresos * 100) : null },
    invoices: counts, hasOwnCompany: ix.own.size > 0 };
}

export type IncomeView = {
  months: string[];
  perMonth: { month: string; total: number }[];
  total: number; invoices: number; averageInvoice: number;
  customers: { name: string; total: number; invoices: number }[];
  recent: { fecha: string | null; cliente: string; numero: string | null; total: number | null; documento: string | null }[];
  hasOwnCompany: boolean;
};

export function computeIncome(data: AnalyticsData, period: Period = 12): IncomeView {
  const ix = indexes(data);
  const months = periodMonths(data, period);
  const income = datedInvoices(data).filter(i => isIncome(i, ix) && months.includes(month(i.values.issue_date)!));
  const perMonth = months.map(m => ({ month: m, total: round(income.filter(i => month(i.values.issue_date) === m).reduce((a, i) => a + invoiceAmount(i)!, 0)) }));
  const customers = new Map<string, { name: string; total: number; invoices: number }>();
  for (const inv of income) {
    const company = ix.byId.get(ix.customerOf.get(inv.id) ?? "");
    const key = company?.id ?? "sin-cliente";
    const entry = customers.get(key) ?? { name: companyName(company) ?? "Cliente sin identificar", total: 0, invoices: 0 };
    entry.total = round(entry.total + invoiceAmount(inv)!); entry.invoices++;
    customers.set(key, entry);
  }
  const total = round(income.reduce((a, i) => a + invoiceAmount(i)!, 0));
  return { months, perMonth, total, invoices: income.length, averageInvoice: income.length ? round(total / income.length) : 0,
    customers: [...customers.values()].sort((a, b) => b.total - a.total),
    recent: [...income].sort((a, b) => String(b.values.issue_date).localeCompare(String(a.values.issue_date))).slice(0, 8).map(i => ({
      fecha: str(i.values.issue_date), cliente: companyName(ix.byId.get(ix.customerOf.get(i.id) ?? "")) ?? "Cliente sin identificar",
      numero: str(i.values.invoice_number), total: invoiceAmount(i), documento: data.documents?.[i.id]?.fileId ?? null })),
    hasOwnCompany: ix.own.size > 0 };
}

// ---------- products ----------
export type ProductsView = {
  months: string[];
  distinct: number; lines: number; spend: number; suppliers: number;
  bySpend: { name: string; spend: number; quantity: number; lines: number }[];
  byQuantity: { name: string; spend: number; quantity: number; lines: number }[];
  /** Products bought at least twice with a unit price: first and last price in the period, and the change. */
  prices: { name: string; first: number; last: number; min: number; max: number; change: number; purchases: number; suppliers: number }[];
  /** Who the products are bought from (product lines only). */
  bySupplier: { name: string; spend: number; products: number }[];
};

export function computeProducts(data: AnalyticsData, period: Period = 12): ProductsView {
  const ix = indexes(data);
  const months = periodMonths(data, period);
  const lines = productLines(data, ix).filter(l => months.includes(l.month));
  const groups = new Map<string, ProductLine[]>();
  for (const l of lines) groups.set(l.key, [...(groups.get(l.key) ?? []), l]);
  const totals = [...groups.values()].map(g => ({ name: g[0].name, spend: round(g.reduce((a, l) => a + l.amount, 0)),
    quantity: round(g.reduce((a, l) => a + (l.quantity ?? 0), 0)), lines: g.length }));
  const prices = [...groups.values()].map(g => {
    const priced = g.filter(l => l.unitPrice !== null && l.unitPrice > 0).sort((a, b) => String(a.date).localeCompare(String(b.date)));
    if (priced.length < 2) return null;
    const values = priced.map(l => l.unitPrice!);
    const first = values[0], last = values.at(-1)!;
    return { name: g[0].name, first, last, min: Math.min(...values), max: Math.max(...values), change: round((last - first) / first * 100),
      purchases: priced.length, suppliers: new Set(g.map(l => l.supplier).filter(Boolean)).size };
  }).filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
  const supplierTotals = new Map<string, { name: string; spend: number; products: Set<string> }>();
  for (const l of lines) {
    const key = l.supplier ?? "sin-emisor";
    const entry = supplierTotals.get(key) ?? { name: companyName(ix.byId.get(l.supplier ?? "")) ?? "Sin emisor identificado", spend: 0, products: new Set<string>() };
    entry.spend = round(entry.spend + l.amount); entry.products.add(l.key);
    supplierTotals.set(key, entry);
  }
  return { months, distinct: groups.size, lines: lines.length, spend: round(lines.reduce((a, l) => a + l.amount, 0)),
    bySupplier: [...supplierTotals.values()].map(s => ({ name: s.name, spend: s.spend, products: s.products.size })).sort((a, b) => b.spend - a.spend),
    suppliers: new Set(lines.map(l => l.supplier).filter(Boolean)).size,
    bySpend: [...totals].sort((a, b) => b.spend - a.spend), byQuantity: [...totals].sort((a, b) => b.quantity - a.quantity), prices };
}

// ---------- useful tables (no relation or tax tables) ----------
export type CellValue = string | number | boolean | null;
/** `edit`: the cell can be changed from the table (field of the record behind the row, `_id`/`_rev`/`_type`). */
export type Column = { key: string; label: string; kind?: "money" | "number" | "date" | "text" | "document" | "boolean";
  /** Offered as a filter above the table (columns with a few repeated values). */
  filter?: boolean;
  /** Link column: the table its values point to. */
  link?: string;
  /** The person is expected to fill it (rows with it empty are «por completar»). */
  completar?: boolean;
  /** The cell lists several values joined with « · »: each one is offered (and filtered) on its own. */
  multi?: boolean;
  /** What the column holds exactly, shown when hovering its header. */
  hint?: string;
  /** Short text (units, types, codes) centred like the figures; long names stay on the left. */
  align?: "center";
  /** Out of sight unless the person shows it in «Ajustes» (columns still under review). */
  defaultHidden?: boolean;
  /** Shown after every number of the column («20 %»). */
  suffix?: string;
  /** A number shown with the unit of its row («30 L»): the row key holding the unit. */
  unitKey?: string;
  /** Default width in pixels (the person can drag it; theirs is remembered in their view). */
  width?: number;
  edit?: { field: string; type: "text" | "number" | "date" | "select" | "boolean" | "party" | "link"; options?: { value: string; label: string }[] } };
/** `title`: the column that names each row (used to point at rows: links, the assistant). Rows of records carry `_id`. */
export type Table = { key: string; label: string; description: string; columns: Column[]; rows: Record<string, CellValue>[]; title?: string;
  /** The product catalog: every purchase of each row (by `_id`), opened under the row. */
  history?: Record<string, PurchaseHistoryRow[]> };
/** «2026-07-31» → «31/07/2026». */
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** The base tables. No table of monthly totals (the old «Consumo eléctrico»): tables hold one record per document, and
 * Suministros carries the kWh of each bill; the Panel keeps the kWh chart. */
export const TABLE_KEYS = ["facturas", "compras", "empresas", "suministros", "ventas"] as const;
/** Edits allowed from Analítica (record type → fields). Anything else is changed in Tablas of the engine. */
export const EDITABLE: Record<string, Record<string, "text" | "alias" | "boolean" | "direction" | "category">> = {
  company: { legal_name: "text", trade_name: "alias", is_own_company: "boolean" },
  invoice: { direction: "direction", expense_category: "category" },
};
/** Plain fields of base records that can be corrected from Analítica (validated by the field's own type). */
export const PLAIN_EDITABLE: Record<string, string[]> = {
  invoice: ["invoice_number", "issue_date", "net_amount", "tax_amount", "total_amount"],
  invoice_line: ["description", "quantity", "unit", "unit_price", "unit_price_with_tax", "discount_amount", "line_total", "line_total_with_tax", "product_reference", "source_ticket_date"],
};

/** Every table of the workspace: the base ones, those made from documents and those created with the assistant. */
export function allTableKeys(data: AnalyticsData): string[] {
  return [...TABLE_KEYS, ...(data.templates ?? []).map(t => `plantilla:${t.id}`), ...(data.custom ?? []).map(t => `tabla:${t.typeKey}`)];
}

/** A table with its link columns (each row shows the name of the row it points to; `_link_<col>` keeps its id). */
export function buildTable(data: AnalyticsData, key: string, options: { screen?: boolean } = {}): Table {
  const table = withLinks(data, buildBaseTable(data, key));
  // On screen «Productos comprados» has only the business's columns; the assistant still reads them all.
  if (key === "compras") return applyLayout(table, PURCHASES_LAYOUT, undefined, options.screen);
  return key === `tabla:${purchaseCatalog(data)?.catalog.typeKey}` ? catalogLayout(table) : table;
}

/** A table's visible columns, in order and with the names the business uses; the rest stay, out of sight. */
type LayoutColumn = { key: string; label: string; hint?: string; width?: number; align?: "center"; kind?: Column["kind"]; suffix?: string };
function applyLayout(table: Table, layout: LayoutColumn[], virtual: (key: string) => Column | undefined = () => undefined, only = false): Table {
  const at = (k: string) => table.columns.find(c => c.key === k) ?? virtual(k);
  const first = layout.flatMap(l => { const c = at(l.key); return c ? [{ ...c, label: l.label, ...(l.hint ? { hint: l.hint } : {}), ...(l.width ? { width: l.width } : {}),
    ...(l.align ? { align: l.align } : {}), ...(l.kind ? { kind: l.kind } : {}), ...(l.suffix ? { suffix: l.suffix } : {}), defaultHidden: false }] : []; });
  const rest = table.columns.filter(c => !layout.some(l => l.key === c.key)).map(c => ({ ...c, defaultHidden: true }));
  return { ...table, columns: only ? first : [...first, ...rest] };
}

/** «Productos comprados»: one row per purchase, with the columns the business asked for. */
const PURCHASES_LAYOUT: LayoutColumn[] = [
  { key: "producto", label: "Producto", width: 280 },
  { key: "fecha", label: "Fecha" },
  { key: "proveedor", label: "Proveedor", width: 200 },
  { key: "envases", label: "Envases", width: 90, hint: "Cuántos envases se compraron. Si está mal, corrígelo aquí." },
  { key: "contenido", label: "Cantidad (contenido del envase)", width: 150, hint: "Lo que trae cada envase." },
  { key: "cantidad_total", label: "Cantidad total", width: 120, hint: "Total comprado: envases × contenido del envase." },
  { key: "ud_total", label: "Ud.", width: 70 },
  { key: "precio_unitario", label: "Precio Ud. (sin IVA)", width: 140, hint: "Precio de un kg, L o ud., sin IVA y antes del descuento." },
  { key: "dto_pct", label: "Dto %", width: 80 },
  { key: "precio_ud", label: "Precio Ud. final (con dto. y sin IVA)", width: 210, hint: "Lo que costó de verdad un kg, L o ud.: con el descuento y sin IVA." },
  { key: "importe", label: "Importe S/I", width: 120, hint: "Precio total sin IVA." },
  { key: "importe_iva", label: "Importe I/I", width: 120, hint: "Precio total con IVA." },
  { key: "alias", label: "Alias" },
  { key: "producto_catalogo", label: "Producto del catálogo", width: 220 },
  { key: "documento", label: "Documento", hint: "Abre la factura." },
  { key: "revisar", label: "Revisar", width: 180 },
];

/**
 * The product catalog as the person reads it: a price list, one row per product. Its price, the pack it comes in and
 * what to complete; quantities bought live in «Productos comprados». The other columns stay, out of sight.
 */
const CATALOG_LAYOUT: LayoutColumn[] = [
  { key: "producto", label: "Producto", width: 280, hint: "El producto, tal como lo factura el proveedor." },
  { key: "ultima_compra", label: "Fecha", kind: "date", hint: "Fecha de la última compra." },
  { key: "proveedor", label: "Proveedor", width: 200, hint: "A quién se le compra." },
  { key: "envases_total", label: "Envases", width: 90, hint: "Envases comprados en total (sin regalos)." },
  { key: "envase", label: "Cantidad (contenido del envase)", width: 150, hint: "Lo que trae cada envase." },
  { key: "cantidad_total", label: "Cantidad total", width: 120, hint: "Total comprado (sin regalos): envases × contenido del envase." },
  { key: "ud_envase", label: "Ud.", width: 70, align: "center", hint: "Unidad: kg, L o ud." },
  { key: "precio_ud_tarifa", label: "Precio Ud. (sin IVA)", width: 140, hint: "Precio de un kg, L o ud. en la última compra, sin IVA y antes del descuento." },
  { key: "dto_pct", label: "Dto %", width: 80, suffix: "%", hint: "Descuento de la última compra (0 % si no hubo)." },
  { key: "precio_ud_final", label: "Precio Ud. final (con dto. y sin IVA)", width: 210, hint: "Lo que costó de verdad un kg, L o ud. en la última compra: con el descuento y sin IVA." },
  { key: "referencia", label: "Ref.", width: 90, align: "center", hint: "Código del producto del proveedor." },
  { key: "alias", label: "Alias", hint: "Nombre común del producto (el que se usa en las recetas)." },
  { key: "ultima_factura", label: "Documento", hint: "Abre la factura de la última compra." },
  { key: "aviso", label: "Revisar", width: 170, hint: "Qué hay que mirar: por completar, subida de tarifa, no cuadra, sin precio… Se puede filtrar." },
];
function catalogLayout(table: Table): Table {
  // «Ud.» is not a column of the table: it is the pack's unit, written the same way everywhere (kg, L, ud).
  const unit = (u: unknown) => { const t = typeof u === "string" ? u.trim().toLowerCase() : ""; return !t ? null : /^k/.test(t) ? "kg" : /^l/.test(t) ? "L" : /^u/.test(t) ? "ud" : t; };
  const laid = applyLayout(table, CATALOG_LAYOUT, k => k === "ud_envase" ? { key: k, label: "Ud." } : undefined);
  return { ...laid, rows: laid.rows.map(r => ({ ...r, ud_envase: unit(r.unidad) })) };
}

function withLinks(data: AnalyticsData, table: Table): Table {
  const links = (data.links ?? []).filter(l => l.from === table.key);
  if (!links.length) return table;
  const targets = new Map<string, Map<string, CellValue>>();
  const optionsOf = (to: string) => [...labelsOf(to)].map(([value, label]) => ({ value, label: label === null ? "(sin nombre)" : String(label) }))
    .sort((a, b) => a.label.localeCompare(b.label, "es", { numeric: true }));
  const labelsOf = (to: string) => {
    if (!targets.has(to)) {
      const target = buildBaseTable(data, to);
      targets.set(to, new Map(target.rows.filter(r => typeof r._id === "string").map(r => [r._id as string, target.title ? r[target.title] ?? null : null])));
    }
    return targets.get(to)!;
  };
  const columns = [...table.columns];
  const docAt = columns.findIndex(c => c.kind === "document");
  const linkColumns = links.map((l): Column => ({ key: l.columna, label: l.nombre, filter: true, link: l.to, ...(l.completar ? { completar: true } : {}),
    edit: { field: l.columna, type: "link", options: optionsOf(l.to) } }));
  columns.splice(docAt >= 0 ? docAt : columns.length, 0, ...linkColumns);
  const rows = table.rows.map(r => {
    if (typeof r._id !== "string") return r;
    const out = { ...r };
    for (const l of links) {
      const to = l.pairs.find(([from]) => from === r._id)?.[1] ?? null;
      out[l.columna] = to ? labelsOf(l.to).get(to) ?? null : null;
      out[`_link_${l.columna}`] = to;
    }
    return out;
  });
  return { ...table, columns, rows };
}

/**
 * Tables made by the person or the assistant have no hand-picked filters: a column gets one when its values repeat
 * (a state, a supplier, a unit: 2 to 40 distinct values, fewer than the rows), and «por completar» columns always,
 * so their empty rows can be found.
 */
export function withAutoFilters(table: Table): Table {
  const columns = table.columns.map(c => {
    if (c.filter || c.kind === "document") return c;
    if (c.completar) return { ...c, filter: true };
    if (c.kind === "money" || c.kind === "date" || c.kind === "number") return c;
    const values = new Set(table.rows.map(r => r[c.key]).filter(v => v !== null && v !== ""));
    return values.size >= 2 && values.size <= 40 && values.size < table.rows.length ? { ...c, filter: true } : c;
  });
  return { ...table, columns };
}

function customTable(key: string, t: CustomTable, live?: LiveCatalog | null): Table {
  const kind = (f: CustomTable["campos"][number]): Column["kind"] => f.type === "decimal" ? (f.money ? "money" : "number") : f.type === "integer" ? "number"
    : f.type === "date" ? "date" : f.type === "boolean" ? "boolean" : "text";
  const value = (f: CustomTable["campos"][number], v: unknown): CellValue => f.type === "decimal" || f.type === "integer" ? num(v) : f.type === "boolean" ? (v === true ? true : v === false ? false : null) : str(v);
  const title = t.titulo && t.campos.some(f => f.key === t.titulo) ? t.titulo : t.campos.find(f => f.type === "text")?.key;
  // The product catalog's purchase summary is computed from the purchases, not typed: shown live, not editable.
  const computed = live && live.typeKey === t.typeKey ? new Set<string>(LIVE_CATALOG_FIELDS) : null;
  // Live columns the table has no field for are shown anyway (after its own columns), never stored.
  const own = new Set(t.campos.map(f => f.key));
  const virtual = computed ? LIVE_CATALOG_FIELDS.filter(k => !own.has(k)) : [];
  return { key, label: t.nombre, description: t.descripcion || "Tabla creada con el asistente.", title,
    columns: [...t.campos.map((f): Column => ({ key: f.key, label: f.label, kind: kind(f), ...(f.completar ? { completar: true } : {}),
      ...(f.key === "aviso" && computed ? { multi: true, filter: true } : {}),
      ...(computed?.has(f.key) ? {} : { edit: { field: f.key, type: f.type === "boolean" ? "boolean" : f.type === "date" ? "date" : f.type === "decimal" || f.type === "integer" ? "number" : "text" } }) })),
      ...virtual.map((k): Column => ({ key: k, label: LIVE_CATALOG_LABELS[k].label, ...(LIVE_CATALOG_LABELS[k].kind ? { kind: LIVE_CATALOG_LABELS[k].kind } : {}),
        ...(k === "aviso" ? { multi: true, filter: true } : {}) }))],
    rows: t.rows.map(r => {
      const values = computed ? live!.values.get(r.id) ?? {} : {};
      return { _id: r.id, _rev: r.revision ?? null, ...Object.fromEntries(t.campos.map(f => [f.key, computed?.has(f.key) && f.key in values ? values[f.key as keyof typeof values] ?? null : value(f, r.values[f.key])])),
        ...Object.fromEntries(virtual.map(k => [k, values[k] ?? null])) };
    }),
    ...(computed ? { history: Object.fromEntries(live!.history) } : {}) };
}

/**
 * What a purchase line's quantity and tariff price measure («envase», «Kg», «L», «ud»): the unit read on the invoice
 * when it is one; otherwise what made the line add up (lib/purchases/rules): packs at a price per kilo, kilos at a
 * price per pack, or both in the same unit.
 */
export function lineUnits(read: string | null, line: { envase: number | null; unidadEnvase: "L" | "Kg" | "ud" | null } | undefined,
  n: { estado: string; caso?: string; unidades: number | null; cantidad_real: number | null } | undefined): { unidad: string | null; precio_por: string | null } {
  const measure = (u: string | null) => !u ? null : /^(l|lt|lts|litros?)\.?$/i.test(u.trim()) ? "L" : /^(kg|kgs|kilos?)\.?$/i.test(u.trim()) ? "Kg" : null;
  const env = line?.envase && line.unidadEnvase ? line.unidadEnvase : null;
  if (measure(read)) return { unidad: measure(read), precio_por: n?.caso === "precio_envase" ? "envase" : measure(read) };
  if (n?.caso === "envases" || n?.caso === "contenido") return { unidad: "envase", precio_por: env };
  if (n?.caso === "precio_envase") return { unidad: env, precio_por: "envase" };
  if (n?.estado === "regalo") return { unidad: read ?? (env ? "envase" : "ud"), precio_por: null };
  if (!n?.caso) return { unidad: read, precio_por: null };
  // Added up as read: quantity and price measure the same thing (kilos when the product is priced per kilo).
  const same = env && env !== "ud" && n.cantidad_real !== null && n.cantidad_real === n.unidades ? env : env ? "envase" : "ud";
  return { unidad: read ?? same, precio_por: read ?? same };
}

function buildBaseTable(data: AnalyticsData, key: string): Table {
  const ix = indexes(data);
  const custom = key.startsWith("tabla:") ? data.custom?.find(t => `tabla:${t.typeKey}` === key) : undefined;
  if (custom) return withAutoFilters(customTable(key, custom, purchaseCatalog(data)?.catalog.typeKey === custom.typeKey ? liveCatalog(data) : null));
  const template = key.startsWith("plantilla:") ? data.templates?.find(t => `plantilla:${t.id}` === key) : undefined;
  if (template) {
    const kind = (type: string): Column["kind"] => type === "decimal" ? "number" : type === "integer" ? "number" : type === "date" ? "date" : "text";
    const money = (k: string) => k === template.analitica.importe || /importe|total|bruto|neto|coste|cuota|irpf|base|liquido|líquido|pago/i.test(k);
    return withAutoFilters({ key, label: template.nombre, description: template.descripcion || "Tabla creada a partir de tus documentos.",
      title: template.campos.find(c => c.type === "text")?.key,
      columns: [...template.campos.map(c => ({ key: c.key, label: c.label, kind: c.type === "decimal" && money(c.key) ? "money" as const : kind(c.type),
        edit: { field: c.key, type: c.type === "date" ? "date" as const : c.type === "decimal" || c.type === "integer" ? "number" as const : "text" as const },
        ...(c.key === template.analitica.tercero ? { filter: true } : {}) })), { key: "documento", label: "Documento", kind: "document" as const }],
      rows: template.rows.map((r): Record<string, CellValue> => ({ _id: r.id, _rev: r.revision ?? null, ...Object.fromEntries(template.campos.map(c => [c.key, c.type === "decimal" || c.type === "integer" ? num(r.values[c.key]) : str(r.values[c.key])])),
        documento: data.documents?.[r.id]?.fileId ?? null }))
        .sort((a, b) => template.analitica.fecha ? String(b[template.analitica.fecha] ?? "").localeCompare(String(a[template.analitica.fecha] ?? "")) : 0) });
  }
  const label = (c: string) => CATEGORIES.find(x => x.key === c)?.label ?? c;
  const doc = (invoiceId: string | undefined) => (invoiceId && data.documents?.[invoiceId]?.fileId) || null;
  switch (key) {
    case "compras": {
      const { lines: purchaseLineList, normalized: purchases } = normalizePurchases(data);
      // What the product's configuration in the catalog says (pack content, VAT): set there once, it applies to every purchase.
      const lineOf = new Map(purchaseLineList.map(l => [l.id, l]));
      // The alias of each line comes from its product in the catalog (corrected there, it changes here too).
      const linked = purchaseCatalog(data);
      const aliasOf = new Map((linked?.catalog.rows ?? []).map(r => [r.id, str(r.values.alias)]));
      const pc = (k: string) => PURCHASE_COLUMNS.find(c => c.key === k)!;
      // Amount without VAT of a line: as read, corrected, or from the amount with VAT.
      const lineById = new Map(data.lines.map(l => [l.id, l]));
      const amountOf = (id: string) => { const l = lineById.get(id), n = purchases.get(id), pl = lineOf.get(id); if (!l) return null;
        const iva = pl ? pl.iva : num(l.values.tax_rate), conIva = num(l.values.line_total_with_tax);
        return num(l.values.line_total) ?? n?.importe_corregido ?? (conIva !== null && iva !== null ? Math.round(conIva / (1 + iva / 100) * 100) / 100 : null); };
      const packs = packCells(purchaseLineList, purchases, amountOf);
      return { key, label: "Productos comprados", description: "Cada compra: cuánto se compró en total («30 L», «25 kg»), a qué precio por L, kg o ud. y lo pagado. «Revisar» dice qué compras hay que mirar. Importes sin IVA salvo «Importe I/I».", title: "producto",
      // First what was bought and what it cost; then the packs; then the invoice as read and the checks.
      // What the person checks, in order; the rest is out of sight until it proves useful (shown from «Ajustes»).
      columns: [{ key: "producto", label: "Producto", width: 280, edit: { field: "description", type: "text" }, hint: "Descripción tal como viene en la factura." },
        { key: "cantidad_total", label: "Cantidad", kind: "number", width: 100, hint: "Cuánto se compró en total: envases × tamaño del envase." },
        { key: "ud_total", label: "Ud.", align: "center", width: 70, hint: "Unidad de la cantidad: L, kg o ud." },
        // Correcting the packs writes the invoice's quantity as packs: the line then adds up as packs × content × price.
        { key: "envases", label: "Nº de envases", kind: "number", width: 110, edit: { field: "quantity", type: "number" }, hint: "Cuántos envases (botellas, cajas, sacos…) se compraron." },
        { key: "precio_unitario", label: "Precio unitario", kind: "money", width: 130, hint: "Precio de un litro, kilo o unidad, sin IVA y antes del descuento." },
        { key: "dto_pct", label: "Descuento", kind: "number", suffix: "%", width: 100, hint: "Descuento sobre el precio unitario (0 % si no hay)." },
        { key: "precio_ud", label: "Precio unitario con dto.", kind: "money", width: 160, hint: "Lo que costó de verdad un litro, kilo o unidad: sin IVA y con el descuento. Es el que se usa en las recetas." },
        { key: "importe", label: "Precio total S/I", kind: "money", width: 130, edit: { field: "line_total", type: "number" }, hint: "Lo pagado por esta compra, sin IVA y con el descuento." },
        { key: "importe_iva", label: "Precio total I/I", kind: "money", width: 130, edit: { field: "line_total_with_tax", type: "number" }, hint: "Lo pagado por esta compra, con IVA." },
        { key: "revisar", label: "Revisar", filter: true, multi: true, width: 180, hint: "Por qué conviene mirar esta compra: no cuadra, envases con decimales (cantidad o tamaño mal leídos), un precio por L/kg/ud muy distinto del habitual o un descuento de la factura que no se ha descontado del importe." },
        { key: "proveedor", label: "Proveedor", filter: true, width: 200 },
        ...([
          { key: "fecha", label: "Fecha", kind: "date", edit: { field: "source_ticket_date", type: "date" }, hint: "Fecha del ticket (o de la factura si no lo indica)." },
          { key: "envase", label: "Tamaño del envase", align: "center", width: 130, hint: "Lo que trae cada envase (del catálogo o del nombre del producto)." },
          { key: "contenido", label: "Contenido del envase", kind: "number", hint: "Lo que trae cada envase, en la unidad de «Ud.»." },
          { key: "precio_envase", label: "Precio por envase", kind: "money", width: 130, hint: "Lo que costó cada envase: importe sin IVA ÷ envases." },
          { key: "alias", label: "Alias", hint: "Nombre común del producto, del catálogo." },
          { key: "referencia", label: "Ref.", align: "center", width: 90, edit: { field: "product_reference", type: "text" }, hint: "Código del producto del proveedor." },
          { key: "documento", label: "Documento", kind: "document", hint: "Abre la factura." },
          { key: "cantidad", label: "Cantidad en factura", kind: "number", edit: { field: "quantity", type: "number" }, hint: "El número de la columna «Cantidad» de la factura, tal cual." },
          { key: "unidad", label: "Ud. en factura", align: "center", width: 110, edit: { field: "unit", type: "text" }, hint: "En qué va esa cantidad: envase, kg, L o ud. Si la factura no lo dice, se deduce de cantidad × precio = importe." },
          { key: "precio", label: "Precio en factura", kind: "money", edit: { field: "unit_price", type: "number" }, hint: "El precio impreso en la factura, sin IVA y antes del descuento." },
          { key: "precio_por", label: "Precio de factura por", align: "center", width: 100, hint: "A qué va el precio impreso: kg, L, envase o ud." },
          { key: "descuento", label: "Dto. €", kind: "money", edit: { field: "discount_amount", type: "number" }, hint: "Descuento en euros, si la factura lo da así." },
          { key: "precio_pagado", label: "Importe ÷ cantidad en factura", kind: "money", hint: "Importe sin IVA ÷ cantidad de la factura." },
          { key: "iva", label: "IVA %", kind: "number", width: 80 }, pc("tipo"), pc("ahorro"), pc("no_cuadra"), pc("detalle"),
          { key: "factura", label: "Nº factura", width: 110 },
        ] as Column[]).map(c => ({ ...c, defaultHidden: true }))],
      rows: data.lines.map(l => {
        const inv = ix.byId.get(ix.invoiceOfLine.get(l.id) ?? "");
        const n = purchases.get(l.id);
        const pl = lineOf.get(l.id);
        const iva = pl ? pl.iva : num(l.values.tax_rate), q = num(l.values.quantity);
        const conIvaLeido = num(l.values.line_total_with_tax);
        const sinIva = num(l.values.line_total) ?? n?.importe_corregido ?? (conIvaLeido !== null && iva !== null ? Math.round(conIvaLeido / (1 + iva / 100) * 100) / 100 : null);
        const conIva = num(l.values.line_total_with_tax) ?? (sinIva !== null && iva !== null ? Math.round(sinIva * (1 + iva / 100) * 100) / 100 : null);
        const catalogRow = linked?.catalogOf.get(l.id);
        // The price shown may come from the «with tax» field: editing writes back to that same field.
        return { _id: l.id, _rev: l.revision ?? null, _type: "invoice_line",
          _src_precio: num(l.values.unit_price_with_tax) !== null && num(l.values.unit_price) === null ? "unit_price_with_tax" : "unit_price",
          fecha: str(l.values.source_ticket_date) ?? (inv ? str(inv.values.issue_date) : null), producto: str(l.values.description),
          alias: catalogRow ? aliasOf.get(catalogRow) ?? null : null,
          proveedor: inv ? companyName(ix.byId.get(ix.issuerOf.get(inv.id) ?? "")) : null, cantidad: q,
          precio: num(l.values.unit_price) ?? num(l.values.unit_price_with_tax),
          // A gift costs nothing: 0 €, not an empty amount that reads like a misread line.
          importe: n?.estado === "regalo" ? 0 : sinIva, importe_iva: n?.estado === "regalo" ? 0 : conIva, ...(n?.estado === "regalo" ? { _note: "Regalo del proveedor" } : {}),
          // What the quantity and the price measure: as read, or deduced from how the line adds up.
          ...lineUnits(str(l.values.unit), pl, n), iva,
          contenido: pl?.envase && pl.unidadEnvase ? pl.envase : null,
          envase: pl?.envase && pl.unidadEnvase ? `${String(pl.envase).replace(".", ",")} ${pl.unidadEnvase}` : null, descuento: num(l.values.discount_amount), referencia: str(l.values.product_reference),
          // What was really paid per unit, without VAT (after discounts and offers): amount ÷ quantity.
          precio_pagado: q && sinIva !== null ? Math.round((sinIva / q) * 1e5) / 1e5 : null,
          factura: inv ? str(inv.values.invoice_number) : null, documento: doc(inv?.id), ...purchaseCells(n),
          ...(() => { const p = packs.get(l.id); return p ? { cantidad_total: p.cantidad, ud_total: p.ud, envases: p.envases, precio_envase: p.precio_envase, precio_unitario: p.precio_unitario, dto_pct: p.dto_pct, precio_ud: p.precio_ud, revisar: p.revisar,
            ...(p.revisar ? { _attention: p.revisar } : {}) } : {}; })(),
          _skip: inv ? category(inv) === "suministros" || isIncome(inv, ix) : false };
      }).filter(r => !r._skip).map(({ _skip, ...r }) => r).sort((a, b) => String(b.fecha ?? "").localeCompare(String(a.fecha ?? ""))) }; }
    case "proveedores":
    case "empresas": {
      const rows = data.companies.map(c => {
        const issued = data.relations.invoice_issuer.filter(([company]) => company === c.id).map(([, inv]) => ix.byId.get(inv)).filter((x): x is Row => !!x);
        const received = data.relations.invoice_customer.filter(([company]) => company === c.id).map(([, inv]) => ix.byId.get(inv)).filter((x): x is Row => !!x);
        const gasto = issued.filter(i => !isIncome(i, ix)), venta = received.filter(i => isIncome(i, ix));
        return { _id: c.id, _rev: c.revision ?? null, _type: "company", empresa: str(c.values.legal_name) ?? companyName(c), alias: str(c.values.trade_name), nif: str(c.values.tax_identifier), mia: truthy(c.values.is_own_company),
          facturas: issued.length + received.length, gasto: round(gasto.reduce((a, i) => a + (invoiceAmount(i) ?? 0), 0)),
          ingreso: round(venta.reduce((a, i) => a + (invoiceAmount(i) ?? 0), 0)),
          ultima: [...issued, ...received].map(i => str(i.values.issue_date)).filter(Boolean).sort().at(-1) ?? null };
      }).sort((a, b) => Number(b.mia) - Number(a.mia) || (b.gasto + b.ingreso) - (a.gasto + a.ingreso));
      return { key: "empresas", label: "Empresas", title: "empresa", description: "Proveedores, clientes y tu propia empresa. Marca «Mi empresa» en la tuya: lo que facture contará como ingreso. El nombre se puede corregir y darle un alias.",
        columns: [{ key: "empresa", label: "Empresa", edit: { field: "legal_name", type: "text" } },
          { key: "alias", label: "Alias (nombre comercial)", edit: { field: "trade_name", type: "text" }, hint: "El nombre con el que conocéis a la empresa («La Oveja Negra»). Si lo pones, es el que sale en el resto de tablas." },
          { key: "nif", label: "NIF/CIF" },
          { key: "mia", label: "Mi empresa", kind: "boolean", filter: true, edit: { field: "is_own_company", type: "boolean" } },
          { key: "facturas", label: "Facturas", kind: "number" }, { key: "gasto", label: "Le has comprado", kind: "money" },
          { key: "ingreso", label: "Le has vendido", kind: "money" }, { key: "ultima", label: "Última factura", kind: "date" }], rows };
    }
    case "suministros": {
      // One row per bill (invoices, or bank charges when the invoice is not uploaded): see lib/analytics/supplies.
      const tipos = [{ value: "electricidad", label: "Luz" }, { value: "gas", label: "Gas" }, { value: "agua", label: "Agua" }, { value: "telecomunicaciones", label: "Teléfono e internet" }];
      return { key, label: "Suministros", title: "numero",
        description: "Cada recibo de luz, gas, agua y teléfono e internet: de las facturas y, si no se suben, de los cargos del banco (sin contar dos veces el mismo recibo). «Coste por día» compara recibos de periodos distintos.",
        columns: [{ key: "numero", label: "Nº factura / concepto", width: 190, edit: { field: "invoice_number", type: "text" }, hint: "Número de la factura; si el recibo sale del banco, el concepto del cargo." },
          { key: "proveedor", label: "Empresa", filter: true, width: 200, hint: "Compañía que factura el suministro." },
          { key: "tipo", label: "Tipo", align: "center", filter: true, width: 150, edit: { field: "expense_subcategory", type: "select", options: tipos }, hint: "Luz, gas, agua o teléfono e internet." },
          { key: "emision", label: "Fecha emisión", kind: "date", edit: { field: "issue_date", type: "date" }, hint: "Fecha en que se emitió la factura." },
          { key: "cobro", label: "Fecha cobro", kind: "date", hint: "Fecha en que el banco cobró el recibo, si está en los movimientos bancarios." },
          { key: "base", label: "Importe s/IVA", kind: "money", edit: { field: "net_amount", type: "number" }, hint: "Base imponible del recibo." },
          { key: "total", label: "Total c/IVA", kind: "money", edit: { field: "total_amount", type: "number" }, hint: "Lo que se paga: con IVA e impuestos." },
          { key: "periodo", label: "Periodo de consumo", width: 190, hint: "Días de consumo que cobra el recibo (de la lectura anterior a la actual). No es la fecha de emisión ni la de cobro." },
          { key: "dias", label: "Días", kind: "number", width: 80, hint: "Días de consumo que cubre el recibo." },
          { key: "consumo", label: "Consumo luz (kWh)", kind: "number", hint: "kWh del periodo, leídos de la factura." },
          { key: "coste_dia", label: "Coste por día", kind: "money", width: 120, hint: "Total ÷ días de consumo: compara un recibo mensual con uno bimestral." },
          { key: "contrato", label: "Contrato / CUPS / línea", width: 200, hint: "Identificador del suministro: CUPS de la luz, póliza del agua o número de línea." },
          { key: "origen", label: "Origen", align: "center", filter: true, width: 100, hint: "«Factura»: leído de la factura. «Banco»: cargo del banco sin factura subida." },
          { key: "documento", label: "Factura", kind: "document", hint: "Abre el documento original." }],
        rows: supplyBills(data).map(b => ({ _id: b.id, _rev: b.origen === "Factura" ? b.revision : null, ...(b.origen === "Factura" ? { _type: "invoice" } : {}),
          numero: b.concepto, emision: b.fecha, cobro: b.pagado, tipo: b.tipo, proveedor: b.proveedor,
          periodo: b.desde || b.hasta ? `${b.desde ? dmy(b.desde) : "?"} – ${b.hasta ? dmy(b.hasta) : "?"}` : null, dias: b.dias, consumo: b.consumo,
          base: b.base, total: b.total, coste_dia: b.coste_dia, contrato: b.contrato, origen: b.origen, documento: data.documents?.[b.id]?.fileId ?? null })) };
    }
    case "ventas": {
      // The invoices the business issued (to a restaurant, a shop…): the same records as «Facturas», only the sales.
      const all = buildBaseTable(data, "facturas");
      const pick = (k: string, over: Partial<Column> = {}) => ({ ...all.columns.find(c => c.key === k)!, ...over });
      return { key, label: "Ventas", title: "numero", description: "Las facturas que emite el negocio: a quién, cuándo y por cuánto. Importes sin IVA salvo «Total».",
        columns: [pick("numero"), pick("fecha"), pick("receptor", { label: "Cliente" }), pick("base", { label: "Base imponible" }), pick("iva", { label: "IVA (€)" }),
          pick("total"), pick("documento")],
        rows: all.rows.filter(r => r.tipo === "Ingreso") };
    }
    default: return { key: "facturas", label: "Facturas", title: "numero", description: "Todas tus facturas guardadas. «Tipo» dice si es un gasto o un ingreso: cámbialo si no es correcto.",
      columns: [{ key: "numero", label: "Nº factura", edit: { field: "invoice_number", type: "text" } }, { key: "fecha", label: "Fecha emisión", kind: "date", edit: { field: "issue_date", type: "date" } },
        { key: "emisor", label: "Emisor", filter: true, edit: { field: "issuer", type: "party" } }, { key: "receptor", label: "Receptor", filter: true, edit: { field: "customer", type: "party" } },
        { key: "tipo", label: "Tipo", align: "center", filter: true, edit: { field: "direction", type: "select", options: [{ value: "recibida", label: "Gasto" }, { value: "emitida", label: "Ingreso" }] } },
        { key: "categoria", label: "Categoría", align: "center", filter: true, edit: { field: "expense_category", type: "select", options: CATEGORIES.map(c => ({ value: c.key, label: c.label })) } },
        { key: "base", label: "Base", kind: "money", edit: { field: "net_amount", type: "number" } }, { key: "iva", label: "IVA", kind: "money", edit: { field: "tax_amount", type: "number" } },
        { key: "total", label: "Total", kind: "money", edit: { field: "total_amount", type: "number" } },
        { key: "documento", label: "Documento", kind: "document" }],
      rows: data.invoices.map(i => ({ _id: i.id, _rev: i.revision ?? null, _type: "invoice", _issuer: ix.issuerOf.get(i.id) ?? null, _customer: ix.customerOf.get(i.id) ?? null, fecha: str(i.values.issue_date), numero: str(i.values.invoice_number),
        emisor: companyName(ix.byId.get(ix.issuerOf.get(i.id) ?? "")), receptor: companyName(ix.byId.get(ix.customerOf.get(i.id) ?? "")),
        tipo: isIncome(i, ix) ? "Ingreso" : "Gasto", categoria: label(category(i)),
        base: num(i.values.net_amount), iva: num(i.values.tax_amount), total: num(i.values.total_amount), documento: doc(i.id) }))
        .sort((a, b) => String(b.fecha ?? "").localeCompare(String(a.fecha ?? ""))) };
  }
}

// ---------- review ----------
export type DuplicatedLines = { invoiceId: string; numero: string | null; emisor: string | null; fecha: string | null; base: number; sumaLineas: number; quitar: string[] };

/** Saved invoices whose lines were read twice (they add up to twice the net amount, every line in pairs). */
export function duplicatedLineIssues(data: AnalyticsData): DuplicatedLines[] {
  const ix = indexes(data);
  const byInvoice = new Map<string, Row[]>();
  for (const l of data.lines) { const inv = ix.invoiceOfLine.get(l.id); if (inv) byInvoice.set(inv, [...(byInvoice.get(inv) ?? []), l]); }
  const out: DuplicatedLines[] = [];
  for (const inv of data.invoices) {
    const lines = byInvoice.get(inv.id) ?? [];
    const net = num(inv.values.net_amount);
    const amount = (l: Row) => num(l.values.line_total);
    const key = (l: Row) => JSON.stringify([str(l.values.description), str(l.values.quantity), str(l.values.unit_price), str(l.values.line_total), str(l.values.source_ticket_number)]);
    const quitar = extraCopies(lines.map(l => ({ id: l.id, key: key(l), amount: amount(l) })), net);
    if (quitar.length) out.push({ invoiceId: inv.id, numero: str(inv.values.invoice_number), emisor: companyName(ix.byId.get(ix.issuerOf.get(inv.id) ?? "")),
      fecha: str(inv.values.issue_date), base: net!, sumaLineas: round(lines.reduce((a, l) => a + (amount(l) ?? 0), 0)), quitar });
  }
  return out.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
}

/** Companies to choose from when correcting an invoice's issuer or customer. */
/** Invoices to pick from when adding a purchase line by hand: «Número · Emisor · fecha», newest first. */
export function invoiceOptions(data: AnalyticsData): { value: string; label: string; hint: string | null }[] {
  const ix = indexes(data);
  return data.invoices.map(i => ({ value: i.id, date: str(i.values.issue_date) ?? "",
    label: [str(i.values.invoice_number) ?? "Sin número", companyName(ix.byId.get(ix.issuerOf.get(i.id) ?? ""))].filter(Boolean).join(" · "),
    hint: str(i.values.issue_date) ? str(i.values.issue_date)!.split("-").reverse().join("/") : null }))
    .sort((a, b) => b.date.localeCompare(a.date)).map(({ date: _date, ...o }) => o);
}

export function companyOptions(data: AnalyticsData): { id: string; nombre: string; nif: string | null }[] {
  return data.companies.map(c => ({ id: c.id, nombre: companyName(c) ?? "Sin nombre", nif: str(c.values.tax_identifier) }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}
