// lib/finance/measures.ts
// Propuestas de «Generar mi plan» (bloque 2, 03/12/2026, en laboratorio). Solo leen la foto guardada del análisis
// (bloque 1, lib/finance/diagnosis.ts): si cambia cómo se calcula el análisis, basta con actualizarlo y las medidas se
// recalculan solas. Sin IA: las cuentas son de la app; más adelante la IA solo elegirá el tono y redactará.
// Reglas: nunca tocan vivienda ni préstamos; nunca cancelan nada (como mucho, «revisa»); cada una con su número.
import type { Diagnosis } from "./diagnosis";

/** Perfil elegido en la pregunta del principio. */
export type Profile = "relax" | "steady" | "max";
export type Measure = {
  key: "deficit" | "puntual" | "extras" | "al_cobrar" | "colchon" | "disparado" | "suscripciones";
  title: string;
  /** La propuesta, con su número y su porqué. */
  text: string;
  /** Efecto al mes en tu plan: «apartar» (va a ahorro o a una hucha) o «recortar» (gastar menos). */
  monthly: number;
  effect: "apartar" | "recortar" | "revisar";
  /** Urgente: se enseña la primera. */
  urgent?: boolean;
};

const r10 = (n: number) => Math.round(n / 10) * 10;
const r50 = (n: number) => Math.round(n / 50) * 50;
const eur = (n: number) => `${Math.round(n).toLocaleString("es-ES")} €`;
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} y ${xs[xs.length - 1]}`);

/** Lo que se ahorraría al mes con «Unos X € al mes»: lo que ya sobra de lo habitual, con un pequeño empujón. */
export function steadyAmount(d: Diagnosis) {
  const f = d.facts;
  return f && f.surplus > 0 ? Math.max(50, r50(f.surplus * 1.1)) : 0;
}

export function measuresFor(d: Diagnosis, profile: Profile): Measure[] {
  const f = d.facts;
  if (!f) return [];
  const out: Measure[] = [];
  const share = profile === "relax" ? 0.25 : profile === "steady" ? 0.5 : 0.75;

  // Cerrar el déficit: lo habitual sale en negativo.
  if (f.surplus < 0) {
    const cut = -f.surplus;
    out.push({ key: "deficit", title: "Equilibrar tu mes", urgent: true, monthly: r10(cut), effect: "recortar",
      text: `Lo habitual es que gastes ${eur(cut)} al mes más de lo que cobras. Bajar tus gastos del día a día un ${Math.ceil((cut / Math.max(1, f.variable)) * 100)} % lo equilibra.` });
  }
  // Prever lo puntual: los extraordinarios pesan y hay trimestres en negativo (o pesan mucho).
  if (f.extraordinary.perMonth >= 50 && (f.redQuarters > 0 || f.extraordinary.perMonth >= f.income * 0.08)) {
    const kinds = f.extraordinary.byCategory.slice(0, 3).map((c) => c.label.toLowerCase());
    out.push({ key: "puntual", title: "Prever lo puntual", urgent: f.redQuarters > 0, monthly: r10(f.extraordinary.perMonth), effect: "apartar",
      text: `En el último año tuviste ${f.extraordinary.count} gastos puntuales grandes${kinds.length ? ` (${list(kinds)})` : ""}: unos ${eur(f.extraordinary.perMonth)} al mes de media. Apartarlos cada mes en una hucha evita los meses en rojo cuando llegan.` });
  }
  // Aprovechar las extras.
  if (f.extraMonths > 0 && f.extraAvg > 0) {
    const perExtra = f.extraAvg * share;
    out.push({ key: "extras", title: "Aprovechar tus pagas extra", monthly: r10((perExtra * f.extraMonths) / 12), effect: "apartar",
      text: `Cobras extra unas ${f.extraMonths} veces al año (unos ${eur(f.extraAvg)} cada vez). Guardar ${share === 0.5 ? "la mitad" : share < 0.5 ? "una cuarta parte" : "tres cuartas partes"} de cada una son ${eur(perExtra * f.extraMonths)} al año sin tocar tu día a día.` });
  }
  // Ahorro al cobrar (no para «lo que sobre»: ahí se ahorra al final).
  if (f.surplus > 0 && profile !== "relax") {
    const amount = profile === "steady" ? steadyAmount(d) : Math.max(50, r50(f.surplus * 1.3));
    out.push({ key: "al_cobrar", title: "Ahorrar al cobrar", monthly: amount, effect: "apartar",
      text: `Apartar ${eur(amount)} el día que cobras, antes de empezar a gastar. Hoy te sobran de media ${eur(f.surplus)} al mes${profile === "max" ? ": el resto sale de recortar un poco donde más gastas" : ""}.` });
  }
  // Construir colchón: menos de 3 meses de gastos. La aportación cabe en lo que te sobra (una parte, según el perfil);
  // el plazo sale de ahí, no al revés.
  if (f.cushionMonths !== null && f.cushionMonths < 3 && f.liquidity !== null) {
    const missing = Math.max(0, 3 * f.expenses - f.liquidity);
    const monthly = Math.max(50, r10(Math.max(0, f.surplus) * share));
    const months = Math.ceil(missing / monthly);
    out.push({ key: "colchon", title: "Construir tu colchón", monthly, effect: "apartar",
      text: `Te faltan unos ${eur(missing)} para cubrir 3 meses de gastos. Con ${eur(monthly)} al mes llegarías en ${months > 24 ? `unos ${Math.round(months / 12)} años` : `${months} meses`}${f.extraMonths ? "; usando parte de tus extras, bastante antes" : ""}.` });
  }
  // Lo que se ha disparado (lo más alto).
  for (const g of f.rising.slice(0, profile === "relax" ? 1 : 2)) {
    out.push({ key: "disparado", title: `${g.label}, por encima de lo habitual`, monthly: r10(g.recent - g.usual), effect: "recortar",
      text: `Los 3 últimos meses has gastado ${eur(g.recent)} al mes en ${g.label.toLowerCase()}, frente a ${eur(g.usual)} antes. Volver a lo habitual son ${eur(g.recent - g.usual)} al mes.` });
  }
  // Suscripciones: las que han subido; con «todo lo que pueda», también revisar el total.
  if (f.subscriptions.up.length) {
    const up = f.subscriptions.up.slice(0, 3);
    out.push({ key: "suscripciones", title: "Suscripciones que han subido", monthly: Math.round(up.reduce((t, s) => t + (s.now - s.before), 0)), effect: "revisar",
      text: `${list(up.map((s) => `${s.label} (de ${s.before.toFixed(2).replace(".", ",")} a ${s.now.toFixed(2).replace(".", ",")} €)`))}. Revisa si sigues usándolas o si hay un plan más barato.` });
  } else if (profile === "max" && f.subscriptions.count >= 3) {
    out.push({ key: "suscripciones", title: "Revisar tus suscripciones", monthly: 0, effect: "revisar",
      text: `Pagas ${f.subscriptions.count} suscripciones, ${eur(f.subscriptions.perMonth)} al mes. Repasa si las usas todas.` });
  }
  // Orden: lo urgente primero; después, lo que más mueve al mes.
  return out.sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent) || b.monthly - a.monthly);
}
