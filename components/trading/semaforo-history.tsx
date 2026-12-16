"use client";
// Mercado · el semáforo frente a lo que pasó (16/12/2026, tercera versión, diseñada con Miguel sobre bocetos):
// - Arriba, dos líneas: el mercado real y la estimación del semáforo. Cada mañana la estimación parte del precio real y
//   baja (Bajista), sube (Alcista) o se queda (Lateral) lo que se mueve un día normal. Alrededor, el margen de acierto
//   (un día normal). El fondo de cada tramo lleva el color de lo que dijo el semáforo.
// - Debajo, una barra por día con el tamaño del error: verde si quedó dentro del margen, roja si se pasó.
// La regla de la nota es la de lib/trading/semaforo-score.ts (la misma que se guarda en la base de datos y se usa en
// los estudios de 6 años).
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { api, pct } from "./format";
import { useTradingRefresh } from "./navigation";
import { scoreDays, scoreSummary, type ScoreState } from "@/lib/trading/semaforo-score";

type Row = { day: string; state: ScoreState; ret1: number | null };

const META: Record<ScoreState, { label: string; band: string; dot: string; text: string; chip: string }> = {
  flojo: { label: "Bajista", band: "rgba(239,68,68,0.10)", dot: "#ef4444", text: "text-red-600", chip: "bg-red-50 text-red-700" },
  lateral: { label: "Lateral", band: "rgba(100,116,139,0.10)", dot: "#94a3b8", text: "text-slate-600", chip: "bg-slate-100 text-slate-700" },
  fuerte: { label: "Alcista", band: "rgba(34,197,94,0.12)", dot: "#22c55e", text: "text-emerald-600", chip: "bg-emerald-50 text-emerald-700" },
};
const REAL = "#2563eb";
const EST = "#f97316";
const RANGES = [
  { key: 30, label: "1M" },
  { key: 60, label: "2M" },
  { key: 180, label: "Todo" },
] as const;

const dayLabel = (d: string, long = false) =>
  new Intl.DateTimeFormat("es-ES", long ? { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" } : { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

export function SemaforoHistory() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [days, setDays] = useState<number>(60);
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);

  const load = useCallback(() => {
    api<Row[]>("semaforo/historial").then(setRows, () => setRows([]));
  }, []);
  useEffect(() => load(), [load]);
  useTradingRefresh(load);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [rows]);

  // Nota de todos los días (con su historia para el «día normal») y, del periodo elegido, solo los ya terminados.
  const view = useMemo(() => {
    const all = scoreDays([...(rows ?? [])].reverse());
    const done = all.filter((d) => d.real !== null && d.est !== null);
    const shown = done.slice(-days);
    // Niveles: el mercado real empieza en 100 la mañana del primer día.
    const open: number[] = [];
    let L = 100;
    for (const d of shown) {
      open.push(L);
      L *= 1 + (d.real ?? 0);
    }
    // Referencia: la nota que sacaría quien no apuesta nunca (siempre «Lateral»). Para servir, el semáforo tiene que superarla.
    const flat = scoreDays([...(rows ?? [])].reverse().map((r) => ({ ...r, state: "lateral" as const }))).filter((d) => d.real !== null && d.est !== null).slice(-days);
    return { shown, open, sum: scoreSummary(shown), ref: scoreSummary(flat), pending: all.length ? all[all.length - 1] : null };
  }, [rows, days]);

  if (rows === null) return <div className="h-80 animate-pulse rounded-2xl bg-slate-50" />;
  if (!rows.length) return null;

  const { shown, open, sum, ref, pending } = view;
  const n = shown.length;
  if (n < 2) return null;
  const w = width;
  const step = w / n;
  // Gráfica de arriba: puntos al final de cada día.
  const realEnd = shown.map((d, i) => open[i] * (1 + (d.real ?? 0)));
  const estEnd = shown.map((d, i) => open[i] * (1 + (d.est ?? 0)));
  const hiEnd = shown.map((d, i) => open[i] * (1 + (d.est ?? 0) + (d.normal ?? 0)));
  const loEnd = shown.map((d, i) => open[i] * (1 + (d.est ?? 0) - (d.normal ?? 0)));
  const vals = [...realEnd, ...hiEnd, ...loEnd];
  const vmin = Math.min(...vals);
  const vmax = Math.max(...vals);
  const vpad = (vmax - vmin) * 0.06 || 1;
  const top = { y: 4, h: 210 };
  const yT = (v: number) => top.y + ((vmax + vpad - v) / (vmax - vmin + 2 * vpad)) * top.h;
  const x0 = (i: number) => i * step;
  const xc = (i: number) => i * step + step / 2;
  // Gráfica de abajo: error de cada día frente a su margen.
  const bot = { y: top.y + top.h + 30, h: 90 };
  const emax = Math.max(...shown.map((d) => Math.max(d.err ?? 0, d.normal ?? 0))) * 1.1 || 0.01;
  const yB = (v: number) => bot.y + bot.h - (v / emax) * bot.h;
  const axisY = bot.y + bot.h + 16;
  const h = axisY + 4;
  const corridor = shown.map((_, i) => `${i ? "L" : "M"}${x0(i).toFixed(1)},${yT(hiEnd[i]).toFixed(1)}L${(x0(i) + step).toFixed(1)},${yT(hiEnd[i]).toFixed(1)}`).join("")
    + shown.map((_, k) => {
      const i = n - 1 - k;
      return `L${(x0(i) + step).toFixed(1)},${yT(loEnd[i]).toFixed(1)}L${x0(i).toFixed(1)},${yT(loEnd[i]).toFixed(1)}`;
    }).join("") + "Z";
  const estPath = shown.map((_, i) => `${i ? "L" : "M"}${x0(i).toFixed(1)},${yT(estEnd[i]).toFixed(1)}L${(x0(i) + step).toFixed(1)},${yT(estEnd[i]).toFixed(1)}`).join("");
  const realPath = shown.map((_, i) => `${i ? "L" : "M"}${xc(i).toFixed(1)},${yT(realEnd[i]).toFixed(1)}`).join("");
  const marginPath = shown.map((d, i) => `${i ? "L" : "M"}${x0(i).toFixed(1)},${yB(d.normal ?? 0).toFixed(1)}L${(x0(i) + step).toFixed(1)},${yB(d.normal ?? 0).toFixed(1)}`).join("");
  // Fondo por tramos.
  const runs: { a: number; b: number; state: ScoreState }[] = [];
  shown.forEach((d, i) => {
    const last = runs[runs.length - 1];
    if (last && last.state === d.state) last.b = i;
    else runs.push({ a: i, b: i, state: d.state });
  });
  const labelIdx = [0, Math.round((n - 1) / 3), Math.round((2 * (n - 1)) / 3), n - 1].filter((v, i, a) => a.indexOf(v) === i);
  const hd = hover !== null ? shown[hover] : null;
  const gap = step > 5 ? 1.5 : 0.5;

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setHover(Math.max(0, Math.min(n - 1, Math.floor((((e.clientX - rect.left) / rect.width) * w) / step))));
  };
  const statesIn = (["flojo", "lateral", "fuerte"] as ScoreState[]).map((st) => ({ st, ...scoreSummary(shown.filter((d) => d.state === st)) }));

  return (
    <section className="rounded-2xl bg-white">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-950 sm:text-xl">Mercado cripto · el semáforo frente a lo que pasó</h2>
          <p className="mt-0.5 max-w-2xl text-sm text-slate-500">
            Cada mañana el semáforo estima cuánto se moverá el mercado ese día. Si la línea real queda dentro del margen de la estimada, cuenta como acierto.
          </p>
        </div>
        <div role="group" aria-label="Periodo" className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-semibold">
          {RANGES.map((r) => (
            <button key={r.key} type="button" aria-pressed={days === r.key} onClick={() => setDays(r.key)} className={`rounded-md px-3 py-1.5 ${days === r.key ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}>
              {r.label}
            </button>
          ))}
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl bg-slate-50 px-3 py-2.5">
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Días dentro del margen</dt>
          <dd className="mt-0.5 text-xl font-bold tabular-nums text-slate-900">{sum.n ? `${Math.round((sum.hits / sum.n) * 100)} %` : "—"}</dd>
          <dd className="text-[11px] text-slate-500">{sum.hits} de {sum.n} días</dd>
        </div>
        <div className="rounded-xl bg-slate-50 px-3 py-2.5">
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Error medio por día</dt>
          <dd className="mt-0.5 text-xl font-bold tabular-nums text-slate-900">{sum.meanErr === null ? "—" : `${(sum.meanErr * 100).toFixed(1).replace(".", ",")} %`}</dd>
          <dd className="text-[11px] text-slate-500">margen de hoy: {pending?.normal ? `${(pending.normal * 100).toFixed(1).replace(".", ",")} %` : "—"} (un día normal)</dd>
        </div>
        <div className="rounded-xl bg-slate-50 px-3 py-2.5">
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Sin apostar nunca</dt>
          <dd className="mt-0.5 text-xl font-bold tabular-nums text-slate-900">{ref.n ? `${Math.round((ref.hits / ref.n) * 100)} %` : "—"}</dd>
          <dd className="text-[11px] text-slate-500">si dijera siempre Lateral: la nota a superar</dd>
        </div>
        {statesIn.filter((s) => s.n).slice(0, 1).map((s) => (
          <div key={s.st} className="rounded-xl bg-slate-50 px-3 py-2.5">
            <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: META[s.st].dot }} /> Días {META[s.st].label.toLowerCase()}
            </dt>
            <dd className="mt-0.5 text-xl font-bold tabular-nums text-slate-900">{Math.round((s.hits / s.n) * 100)} %</dd>
            <dd className="text-[11px] text-slate-500">{s.hits} de {s.n} dentro del margen</dd>
          </div>
        ))}
      </dl>

      {/* Leyenda y, al pasar el dedo, el detalle del día: en su sitio fijo, sin tapar la gráfica. */}
      <div className="mt-4 flex min-h-[40px] flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
        {hd && hover !== null ? (
          <>
            <b className="text-slate-900">{dayLabel(hd.day, true)}</b>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${META[hd.state].chip}`}>{META[hd.state].label}</span>
            <span>
              estimó <b className="tabular-nums" style={{ color: EST }}>{pct((hd.est ?? 0) * 100, 1)}</b>
            </span>
            <span>
              fue <b className="tabular-nums" style={{ color: REAL }}>{pct((hd.real ?? 0) * 100, 1)}</b>
            </span>
            <span>
              error <b className={`tabular-nums ${hd.hit ? "text-emerald-600" : "text-red-600"}`}>{((hd.err ?? 0) * 100).toFixed(1).replace(".", ",")} %</b>
              <span className="text-slate-400"> · margen {((hd.normal ?? 0) * 100).toFixed(1).replace(".", ",")} % → {hd.hit ? "dentro" : "fuera"}</span>
            </span>
          </>
        ) : (
          <>
            <span className="flex items-center gap-1.5"><span className="h-0.5 w-4" style={{ background: REAL }} /> Real</span>
            <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed" style={{ borderColor: EST }} /> Estimada</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-3.5 rounded-sm" style={{ background: "rgba(249,115,22,0.18)" }} /> Margen de acierto</span>
            {(["flojo", "lateral", "fuerte"] as ScoreState[]).map((st) => (
              <span key={st} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: META[st].band.replace(/0\.1\d?\)/, "0.35)") }} /> {META[st].label}</span>
            ))}
          </>
        )}
      </div>

      <div ref={box} className="relative mt-1 w-full">
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="block max-w-full touch-pan-y select-none" role="img" aria-label="Mercado real frente a la estimación del semáforo, con el margen de acierto y el error de cada día" onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}>
          {runs.map((t) => (
            <rect key={`r${t.a}`} x={x0(t.a)} y={top.y} width={(t.b - t.a + 1) * step} height={top.h} fill={META[t.state].band} />
          ))}
          <path d={corridor} fill="rgba(249,115,22,0.16)" />
          <path d={estPath} fill="none" stroke={EST} strokeWidth={1.75} strokeDasharray="4 3" />
          <path d={realPath} fill="none" stroke={REAL} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {step >= 5 && shown.map((d, i) => <circle key={`p${d.day}`} cx={xc(i)} cy={yT(realEnd[i])} r={2.25} fill={REAL} />)}

          <text x={0} y={bot.y - 8} fontSize="11" fill="#64748b">Error de cada día</text>
          <line x1={0} x2={w} y1={bot.y + bot.h} y2={bot.y + bot.h} stroke="#e2e8f0" />
          {shown.map((d, i) => (
            <rect key={`e${d.day}`} x={x0(i) + gap / 2} y={yB(d.err ?? 0)} width={Math.max(1, step - gap)} height={Math.max(1, bot.y + bot.h - yB(d.err ?? 0))} rx={step > 6 ? 2 : 0} fill={d.hit ? "#10b981" : "#ef4444"} opacity={hover === null || hover === i ? 1 : 0.5} />
          ))}
          <path d={marginPath} fill="none" stroke="#475569" strokeWidth={1.5} strokeDasharray="6 4" />
          <text x={w - 2} y={yB(shown[n - 1].normal ?? 0) - 4} fontSize="10" fill="#475569" textAnchor="end">margen</text>

          {labelIdx.map((i, k) => (
            <text key={i} x={k === 0 ? 0 : k === labelIdx.length - 1 ? w : xc(i)} y={axisY} fontSize="11" fill="#94a3b8" textAnchor={k === 0 ? "start" : k === labelIdx.length - 1 ? "end" : "middle"}>
              {dayLabel(shown[i].day)}
            </text>
          ))}
          {hover !== null && (
            <g>
              <line x1={xc(hover)} x2={xc(hover)} y1={top.y} y2={bot.y + bot.h} stroke="#475569" strokeDasharray="3 3" />
              <circle cx={xc(hover)} cy={yT(realEnd[hover])} r={4.5} fill="white" stroke={REAL} strokeWidth={2} />
            </g>
          )}
        </svg>
      </div>

      <p className="mt-3 max-w-2xl text-[11px] leading-snug text-slate-400">
        Día normal = lo que se movió el mercado de media en los 60 días anteriores (hoy, {pending?.normal ? `${(pending.normal * 100).toFixed(1).replace(".", ",")} %` : "—"}). Bajista estima que bajará eso, Alcista que subirá eso y Lateral que se quedará igual. El margen de acierto es ese mismo día normal. Hoy:{" "}
        {pending && <b className={META[pending.state].text}>{META[pending.state].label}</b>} (se puntúa mañana).
      </p>
    </section>
  );
}
