"use client";
// Mercado · el semáforo frente a lo que pasó (16/12/2026, rehecho para que se entienda de un vistazo):
// la línea es el índice del mercado cripto y el fondo, de qué color estaba el semáforo cada día. Encima de cada tramo
// (días seguidos con el mismo color) se ve cuánto se movió el mercado durante ese tramo: si en un tramo rojo la línea
// baja, acertó; si sube, falló; y el número dice si fue mucho o poco.
// La línea sale de lo que se sabía cada mañana (lo que cambió el índice el día anterior), así que llega hasta hoy.
// Estudio de 6 años (2021-2026): la dirección la acierta un 53 % frente al 50 % del azar; lo que aporta es el tamaño
// de los movimientos (tras «Alcista», subidas de más del 10 % en una semana el 23 % de las veces; caídas así, el 10 %).
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { api, pct } from "./format";
import { useTradingRefresh } from "./navigation";

type State = "flojo" | "lateral" | "fuerte";
type Row = { day: string; state: State; reason: string | null; ret1: number | null };

const META: Record<State, { label: string; band: string; dot: string; text: string; chip: string }> = {
  flojo: { label: "Bajista", band: "#fee2e2", dot: "#ef4444", text: "text-red-600", chip: "bg-red-50 text-red-700" },
  lateral: { label: "Lateral", band: "#f1f5f9", dot: "#94a3b8", text: "text-slate-600", chip: "bg-slate-100 text-slate-700" },
  fuerte: { label: "Alcista", band: "#dcfce7", dot: "#22c55e", text: "text-emerald-600", chip: "bg-emerald-50 text-emerald-700" },
};
const RANGES = [
  { key: 30, label: "1M" },
  { key: 60, label: "2M" },
  { key: 180, label: "Todo" },
] as const;

const dayLabel = (d: string, long = false) =>
  new Intl.DateTimeFormat("es-ES", long ? { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" } : { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

/** ¿Acertó el tramo? Bajista si el mercado bajó; Alcista si subió. Lateral no apuesta: sin veredicto. */
const verdict = (st: State, move: number) => (st === "flojo" ? move < 0 : st === "fuerte" ? move > 0 : null);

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

  // Días en orden, con el nivel del índice al empezar cada día y lo que se movió ese día.
  const data = useMemo(() => {
    const all = [...(rows ?? [])].reverse();
    const level: number[] = [];
    all.forEach((r, i) => level.push(i === 0 ? 100 : level[i - 1] * (1 + (r.ret1 ?? 0))));
    const start = Math.max(0, all.length - days);
    const shown = all.slice(start);
    const lv = level.slice(start);
    // Movimiento de cada día: del nivel al empezarlo al del día siguiente (hoy aún no se sabe).
    const move = lv.map((v, i) => (i < lv.length - 1 ? lv[i + 1] / v - 1 : null));
    // Tramos: días seguidos con el mismo estado; su movimiento, de la mañana del primero a la del día siguiente al último.
    const runs: { a: number; b: number; state: State; move: number | null }[] = [];
    shown.forEach((r, i) => {
      const last = runs[runs.length - 1];
      if (last && last.state === r.state) last.b = i;
      else runs.push({ a: i, b: i, state: r.state, move: null });
    });
    for (const t of runs) {
      const end = t.b + 1 < lv.length ? lv[t.b + 1] : lv[t.b];
      t.move = t.b + 1 < lv.length || t.b > t.a ? end / lv[t.a] - 1 : null;
    }
    // Resumen: lo que hizo el mercado sumando solo los días de cada color, y en todo el periodo.
    const total = (st: State | null) => {
      let f = 1;
      let n = 0;
      move.forEach((m, i) => {
        if (m === null || (st && shown[i].state !== st)) return;
        f *= 1 + m;
        n++;
      });
      return { move: n ? f - 1 : null, n };
    };
    const runOf = shown.map((_, i) => runs.findIndex((t) => i >= t.a && i <= t.b));
    return { shown, lv, move, runs, runOf, all: total(null), flojo: total("flojo"), lateral: total("lateral"), fuerte: total("fuerte") };
  }, [rows, days]);

  if (rows === null) return <div className="h-72 animate-pulse rounded-2xl bg-slate-50" />;
  if (!rows.length) return null;

  const { shown, lv, move, runs, runOf } = data;
  const n = shown.length;
  const w = width;
  const labelsH = 22;
  const plotTop = labelsH + 4;
  const plotH = 190;
  const axisY = plotTop + plotH + 16;
  const h = axisY + 4;
  const step = w / Math.max(1, n);
  const lo = Math.min(...lv);
  const hi = Math.max(...lv);
  const pad = (hi - lo) * 0.08 || 1;
  const y = (v: number) => plotTop + ((hi + pad - v) / (hi - lo + 2 * pad)) * plotH;
  const cx = (i: number) => i * step + step / 2;
  const line = lv.map((v, i) => `${i ? "L" : "M"}${cx(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const labelIdx = n <= 1 ? [0] : [0, Math.round((n - 1) / 3), Math.round((2 * (n - 1)) / 3), n - 1].filter((v, i, a) => a.indexOf(v) === i);
  const hr = hover !== null ? shown[hover] : null;
  const hRun = hover !== null ? runs[runOf[hover]] : null;
  const today = shown[n - 1];

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setHover(Math.max(0, Math.min(n - 1, Math.floor((((e.clientX - rect.left) / rect.width) * w) / step))));
  };

  const card = (st: State) => {
    const t = data[st];
    const ok = t.move === null ? null : verdict(st, t.move);
    return (
      <div key={st} className="rounded-xl bg-slate-50 px-3 py-2.5">
        <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: META[st].dot }} /> Días en {META[st].label.toLowerCase()}
        </dt>
        <dd className={`mt-0.5 text-xl font-bold tabular-nums ${t.move === null ? "text-slate-400" : t.move >= 0 ? "text-emerald-600" : "text-red-600"}`}>{t.move === null ? "—" : pct(t.move * 100, 1)}</dd>
        <dd className="text-[11px] leading-snug text-slate-500">
          {t.n ? (
            <>
              el mercado en esos {t.n} días{ok === null ? "" : ok ? " · ✓ fue en la dirección" : " · ✗ fue al revés"}
            </>
          ) : (
            "ningún día en el periodo"
          )}
        </dd>
      </div>
    );
  };

  return (
    <section className="rounded-2xl bg-white">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-950 sm:text-xl">Mercado cripto · el semáforo frente a lo que pasó</h2>
          <p className="mt-0.5 max-w-2xl text-sm text-slate-500">
            La línea es el mercado; el color de fondo, lo que dijo el semáforo cada día. Si en lo <span className="font-semibold text-red-600">rojo</span> la línea baja y en lo <span className="font-semibold text-emerald-600">verde</span> sube, acierta. Encima de cada tramo, cuánto se movió.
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

      {/* Lo que hizo el mercado sumando solo los días de cada color, frente a todo el periodo. */}
      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {card("flojo")}
        {card("lateral")}
        {card("fuerte")}
        <div className="rounded-xl bg-slate-50 px-3 py-2.5">
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Todo el periodo</dt>
          <dd className={`mt-0.5 text-xl font-bold tabular-nums ${(data.all.move ?? 0) >= 0 ? "text-emerald-600" : "text-red-600"}`}>{data.all.move === null ? "—" : pct(data.all.move * 100, 1)}</dd>
          <dd className="text-[11px] leading-snug text-slate-500">el mercado en {data.all.n} días, para comparar</dd>
        </div>
      </dl>

      {/* Detalle del día: en su propia línea, encima de la gráfica (no tapa nada ni mueve nada). */}
      <div className="mt-4 flex h-6 items-center gap-2 overflow-hidden text-xs text-slate-600">
        {hr && hover !== null ? (
          <>
            <b className="text-slate-900">{dayLabel(hr.day, true)}</b>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${META[hr.state].chip}`}>{META[hr.state].label}</span>
            {move[hover] !== null && (
              <span>
                ese día <b className={`tabular-nums ${(move[hover] ?? 0) >= 0 ? "text-emerald-600" : "text-red-600"}`}>{pct((move[hover] ?? 0) * 100, 1)}</b>
              </span>
            )}
            {hRun && hRun.move !== null && (
              <span className="truncate">
                · tramo de {hRun.b - hRun.a + 1} {hRun.b > hRun.a ? "días" : "día"}: <b className={`tabular-nums ${hRun.move >= 0 ? "text-emerald-600" : "text-red-600"}`}>{pct(hRun.move * 100, 1)}</b>
              </span>
            )}
          </>
        ) : (
          <span className="text-slate-400">
            Hoy: <b className={META[today.state].text}>{META[today.state].label}</b> · pasa el dedo por la gráfica para ver cada día
          </span>
        )}
      </div>

      <div ref={box} className="relative mt-1 w-full">
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="block max-w-full touch-pan-y select-none" role="img" aria-label="Índice del mercado cripto con el color del semáforo de cada día" onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}>
          {/* Fondo: el color del semáforo, tramo a tramo. */}
          {runs.map((t) => (
            <rect key={`r${t.a}`} x={t.a * step} y={plotTop} width={(t.b - t.a + 1) * step} height={plotH} fill={META[t.state].band} opacity={hover === null || runOf[hover] === runs.indexOf(t) ? 1 : 0.55} />
          ))}
          {/* Encima de cada tramo: cuánto se movió el mercado, con ✓ o ✗ si apostaba (si cabe). */}
          {runs.map((t) => {
            const wd = (t.b - t.a + 1) * step;
            if (t.move === null || wd < 38) return null;
            const ok = verdict(t.state, t.move);
            return (
              <text key={`l${t.a}`} x={(t.a * step + (t.b + 1) * step) / 2} y={labelsH - 6} fontSize="11" fontWeight={600} textAnchor="middle" fill={ok === null ? "#64748b" : ok ? "#059669" : "#dc2626"}>
                {ok === null ? "" : ok ? "✓ " : "✗ "}
                {pct(t.move * 100, 0)}
              </text>
            );
          })}
          <path d={line} fill="none" stroke="#0f172a" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {labelIdx.map((i, k) => (
            <text key={i} x={k === 0 ? 0 : k === labelIdx.length - 1 ? w : cx(i)} y={axisY} fontSize="11" fill="#94a3b8" textAnchor={k === 0 ? "start" : k === labelIdx.length - 1 ? "end" : "middle"}>
              {dayLabel(shown[i].day)}
            </text>
          ))}
          {hover !== null ? (
            <g>
              <line x1={cx(hover)} x2={cx(hover)} y1={plotTop} y2={plotTop + plotH} stroke="#475569" strokeDasharray="3 3" />
              <circle cx={cx(hover)} cy={y(lv[hover])} r={4.5} fill="white" stroke="#0f172a" strokeWidth={2} />
            </g>
          ) : (
            <circle cx={cx(n - 1)} cy={y(lv[n - 1])} r={4} fill="#0f172a" />
          )}
        </svg>
      </div>

      <p className="mt-3 max-w-2xl text-[11px] leading-snug text-slate-400">
        Lateral no apuesta: es «no hay tendencia clara o hay riesgo de rebote». En 6 años (2021-2026) el semáforo acierta la dirección un 53 % de las veces (al azar, 50 %); lo que aporta es el tamaño: en verde, las subidas grandes son más del doble de frecuentes que las caídas grandes.
      </p>
    </section>
  );
}
