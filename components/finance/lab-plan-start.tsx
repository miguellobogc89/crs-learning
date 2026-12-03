"use client";
// Laboratorio · «Descubrir mi plan personalizado» (02/12/2026). Paso 1: arranque, análisis con mensajes y resultado
// con una nota por área. Usa tus datos como si fueras un usuario nuevo. El resultado se guarda (foto del análisis): al
// volver se enseña, con «Actualizar análisis» para rehacerlo. Sin IA todavía.
import { useEffect, useState } from "react";
import { errorText, fapi } from "./api";
import type { Diagnosis } from "@/lib/finance/diagnosis";

// Cada mensaje es un paso real del análisis.
const STEPS = [
  "Leyendo tus movimientos de los últimos meses",
  "Encontrando tu nómina",
  "Separando lo fijo de lo variable",
  "Mirando cuánto te ha sobrado cada mes",
  "Comparando con referencias de ahorro",
  "Preparando tu plan",
];
const STEP_MS = 1500;

const tone = (s: number | null) => s === null ? { chip: "bg-slate-100 text-slate-500", word: "Sin datos", hex: "#94a3b8" }
  : s >= 8 ? { chip: "bg-emerald-50 text-emerald-700", word: "Muy bien", hex: "#22b46b" }
  : s >= 6 ? { chip: "bg-sky-50 text-sky-700", word: "Bien", hex: "#2f7bf6" }
  : s >= 4 ? { chip: "bg-amber-50 text-amber-700", word: "Mejorable", hex: "#f59e0b" }
  : { chip: "bg-rose-50 text-rose-700", word: "A revisar", hex: "#e5484d" };

/** Rosco (medio círculo) con la nota de 0 a 1.000: se llena al aparecer. */
function ScoreGauge({ score, color }: { score: number | null; color: string }) {
  const cx = 120, cy = 120, r = 96, w = 18, p = Math.max(0, Math.min(1, (score ?? 0) / 1000));
  const at = (f: number) => [cx - r * Math.cos(Math.PI * f), cy - r * Math.sin(Math.PI * f)];
  const [x1, y1] = at(p);
  return (
    <svg viewBox="0 0 240 140" className="mt-2 w-full max-w-[280px]" role="img" aria-label={`Nota ${score ?? "sin datos"} de 1.000`}>
      <defs>
        <mask id="score-fill" maskUnits="userSpaceOnUse" x="0" y="0" width="240" height="140">
          <path d={`M${cx - r} ${cy} A${r} ${r} 0 0 1 ${cx + r} ${cy}`} pathLength={1} fill="none" stroke="#fff" strokeWidth={w + 12} className="finance-arc-fill" />
        </mask>
      </defs>
      <path d={`M${cx - r} ${cy} A${r} ${r} 0 0 1 ${cx + r} ${cy}`} fill="none" stroke="#eef1f6" strokeWidth={w} strokeLinecap="round" />
      {p > 0 && <path d={`M${cx - r} ${cy} A${r} ${r} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`} fill="none" stroke={color} strokeWidth={w} strokeLinecap="round" mask="url(#score-fill)" />}
      <text x={cx} y={cy - 14} textAnchor="middle" fontSize="44" fontWeight="700" fill="#0f172a" style={{ fontVariantNumeric: "tabular-nums" }}>{score === null ? "—" : score.toLocaleString("es-ES")}</text>
      <text x={cx} y={cy + 8} textAnchor="middle" fontSize="13" fill="#94a3b8">de 1.000</text>
    </svg>
  );
}
const num = (s: number) => s.toLocaleString("es-ES", { maximumFractionDigits: 1 });

export function LabPlanStart() {
  // La foto guardada, siempre del servidor (sin la copia en memoria, que podía ser de antes del análisis).
  const [saved, setSaved] = useState<{ data: { diagnosis: Diagnosis | null } | null; error: string | null }>({ data: null, error: null });
  useEffect(() => { fapi<{ diagnosis: Diagnosis | null }>("plan/diagnosis").then((data) => setSaved({ data, error: null })).catch((e) => setSaved({ data: null, error: errorText(e) })); }, []);
  const [phase, setPhase] = useState<"load" | "intro" | "busy" | "done">("load");
  const [detail, setDetail] = useState(false);
  const [step, setStep] = useState(0);
  const [result, setResult] = useState<Diagnosis | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Al entrar: si hay foto guardada, el resultado; si no, el arranque.
  useEffect(() => {
    if (phase !== "load" || !saved.data) return;
    if (saved.data.diagnosis) { setResult(saved.data.diagnosis); setPhase("done"); } else setPhase("intro");
  }, [phase, saved.data]);
  // Los mensajes pasan uno tras otro; el último se queda hasta que el análisis termine.
  useEffect(() => {
    if (phase !== "busy") return;
    if (step < STEPS.length - 1) { const t = setTimeout(() => setStep((x) => x + 1), STEP_MS); return () => clearTimeout(t); }
    if (result) { const t = setTimeout(() => setPhase("done"), 900); return () => clearTimeout(t); }
  }, [phase, step, result]);
  const start = () => {
    setStep(0); setResult(null); setErr(null); setDetail(false); setPhase("busy");
    fapi<Diagnosis>("plan/diagnose", {}).then(setResult).catch((e) => setErr(errorText(e)));
  };
  const d = { data: result, error: err };

  if (phase === "load") return <p className="py-16 text-center text-sm text-slate-400">{saved.error ?? "Cargando…"}</p>;

  if (phase === "intro") return (
    <div className="flex min-h-[60vh] flex-col justify-center px-2 text-center">
      <h2 className="text-[22px] font-semibold tracking-tight text-slate-900">Tu plan personalizado</h2>
      <p className="mx-auto mt-3 max-w-sm text-[15px] leading-relaxed text-slate-500">
        Analizamos tus últimos meses de movimientos para entender cuánto cobras, qué gastos tienes fijos y cuánto te sobra.
        Con eso te proponemos un plan a tu medida, que luego puedes ajustar.
      </p>
      <button type="button" onClick={start} className="mx-auto mt-8 w-full max-w-sm rounded-2xl bg-blue-600 py-3.5 text-[15px] font-semibold text-white shadow-sm active:bg-blue-700">
        Descubrir mi plan personalizado
      </button>
    </div>
  );

  if (phase === "busy" || !d.data) return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-2 text-center" role="status" aria-live="polite">
      <span className="h-10 w-10 animate-spin rounded-full border-[3px] border-blue-100 border-t-blue-600" aria-hidden="true" />
      <p key={step} className={`mt-6 h-6 text-[15px] font-medium text-slate-700 ${step < STEPS.length - 1 ? "finance-msg" : "finance-msg-stay"}`}>{STEPS[step]}…</p>
      {d.error && <p className="mt-4 text-sm text-rose-700">{d.error}</p>}
    </div>
  );

  const { factors, score, months, income } = d.data;
  const all = score === null ? tone(null) : tone(score / 100);
  const when = d.data.savedAt ? new Date(d.data.savedAt).toLocaleDateString("es-ES", { day: "numeric", month: "long" }) : null;
  // Resumen: el rosco con la última nota y, debajo, generar el plan (el detalle, a un toque).
  if (!detail) return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-2 pb-6 text-center">
      <p className="text-sm text-slate-500">Tu salud financiera</p>
      <ScoreGauge score={score} color={all.hex} />
      <span className={`-mt-1 inline-block rounded-full px-3 py-1 text-xs font-semibold ${all.chip}`}>{all.word}</span>
      <p className="mt-3 text-xs text-slate-400">{when ? `Análisis del ${when}` : ""}{when ? " · " : ""}
        <button type="button" onClick={() => setDetail(true)} className="font-medium text-blue-700 hover:underline">Ver el detalle</button>
      </p>
      {d.data.stale && <p className="mt-2 max-w-xs text-xs text-amber-700">Hemos mejorado el análisis desde entonces: actualízalo para verlo con las reglas nuevas.</p>}
      <button type="button" onClick={() => setPhase("intro")} disabled className="mt-8 w-full max-w-sm rounded-2xl bg-blue-600 py-3.5 text-[15px] font-semibold text-white shadow-sm disabled:opacity-40">
        Generar mi plan
      </button>
      <p className="mt-1.5 text-xs text-slate-400">Próximo paso: las propuestas.</p>
      <button type="button" onClick={start} className="mt-4 text-sm font-medium text-slate-600 hover:underline">Actualizar análisis</button>
    </div>
  );

  return (
    <div className="pb-6">
      <div className="finance-rise px-1 pt-2 text-center">
        <p className="text-sm text-slate-500">Tu salud financiera</p>
        <p className="mt-1 text-[44px] font-bold leading-none tracking-tight text-slate-900 tabular-nums">
          {score === null ? "—" : score.toLocaleString("es-ES")}<span className="text-xl font-semibold text-slate-400"> /1.000</span>
        </p>
        <span className={`mt-2 inline-block rounded-full px-3 py-1 text-xs font-semibold ${all.chip}`}>{all.word}</span>
        <p className="mt-2 text-xs text-slate-400">Con tus {months} últimos meses. Mide tus hábitos, no cuánto cobras.</p>
        {d.data.savedAt && <p className="mt-1 text-xs text-slate-400">Análisis del {new Date(d.data.savedAt).toLocaleDateString("es-ES", { day: "numeric", month: "long" })}</p>}
        {d.data.stale && <p className="mt-2 text-xs text-amber-700">Hemos mejorado el análisis desde entonces: actualízalo para verlo con las reglas nuevas.</p>}
      </div>
      {income && (
        <div className="finance-rise mt-6 border-t border-slate-100 pt-3.5" style={{ animationDelay: "120ms" }}>
          <span className="block text-[15px] font-semibold text-slate-900">Tus ingresos</span>
          <span className="mt-0.5 block text-[13.5px] leading-snug text-slate-600">{income.text}</span>
        </div>
      )}
      <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100">
        {factors.map((a, i) => {
          const t = tone(a.score);
          return (
            <li key={a.key} className="finance-rise flex items-start gap-3 py-3.5" style={{ animationDelay: `${200 + i * 90}ms` }}>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold text-slate-900">{a.title}</span>
                <span className="mt-0.5 block text-[13.5px] leading-snug text-slate-600">{a.detail}</span>
                <span className="mt-0.5 block text-xs text-slate-400">{a.reference}</span>
                {a.tip && <span className="mt-1 block text-xs text-blue-700">{a.tip}</span>}
              </span>
              <span className={`shrink-0 rounded-xl px-2.5 py-1 text-[15px] font-bold tabular-nums ${t.chip}`}>{a.score === null ? "—" : num(a.score)}</span>
            </li>
          );
        })}
      </ul>
      <button type="button" onClick={() => setDetail(false)} className="mt-4 w-full rounded-2xl bg-slate-100 py-3 text-sm font-semibold text-slate-700 active:bg-slate-200">Volver</button>
    </div>
  );
}
