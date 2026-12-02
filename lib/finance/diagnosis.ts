// lib/finance/diagnosis.ts
// Diagnóstico para «Descubrir mi plan personalizado» (02/12/2026, en laboratorio). La app mide y pone nota; la IA,
// más adelante, solo interpretará estas métricas y redactará. Todo sale de los últimos ciclos cerrados (hasta 6) y se
// compara con referencias generales de finanzas personales (no con otras personas):
// - Vivienda: hasta ~30 % del ingreso neto es sano; más del 35-40 %, tenso.
// - Deudas (cuotas de préstamos): por debajo del ~35 % del ingreso, el umbral habitual de los bancos en España.
// - Reparto 50/30/20 como guía: fijos (necesidades) ~50 %, variables (caprichos) ~30 %, ahorro ~20 %.
// - Tasa de ahorro: <5 % baja, 10-20 % sana, >20 % alta.
// - Colchón: 3-6 meses de gastos.
import "server-only";
import { financeContext } from "./service";

const round = (n: number) => Math.round(n);
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
const avg = (xs: number[]) => (xs.length ? xs.reduce((t, x) => t + x, 0) / xs.length : 0);
/** Nota de 0 a 10 por tramos: el primer umbral que se cumple da su nota. */
const grade = (value: number, steps: [boolean, number][], fallback: number) => steps.find(([ok]) => ok)?.[1] ?? fallback;

export type Area = {
  key: "ingresos" | "vivienda" | "deudas" | "fijos" | "variables" | "ahorro" | "colchon";
  title: string;
  /** Nota de 0 a 10; null si no hay datos para juzgarlo. */
  score: number | null;
  /** Lo que ve el usuario: una frase con su número. */
  detail: string;
  /** La referencia con la que se compara, en gris. */
  reference: string;
};

export async function diagnose(userId: string) {
  const ctx = await financeContext(userId);
  // Ciclos cerrados con datos (los más recientes primero), hasta 6, y solo los que tienen ingreso.
  const months = ctx.history.slice(0, 6).filter((h) => h.count > 0);
  const n = months.length;
  if (!n) return { months: 0, areas: [] as Area[], overall: null, facts: null };
  const catAvg = (key: string) => avg(months.map((m) => m.byCategory.find((c) => c.category === key)?.amount ?? 0));
  const incomes = months.map((m) => m.income + m.gifts);
  const income = avg(incomes);
  const expenses = avg(months.map((m) => m.expenses));
  const fixed = avg(months.map((m) => m.fixedExpenses));
  const variable = avg(months.map((m) => m.variableExpenses));
  const extra = avg(months.map((m) => m.extraordinaryExpenses));
  const housing = catAvg("vivienda");
  const loans = catAvg("prestamos");
  // Lo que te sobra cada mes: ingresos − gastos (lo que mandas a ahorro o inversión no es gasto, sigue siendo tuyo).
  const nets = months.map((m) => m.net);
  const surplus = avg(nets);
  const negative = nets.filter((x) => x < 0).length;
  const saved = avg(months.map((m) => m.savedToInvestments));
  const rate = pct(surplus, income);
  const sd = Math.sqrt(avg(incomes.map((x) => (x - income) ** 2)));
  const cv = income > 0 ? sd / income : 1;
  const cushion = ctx.liquidity !== null && expenses > 0 ? ctx.liquidity / expenses : null;

  const areas: Area[] = [
    {
      key: "ingresos", title: "Ingresos",
      score: income <= 0 ? null : grade(cv, [[cv < 0.05, 10], [cv < 0.15, 8], [cv < 0.3, 6], [cv < 0.5, 4]], 2),
      detail: income <= 0 ? "No vemos ingresos en tus cuentas." : `Cobras de media ${round(income)} € al mes${cv < 0.15 ? ", muy estable" : cv < 0.3 ? ", con algo de variación" : ", con bastante variación de un mes a otro"}.`,
      reference: "Cuanto más estable, más fácil planificar.",
    },
    {
      key: "vivienda", title: "Vivienda",
      score: housing < 1 || income <= 0 ? null : grade(pct(housing, income), [[pct(housing, income) <= 25, 10], [pct(housing, income) <= 30, 8], [pct(housing, income) <= 35, 6], [pct(housing, income) <= 45, 4]], 2),
      detail: housing < 1 ? "No vemos alquiler ni hipoteca en tus cuentas." : `Alquiler o hipoteca: ${round(housing)} € al mes, el ${pct(housing, income)} % de lo que cobras.`,
      reference: "Referencia: hasta un 30 % de tus ingresos.",
    },
    {
      key: "deudas", title: "Deudas",
      score: income <= 0 ? null : grade(pct(loans, income), [[loans < 1, 10], [pct(loans, income) <= 10, 8], [pct(loans, income) <= 20, 6], [pct(loans, income) <= 35, 4]], 2),
      detail: loans < 1 ? "No pagas cuotas de préstamos." : `Préstamos: ${round(loans)} € al mes, el ${pct(loans, income)} % de lo que cobras.`,
      reference: "Referencia: por debajo del 35 % (lo que miran los bancos).",
    },
    {
      key: "fijos", title: "Gastos fijos",
      score: income <= 0 ? null : grade(pct(fixed, income), [[pct(fixed, income) <= 45, 10], [pct(fixed, income) <= 50, 8], [pct(fixed, income) <= 60, 6], [pct(fixed, income) <= 70, 4]], 2),
      detail: `Lo que se repite cada mes suma ${round(fixed)} €, el ${pct(fixed, income)} % de lo que cobras.`,
      reference: "Referencia: alrededor del 50 %.",
    },
    {
      key: "variables", title: "Gastos del día a día",
      score: income <= 0 ? null : grade(pct(variable, income), [[pct(variable, income) <= 25, 10], [pct(variable, income) <= 30, 8], [pct(variable, income) <= 40, 6], [pct(variable, income) <= 50, 4]], 2),
      detail: `Comida, ocio, compras…: ${round(variable)} € al mes, el ${pct(variable, income)} % de lo que cobras${extra >= 20 ? ` (y ${round(extra)} € de extraordinarios aparte)` : ""}.`,
      reference: "Referencia: alrededor del 30 %.",
    },
    {
      key: "ahorro", title: "Ahorro",
      score: income <= 0 ? null : grade(rate, [[rate >= 20, 10], [rate >= 15, 8], [rate >= 10, 7], [rate >= 5, 5], [rate >= 0, 3]], 1),
      detail: surplus >= 0
        ? `Te sobran de media ${round(surplus)} € al mes, el ${rate} % de lo que cobras${negative ? `; ${negative} de ${n} meses acabaste en negativo` : ""}.`
        : `Gastas de media ${round(-surplus)} € al mes más de lo que cobras.`,
      reference: "Referencia: un 10-20 % es sano; más del 20 %, muy bien.",
    },
    {
      key: "colchon", title: "Colchón",
      score: cushion === null ? null : grade(cushion, [[cushion >= 6, 10], [cushion >= 3, 8], [cushion >= 2, 6], [cushion >= 1, 4]], 2),
      detail: cushion === null ? "No vemos saldo en tus cuentas." : `Con tu saldo (${round(ctx.liquidity!)} €) aguantarías ${cushion >= 1 ? `unos ${cushion.toFixed(1).replace(".", ",")} meses` : "menos de un mes"} sin ingresos.`,
      reference: "Referencia: de 3 a 6 meses de gastos.",
    },
  ];
  const scored = areas.filter((a) => a.score !== null);
  const overall = scored.length ? Math.round(avg(scored.map((a) => a.score!)) * 10) / 10 : null;
  return {
    months: n,
    areas,
    overall,
    facts: { income: round(income), expenses: round(expenses), fixed: round(fixed), variable: round(variable), extra: round(extra), housing: round(housing), loans: round(loans), surplus: round(surplus), negative, saved: round(saved), rate, liquidity: ctx.liquidity },
  };
}
export type Diagnosis = Awaited<ReturnType<typeof diagnose>>;
