// lib/finance/diagnosis.ts
// Diagnóstico para «Descubrir mi plan personalizado» (02-03/12/2026, en laboratorio). Al estilo de una nota de salud
// financiera: se puntúan hábitos y proporciones respecto a TU propio ingreso, nunca cuánto cobras (alguien que cobra
// 1.200 € puede tener la misma nota que alguien que cobra 4.000 €). La app mide y pone nota; la IA, más adelante, solo
// interpretará estas métricas y redactará. Referencias generales de finanzas personales:
// - Tasa de ahorro: <5 % baja, 10-20 % sana, >20 % muy buena.
// - Vivienda y deudas: por debajo del ~35 % del ingreso (el umbral habitual de los bancos en España).
// - Fijos ~50 % del ingreso (reparto 50/30/20 como guía).
// - Colchón: 3-6 meses de gastos.
import "server-only";
import { financeContext } from "./service";

const round = (n: number) => Math.round(n);
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
const avg = (xs: number[]) => (xs.length ? xs.reduce((t, x) => t + x, 0) / xs.length : 0);
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : 0; };
/** Nota de 0 a 10 por tramos: el primer umbral que se cumple da su nota. */
const grade = (steps: [boolean, number][], fallback: number) => steps.find(([ok]) => ok)?.[1] ?? fallback;
const eur = (n: number) => `${round(n).toLocaleString("es-ES")} €`;

/**
 * Sueldo base y extras: la base es lo habitual (la mediana de lo que entra cada mes); un mes con bastante más (+25 %)
 * lleva extra. El ingreso de referencia es el de un año repartido en 12, para que las pagas extra cuenten.
 */
function incomeShape(incomes: number[]) {
  const base = median(incomes);
  const extras = incomes.filter((x) => base > 0 && x > base * 1.25).map((x) => x - base);
  return { base, extraMonths: extras.length, extraAvg: avg(extras), monthly: avg(incomes) };
}

export type Factor = {
  key: "ahorro" | "constancia" | "deudas" | "fijos" | "colchon";
  title: string;
  /** Nota de 0 a 10; null si no hay datos para juzgarlo. */
  score: number | null;
  /** Peso en la nota total. */
  weight: number;
  /** Lo que ve el usuario: una frase con su número. */
  detail: string;
  /** La referencia con la que se compara, en gris. */
  reference: string;
  /** Cómo mejorarlo, en una línea (vacío si ya está bien). */
  tip: string;
};

export async function diagnose(userId: string) {
  const ctx = await financeContext(userId);
  // Último año (ciclos cerrados con movimientos, del más reciente al más antiguo); los hábitos, con los 6 últimos.
  const year = ctx.history.slice(0, 12).filter((h) => h.count > 0);
  const months = year.slice(0, 6);
  const n = months.length;
  if (!n) return { months: 0, income: null, factors: [] as Factor[], score: null };

  const shape = incomeShape(year.map((m) => m.income + m.gifts));
  const income = shape.monthly;
  // Lo fijo por su cuota típica (la que se repite en los meses con cargo), no por la media: un mes sin cargo o con
  // dos (el banco cambió el texto) no la deforma.
  const typical = (key: string) => median(year.map((m) => m.byCategory.find((c) => c.category === key)?.amount ?? 0).filter((x) => x > 1));
  const housing = typical("vivienda");
  const loans = typical("prestamos");
  const fixed = avg(months.map((m) => m.fixedExpenses));
  const expenses = avg(months.map((m) => m.expenses));
  const nets = months.map((m) => m.net);
  const surplus = avg(nets);
  const positive = nets.filter((x) => x >= 0).length;
  const rate = pct(surplus, income);
  const debt = pct(housing + loans, income);
  const cushion = ctx.liquidity !== null && expenses > 0 ? ctx.liquidity / expenses : null;
  const noIncome = income <= 0;

  const factors: Factor[] = [
    {
      key: "ahorro", title: "Ahorro", weight: 30,
      score: noIncome ? null : grade([[rate >= 20, 10], [rate >= 15, 8.5], [rate >= 10, 7], [rate >= 5, 5], [rate >= 0, 3]], 1),
      detail: surplus >= 0 ? `Te sobran de media ${eur(surplus)} al mes, el ${rate} % de lo que cobras.` : `Gastas de media ${eur(-surplus)} al mes más de lo que cobras.`,
      reference: "Referencia: un 10-20 % es sano; más del 20 %, muy bien.",
      tip: rate >= 20 ? "" : rate >= 0 ? "Apartar una cantidad fija al cobrar ayuda a que no se vaya en el día a día." : "Lo primero es que lo que gastas no supere lo que cobras.",
    },
    {
      key: "constancia", title: "Constancia", weight: 20,
      score: grade([[positive === n, 10], [n - positive === 1, 8], [n - positive === 2, 6], [n - positive === 3, 4]], 2),
      detail: positive === n ? `Los ${n} últimos meses acabaste en positivo.` : `Acabaste en positivo ${positive} de tus ${n} últimos meses.`,
      reference: "Lo ideal: todos los meses en positivo.",
      tip: positive === n ? "" : "Los meses en negativo suelen venir de gastos puntuales: tenerlos previstos los suaviza.",
    },
    {
      key: "deudas", title: "Vivienda y deudas", weight: 20,
      score: noIncome ? null : grade([[debt <= 25, 10], [debt <= 30, 8], [debt <= 35, 6], [debt <= 45, 4]], 2),
      detail: housing + loans < 1 ? "No pagas alquiler, hipoteca ni préstamos." : `${[housing >= 1 ? `vivienda ${eur(housing)}` : "", loans >= 1 ? `préstamos ${eur(loans)}` : ""].filter(Boolean).join(" y ").replace(/^./, (c) => c.toUpperCase())} al mes: el ${debt} % de lo que cobras.`,
      reference: "Referencia: por debajo del 35 % (lo que miran los bancos).",
      tip: debt <= 30 ? "" : "Es la parte más difícil de mover: mejor no sumar nuevas cuotas.",
    },
    {
      key: "fijos", title: "Gastos fijos", weight: 15,
      score: noIncome ? null : grade([[pct(fixed, income) <= 45, 10], [pct(fixed, income) <= 50, 8], [pct(fixed, income) <= 60, 6], [pct(fixed, income) <= 70, 4]], 2),
      detail: `Lo que se repite cada mes suma ${eur(fixed)}, el ${pct(fixed, income)} % de lo que cobras.`,
      reference: "Referencia: alrededor del 50 %.",
      tip: pct(fixed, income) <= 50 ? "" : "Revisar suscripciones y recibos que ya no usas es lo más fácil de recortar.",
    },
    {
      key: "colchon", title: "Colchón", weight: 15,
      score: cushion === null ? null : grade([[cushion >= 6, 10], [cushion >= 3, 8], [cushion >= 2, 6], [cushion >= 1, 4]], 2),
      detail: cushion === null ? "No vemos saldo en tus cuentas." : `Con tu saldo (${eur(ctx.liquidity!)}) cubrirías ${cushion >= 1 ? `unos ${cushion.toFixed(1).replace(".", ",")} meses` : "menos de un mes"} de gastos.`,
      reference: "Referencia: de 3 a 6 meses de gastos.",
      tip: cushion !== null && cushion >= 3 ? "" : "Ir guardando hasta cubrir 3 meses de gastos te protege de imprevistos.",
    },
  ];
  // Nota total de 0 a 1.000: media ponderada de los factores con datos.
  const scored = factors.filter((f) => f.score !== null);
  const w = scored.reduce((t, f) => t + f.weight, 0);
  const score = w ? Math.round((scored.reduce((t, f) => t + f.score! * f.weight, 0) / w) * 100) : null;
  return {
    months: n,
    // Ingresos: solo descripción, sin nota (no se juzga cuánto cobras).
    income: noIncome ? null : {
      monthly: round(income), base: round(shape.base), extraMonths: shape.extraMonths, extraAvg: round(shape.extraAvg), months: year.length,
      text: shape.extraMonths
        ? `Tu base ronda los ${eur(shape.base)} y ${shape.extraMonths} de tus últimos ${year.length} meses llevaron extra (unos ${eur(shape.extraAvg)} de media). Repartido en el año, ${eur(income)} al mes.`
        : `Cobras unos ${eur(income)} al mes.`,
    },
    factors,
    score,
  };
}
export type Diagnosis = Awaited<ReturnType<typeof diagnose>>;
