"use client";
// Mercado · previsión frente a realidad (15/12/2026): cada día, lo que dijo el SEMÁFORO al empezar el día (Bajista,
// Lateral o Alcista) y, debajo, lo que hizo después el índice cripto en los 7 días siguientes. Los últimos 7 días aún
// no tienen realidad (se rellena sola pasada una semana).
// 16/12/2026: ya no se mide «acierto» (en un periodo que solo cae, cualquier «Bajista» acierta: daba un 90 % engañoso).
// Se compara lo que hizo el mercado tras cada estado con lo normal en el mismo periodo. Estudio de 6 años
// (2021-2026, 2.167 días): la dirección la acierta un 53 % frente al 50 % del azar; su valor está en el tamaño del
// movimiento (tras «Alcista», subidas de más del 10 % el 23 % de las semanas frente a caídas así el 10 %).
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { api, pct } from "./format";
import { useTradingRefresh } from "./navigation";

type State = "flojo" | "lateral" | "fuerte";
type Row = { day: string; state: State; reason: string | null; d1: number | null; d3: number | null; d7: number | null };

const META: Record<State, { label: string; fill: string; text: string }> = {
  flojo: { label: "Bajista", fill: "#ef4444", text: "text-red-600" },
  lateral: { label: "Lateral", fill: "#94a3b8", text: "text-slate-600" },
  fuerte: { label: "Alcista", fill: "#22c55e", text: "text-emerald-600" },
};
/** Por debajo de este movimiento (en 7 días) se considera que el mercado fue lateral. */
const FLAT = 0.03;
const RANGES = [
  { key: 30, label: "1M" },
  { key: 60, label: "2M" },
  { key: 180, label: "Todo" },
] as const;

const dayLabel = (d: string, long = false) =>
  new Intl.DateTimeFormat("es-ES", long ? { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" } : { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

/** ¿Fue en la dirección prevista? Solo tiene sentido para Bajista y Alcista. */
function sameWay(r: Row): boolean | null {
  if (r.d7 === null || r.state === "lateral") return null;
  return r.state === "flojo" ? r.d7 < 0 : r.d7 > 0;
}
const avgOf = (xs: Row[]) => (xs.length ? xs.reduce((a, r) => a + (r.d7 ?? 0), 0) / xs.length : null);
const shareOf = (xs: Row[], f: (r: Row) => boolean) => (xs.length ? xs.filter(f).length / xs.length : null);
const down = (r: Row) => (r.d7 ?? 0) < 0;
const up = (r: Row) => (r.d7 ?? 0) > 0;
const flat = (r: Row) => Math.abs(r.d7 ?? 0) < FLAT;

export function SemaforoHistory() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [days, setDays] = useState<number>(180);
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

  const shown = useMemo(() => (rows ?? []).slice(0, days).reverse(), [rows, days]);
  // Lo normal en el periodo frente a lo que pasó tras cada estado.
  const stats = useMemo(() => {
    const done = shown.filter((r) => r.d7 !== null);
    const of = (st: State) => done.filter((r) => r.state === st);
    return {
      all: { n: done.length, avg: avgOf(done), down: shareOf(done, down), up: shareOf(done, up), flat: shareOf(done, flat) },
      flojo: { n: of("flojo").length, avg: avgOf(of("flojo")), share: shareOf(of("flojo"), down) },
      lateral: { n: of("lateral").length, avg: avgOf(of("lateral")), share: shareOf(of("lateral"), flat) },
      fuerte: { n: of("fuerte").length, avg: avgOf(of("fuerte")), share: shareOf(of("fuerte"), up) },
    };
  }, [shown]);

  if (rows === null) return <div className="h-64 animate-pulse rounded-2xl bg-slate-50" />;
  if (!rows.length) return null;

  // Geometría: franja de previsión arriba; barras de lo que pasó (7 días) debajo, hacia arriba o abajo desde 0.
  const w = width;
  const stripY = 18;
  const stripH = 16;
  const barsTop = stripY + stripH + 14;
  const barsH = 150;
  const axisY = barsTop + barsH + 16;
  const h = axisY + 6;
  const n = shown.length;
  const step = w / Math.max(1, n);
  const gap = step > 6 ? 2 : step > 3 ? 1 : 0;
  const maxAbs = Math.max(0.05, ...shown.map((r) => Math.abs(r.d7 ?? 0)));
  const zero = barsTop + barsH / 2;
  const yv = (v: number) => zero - (v / maxAbs) * (barsH / 2 - 4);
  const ticks = [maxAbs, maxAbs / 2, 0, -maxAbs / 2, -maxAbs].map((v) => Math.round(v * 100) / 100);
  const labelIdx = n <= 1 ? [0] : [0, Math.round((n - 1) / 3), Math.round((2 * (n - 1)) / 3), n - 1].filter((v, i, a) => a.indexOf(v) === i);
  const hr = hover !== null ? shown[hover] : null;

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * w;
    setHover(Math.max(0, Math.min(n - 1, Math.floor(px / step))));
  };

  const today = rows[0];
  return (
    <section className="rounded-2xl bg-white">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-950 sm:text-xl">Mercado cripto · previsión y realidad</h2>
          <p className="mt-0.5 text-sm text-slate-500">
            Hoy: <b className={META[today.state].text}>{META[today.state].label}</b>. Cada día, lo que previó el semáforo y lo que hizo después el mercado en 7 días.
          </p>
        </div>
      </div>

      {/* Qué hizo el mercado en los 7 días siguientes a cada estado, frente a lo normal en el mismo periodo. */}
      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl bg-slate-50 px-3 py-2.5">
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Lo normal</dt>
          <dd className={`mt-0.5 text-xl font-bold tabular-nums ${(stats.all.avg ?? 0) >= 0 ? "text-emerald-600" : "text-red-600"}`}>{stats.all.avg === null ? "—" : pct(stats.all.avg * 100, 1)}</dd>
          <dd className="text-[11px] leading-snug text-slate-500">
            {stats.all.n ? <>de media en 7 días · bajó {Math.round((stats.all.down ?? 0) * 100)} % de las veces · {stats.all.n} días</> : "aún sin evaluar"}
          </dd>
        </div>
        {(["flojo", "lateral", "fuerte"] as State[]).map((st) => {
          const x = stats[st];
          const base = st === "flojo" ? stats.all.down : st === "fuerte" ? stats.all.up : stats.all.flat;
          const what = st === "flojo" ? "bajó" : st === "fuerte" ? "subió" : "se movió menos de un 3 %";
          return (
            <div key={st} className="rounded-xl bg-slate-50 px-3 py-2.5">
              <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                <span className="h-2 w-2 rounded-full" style={{ background: META[st].fill }} /> Tras {META[st].label}
              </dt>
              <dd className={`mt-0.5 text-xl font-bold tabular-nums ${x.avg === null ? "text-slate-400" : x.avg >= 0 ? "text-emerald-600" : "text-red-600"}`}>{x.avg === null ? "—" : pct(x.avg * 100, 1)}</dd>
              <dd className="text-[11px] leading-snug text-slate-500">
                {x.n ? (
                  <>
                    de media · {what} {Math.round((x.share ?? 0) * 100)} % de las veces (normal {Math.round((base ?? 0) * 100)} %) · {x.n} días
                  </>
                ) : (
                  "sin días en el periodo"
                )}
              </dd>
            </div>
          );
        })}
      </dl>

      <div ref={box} className="relative mt-4 w-full">
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="block max-w-full touch-pan-y select-none" role="img" aria-label="Previsión del semáforo frente a lo que hizo el mercado" onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}>
          <text x={0} y={12} fontSize="11" fill="#64748b">Previsión</text>
          {shown.map((r, i) => (
            <rect key={`s${r.day}`} x={i * step + gap / 2} y={stripY} width={Math.max(1, step - gap)} height={stripH} rx={step > 6 ? 3 : 0} fill={META[r.state].fill} opacity={hover === null || hover === i ? 1 : 0.45} />
          ))}
          <text x={0} y={barsTop - 3} fontSize="11" fill="#64748b">Qué hizo el mercado en los 7 días siguientes</text>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={0} x2={w} y1={yv(v)} y2={yv(v)} stroke={v === 0 ? "#cbd5e1" : "#f1f5f9"} />
              {v !== 0 && <text x={w - 2} y={yv(v) - 3} fontSize="10" fill="#94a3b8" textAnchor="end">{pct(v * 100, 0)}</text>}
            </g>
          ))}
          {shown.map((r, i) => {
            if (r.d7 === null) return <rect key={`b${r.day}`} x={i * step + gap / 2} y={zero - 1} width={Math.max(1, step - gap)} height={2} fill="#e2e8f0" />;
            const y0 = yv(Math.max(0, r.d7));
            const y1 = yv(Math.min(0, r.d7));
            return (
              <rect
                key={`b${r.day}`}
                x={i * step + gap / 2}
                y={y0}
                width={Math.max(1, step - gap)}
                height={Math.max(1, y1 - y0)}
                rx={step > 6 ? 2 : 0}
                fill={r.d7 >= 0 ? "#22c55e" : "#ef4444"}
                opacity={hover === null || hover === i ? 1 : 0.45}
              />
            );
          })}
          {labelIdx.map((i, k) => (
            <text key={i} x={k === 0 ? 0 : k === labelIdx.length - 1 ? w : i * step + step / 2} y={axisY} fontSize="11" fill="#94a3b8" textAnchor={k === 0 ? "start" : k === labelIdx.length - 1 ? "end" : "middle"}>
              {dayLabel(shown[i].day)}
            </text>
          ))}
          {hover !== null && <line x1={hover * step + step / 2} x2={hover * step + step / 2} y1={stripY - 4} y2={barsTop + barsH} stroke="#94a3b8" strokeDasharray="3 3" />}
        </svg>
        {hr && hover !== null && (
          <div
            className="pointer-events-none absolute left-0 top-0 z-10 w-56 rounded-xl border border-slate-200/70 bg-white/90 px-3 py-2 text-xs shadow-[0_8px_24px_-8px_rgba(15,23,42,0.25)] backdrop-blur-md transition-transform duration-75 ease-out"
            style={{ transform: `translate(${Math.min(Math.max(hover * step + step / 2 - 112, 0), Math.max(0, w - 224))}px, ${barsTop + 8}px)` }}
          >
            <div className="mb-1 text-[11px] font-medium text-slate-500">{dayLabel(hr.day, true)}</div>
            <div className="flex items-baseline justify-between gap-4 leading-[18px]">
              <span className="text-slate-500">Previsión</span>
              <b className={`font-semibold ${META[hr.state].text}`}>{META[hr.state].label}</b>
            </div>
            {hr.d7 === null ? (
              <div className="leading-[18px] text-slate-500">Realidad: pendiente (faltan días)</div>
            ) : (
              <>
                {([["1 día", hr.d1], ["3 días", hr.d3], ["7 días", hr.d7]] as const).map(([k, v]) => (
                  <div key={k} className="flex items-baseline justify-between gap-4 leading-[18px]">
                    <span className="text-slate-500">Mercado en {k}</span>
                    <b className={`font-semibold tabular-nums ${(v ?? 0) >= 0 ? "text-emerald-600" : "text-red-600"}`}>{pct((v ?? 0) * 100, 1)}</b>
                  </div>
                ))}
                {sameWay(hr) !== null && (
                  <div className="flex items-baseline justify-between gap-4 leading-[18px]">
                    <span className="text-slate-500">Dirección</span>
                    <b className={`font-semibold ${sameWay(hr) ? "text-emerald-600" : "text-red-600"}`}>{sameWay(hr) ? "La prevista" : "La contraria"}</b>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-[11px] leading-snug text-slate-400">
          Compara lo que hizo el mercado tras cada estado con lo normal en el mismo periodo: si todo el periodo cae, que «Bajista» acierte no dice nada.
          En 6 años (2021-2026) la dirección coincide un 53 % de las veces (al azar, 50 %); lo que aporta es el tamaño: tras «Alcista» la semana sube más de un 10 % el 23 % de las veces y cae así el 10 %.
        </p>
        <div role="group" aria-label="Periodo" className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-semibold">
          {RANGES.map((r) => (
            <button key={r.key} type="button" aria-pressed={days === r.key} onClick={() => setDays(r.key)} className={`rounded-md px-3 py-1.5 ${days === r.key ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}>
              {r.label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
