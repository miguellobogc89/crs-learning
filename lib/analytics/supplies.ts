import type { AnalyticsData, Row, TemplateTable } from "./data";

/**
 * «Suministros»: one row per bill of light, gas, water or phone and internet, whatever it was read from.
 * - Invoices: the expense invoices of category «suministros» (or tied to a supply point).
 * - Bank movements: for a business that does not upload those invoices, the charges of a bank-movements table whose
 *   concept names a supply company. A charge that pays an invoice already listed is not a second bill: it marks
 *   that invoice as paid instead, so nothing is counted twice.
 * Pure: the workspace's data in, the rows out.
 */
export const SUPPLY_KINDS = ["Luz", "Gas", "Agua", "Teléfono e internet"] as const;
export type SupplyKind = (typeof SUPPLY_KINDS)[number] | "Otro suministro";

export type SupplyBill = {
  /** `fecha`: when the invoice was issued (none for a bank charge without invoice); `pagado`: when it was charged. */
  id: string; origen: "Factura" | "Banco"; fecha: string | null; tipo: SupplyKind; proveedor: string | null;
  desde: string | null; hasta: string | null; dias: number | null; consumo: number | null; unidad_consumo: string | null;
  base: number | null; total: number | null; coste_dia: number | null; contrato: string | null; concepto: string | null;
  pagado: string | null; invoiceId: string | null; revision: number | null;
};

export const normalize = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Supply companies (and «recibo luz»-like words), by kind (Spain); used on bank concepts, so no bare generic words. Gas before light: «Naturgy gas» is gas; light is the usual default. */
const KEYWORDS: { kind: SupplyKind; re: RegExp }[] = [
  { kind: "Gas", re: /\b(gas natural|nedgia|redexis|madrilena red de gas|butano|propano|recibo gas|factura gas)\b/ },
  { kind: "Luz", re: /\b(iberdrola|endesa|naturgy|holaluz|totalenergies|repsol luz|octopus|lucera|som energia|curenergia|energia xxi|factor energia|audax|podo|loop electricidad|recibo luz|factura luz|cide hcenergia|pepeenergy|nexus energia)\b/ },
  { kind: "Agua", re: /\b(aguas|recibo agua|canal de isabel|emasesa|aqualia|emasagra|emaya|emasa|agbar|aigues|aljarafesa|hidralia|giahsa|aguas de cadiz|abastecimiento)\b/ },
  { kind: "Teléfono e internet", re: /\b(movistar|telefonica|vodafone|orange|digi|jazztel|masmovil|yoigo|o2|pepephone|lowi|simyo|finetwork|euskaltel|telecable|r cable|adamo|avatel)\b/ },
];

/** The kind of supply a text speaks of (an invoice subcategory, a supply type, a company or a bank concept). */
export function supplyKind(text: string | null | undefined): SupplyKind | null {
  if (!text) return null;
  const t = normalize(text);
  if (/\b(electric|luz|energia electrica)/.test(t)) return "Luz";
  if (/\bgas\b/.test(t)) return "Gas";
  if (/\bagua/.test(t)) return "Agua";
  if (/\b(telecom|telefon|internet|movil|fibra)/.test(t)) return "Teléfono e internet";
  return KEYWORDS.find(k => k.re.test(t))?.kind ?? null;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => typeof v === "number" && Number.isFinite(v) ? v
  : typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : null;
const isoDate = (v: unknown) => { const s = str(v); return s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null; };
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const companyName = (r: Row | undefined) => r ? str(r.values.trade_name) ?? str(r.values.legal_name) : null;
/** «Telefónica de España, S.A,U.» → «Telefónica de España»: the name without its legal form. */
const shortName = (name: string | null) => name ? name.replace(/[\s,]+(s\.?\s*[al]\.?[\s,]*u?\.?|s\.?\s*coop\.?|c\.?\s*b\.?)\s*$/i, "").trim() || name : null;

/** A bank-movements table made from documents: the one whose name says so, with a date and an amount to read. */
export function bankTables(templates: TemplateTable[] = []): (TemplateTable & { fecha: string; importe: string; texto: string[] })[] {
  return templates.flatMap(t => {
    if (!/movimient|extracto|banc/i.test(`${t.nombre} ${t.descripcion}`)) return [];
    const fecha = t.analitica.fecha ?? t.campos.find(c => c.type === "date")?.key;
    const importe = t.analitica.importe ?? t.campos.find(c => /importe|amount|cargo/i.test(c.key) && c.type === "decimal")?.key;
    const text = t.campos.filter(c => c.type === "text" || c.type === "long_text");
    const concept = text.filter(c => /concepto|descrip|detalle|informacion|beneficiario|ordenante|comercio|referencia/i.test(c.key));
    return fecha && importe ? [{ ...t, fecha, importe, texto: (concept.length ? concept : text).map(c => c.key) }] : [];
  });
}

export function supplyBills(data: AnalyticsData): SupplyBill[] {
  const byId = new Map([...data.companies, ...data.invoices, ...data.supplies].map(r => [r.id, r]));
  const issuerOf = new Map(data.relations.invoice_issuer?.map(([company, invoice]) => [invoice, company]) ?? []);
  const supplyOf = new Map(data.relations.invoice_supply_point?.map(([supply, invoice]) => [invoice, supply]) ?? []);
  const invoiceOfConsumption = new Map(data.relations.invoice_energy_consumption?.map(([invoice, c]) => [c, invoice]) ?? []);
  const own = new Set(data.companies.filter(c => c.values.is_own_company === true || c.values.is_own_company === "true").map(c => c.id));
  const income = (inv: Row) => own.has(issuerOf.get(inv.id) ?? "") || /emitid|venta|ingreso|issued|sale/i.test(str(inv.values.direction) ?? "");

  // kWh per invoice: a printed total wins over the sum of its periods (as «Consumo eléctrico»).
  const kwh = new Map<string, { total: number | null; periods: number }>();
  for (const c of data.consumption) {
    const inv = invoiceOfConsumption.get(c.id), k = num(c.values.energy_kwh);
    if (!inv || k === null) continue;
    const e = kwh.get(inv) ?? { total: null, periods: 0 };
    if (/total/i.test(str(c.values.period) ?? "")) e.total = (e.total ?? 0) + k; else e.periods += k;
    kwh.set(inv, e);
  }

  const bills: SupplyBill[] = [];
  for (const inv of data.invoices) {
    const supply = byId.get(supplyOf.get(inv.id) ?? "");
    if (income(inv) || (str(inv.values.expense_category) !== "suministros" && !supply)) continue;
    const proveedor = shortName(companyName(byId.get(issuerOf.get(inv.id) ?? "")));
    const tipo = supplyKind(str(inv.values.expense_subcategory)) ?? supplyKind(supply ? str(supply.values.supply_type) : null) ?? supplyKind(proveedor) ?? "Otro suministro";
    const desde = isoDate(inv.values.period_start), hasta = isoDate(inv.values.period_end);
    const dias = desde && hasta && days(desde, hasta) > 0 ? days(desde, hasta) : null;
    const total = num(inv.values.total_amount), base = num(inv.values.net_amount);
    const e = kwh.get(inv.id);
    bills.push({ id: inv.id, origen: "Factura", fecha: isoDate(inv.values.issue_date), tipo, proveedor, desde, hasta, dias,
      consumo: e ? round(e.total ?? e.periods) : null, unidad_consumo: e ? "kWh" : null,
      base: base !== null ? round(base) : null, total, coste_dia: total !== null && dias ? round(total / dias) : null,
      contrato: supply ? str(supply.values.supply_point_id) : null, concepto: str(inv.values.invoice_number), pagado: null,
      invoiceId: inv.id, revision: inv.revision ?? null });
  }

  // The companies the invoices name, to recognise them in a bank concept (beyond the usual ones).
  const known = [...new Map(bills.filter(b => b.proveedor).map(b => [normalize(b.proveedor!), b.tipo])).entries()].filter(([n]) => n.length >= 4);
  for (const t of bankTables(data.templates)) for (const r of t.rows) {
    const amount = num(r.values[t.importe]), fecha = isoDate(r.values[t.fecha]);
    const concepto = t.texto.map(k => str(r.values[k])).filter(Boolean).join(" · ");
    if (amount === null || !concepto) continue;
    // Only charges: a negative amount, or a concept that says it is one (some banks print charges as positive).
    if (amount > 0 && !/\b(adeudo|recibo|cargo|domicilia)/i.test(concepto)) continue;
    const text = normalize(concepto);
    const hit = known.find(([n]) => text.includes(n));
    const tipo = hit?.[1] ?? KEYWORDS.find(k => k.re.test(text))?.kind ?? null;
    if (!tipo) continue;
    const total = round(Math.abs(amount));
    // The payment of a bill already listed: the invoice is marked as paid, not added again.
    const paid = fecha ? bills.find(b => b.origen === "Factura" && b.tipo === tipo && !b.pagado && b.total !== null && Math.abs(b.total - total) <= Math.max(0.05, b.total * 0.01)
      && b.fecha && days(b.fecha, fecha) >= -10 && days(b.fecha, fecha) <= 75) : undefined;
    if (paid) { paid.pagado = fecha; continue; }
    bills.push({ id: r.id, origen: "Banco", fecha: null, tipo, proveedor: hit ? bills.find(b => b.proveedor && normalize(b.proveedor) === hit[0])?.proveedor ?? null : null,
      desde: null, hasta: null, dias: null, consumo: null, unidad_consumo: null, base: null, total, coste_dia: null, contrato: null,
      concepto, pagado: fecha, invoiceId: null, revision: r.revision ?? null });
  }
  // Newest first, by the date it was issued (a bank charge with no invoice: the date it was charged).
  const when = (b: SupplyBill) => b.fecha ?? b.pagado ?? "";
  return bills.sort((a, b) => when(b).localeCompare(when(a)));
}
