"use client";
// La gráfica de toda la app: área con degradado, línea de referencia, ejes dentro de la gráfica, globo flotante
// con el detalle y los mismos periodos (1D · 1S · 1M · 3M · 1A · Todo) en todas las pantallas.
import { Segmented } from "./ui";
import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from "react";
import { eur, eur0, pct } from "./format";

type Point = { day: string; equity: number };

/** Día de hoy en Madrid (AAAA-MM-DD). */
const todayMadrid = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(new Date());

/**
 * Las curvas guardadas son de cierre (un punto por sesión). Se añade el patrimonio de ahora como
 * punto de hoy para que la línea se mueva durante el día; al cierre lo sustituye el definitivo.
 */
export function withLivePoint(points: Point[], equityNow: number | null | undefined): Point[] {
  if (equityNow === null || equityNow === undefined || !Number.isFinite(equityNow) || !points.length) return points;
  const today = todayMadrid();
  const last = points[points.length - 1];
  if (last.day.slice(0, 10) >= today) return [...points.slice(0, -1), { day: last.day, equity: equityNow }];
  return [...points, { day: today, equity: equityNow }];
}

const DAY = 86_400_000;

/** Periodos de TODAS las gráficas de la app (Inicio, Mi cartera, Cartera virtual, agentes): mismos botones, mismo orden. */
export const PERIODS = [
  { key: "1d", label: "1D", ms: DAY },
  { key: "1s", label: "1S", ms: 7 * DAY },
  { key: "1m", label: "1M", ms: 31 * DAY },
  { key: "3m", label: "3M", ms: 92 * DAY },
  { key: "1a", label: "1A", ms: 365 * DAY },
  { key: "todo", label: "Todo", ms: 0 },
] as const;
export type PeriodKey = (typeof PERIODS)[number]["key"];
export const periodMs = (key: PeriodKey) => PERIODS.find((p) => p.key === key)!.ms;

/** Los puntos del periodo (contado hacia atrás desde ahora). Si quedan menos de dos, los dos últimos. */
export function cutPeriod<P extends { day: string }>(points: P[], key: PeriodKey): P[] {
  const ms = periodMs(key);
  if (!ms || points.length < 2) return points;
  const from = Date.now() - ms;
  const cut = points.filter((p) => new Date(p.day).getTime() >= from);
  return cut.length >= 2 ? cut : points.slice(-2);
}

/** Selector de periodo, siempre debajo de la gráfica y a todo el ancho. */
export function PeriodPicker({ value, onChange, className = "mt-3" }: { value: PeriodKey; onChange: (v: PeriodKey) => void; className?: string }) {
  return (
    <div className={className}>
      <Segmented full="always" label="Periodo" value={value} onChange={onChange} options={PERIODS.map((p) => ({ value: p.key, label: p.label }))} />
    </div>
  );
}

const dayLabel = (d: string, long = false, intraday = false) =>
  new Intl.DateTimeFormat(
    "es-ES",
    intraday
      ? { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" }
      : long
        ? { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }
        : { day: "numeric", month: "short", timeZone: "UTC" },
  ).format(new Date(d));

/** Cuatro valores redondos para el eje vertical. */
function ticks(lo: number, hi: number) {
  const span = hi - lo || Math.abs(hi) * 0.02 || 1;
  const raw = span / 3;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.floor(lo / step) * step; v <= Math.ceil(hi / step) * step + step * 0.01; v += step) out.push(v);
  return out;
}

/**
 * La gráfica de la app. Un solo diseño: a todo el ancho, valores del eje dentro de la gráfica, el detalle en un globo
 * flotante junto al punto (no mueve nada) y, si se pide, el selector de periodo debajo.
 * - unit "eur": euros. unit "pct": rentabilidad sobre el capital inicial (Todo) o sobre el inicio del periodo.
 * - balanceOnly: saldo real en euros, sin presentar ingresos ni retiradas como rentabilidad.
 */
export function EquityChart({
  points,
  initial,
  height = 170,
  periods = false,
  defaultPeriod = "todo",
  unit = "eur",
  bare = false,
  fill = false,
  intraday = false,
  balanceOnly = false,
  empty = "El gráfico se dibuja con el cierre de cada sesión a partir de que la cartera tenga actividad.",
}: {
  points: Point[];
  initial: number;
  height?: number;
  /** Con su propio selector de periodo debajo (si el periodo lo controla la pantalla, usa PeriodPicker). */
  periods?: boolean;
  defaultPeriod?: PeriodKey;
  unit?: "eur" | "pct";
  /** Sin ejes ni textos: solo la línea (filas pequeñas). */
  bare?: boolean;
  /** Ajusta la gráfica a la altura disponible del contenedor en lugar de imponer una altura fija. */
  fill?: boolean;
  /** Hora en puntos y ejes; posición horizontal proporcional al tiempo transcurrido. */
  intraday?: boolean;
  balanceOnly?: boolean;
  empty?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [measuredHeight, setMeasuredHeight] = useState(height);
  const [period, setPeriod] = useState<PeriodKey>(defaultPeriod);
  const [hover, setHover] = useState<number | null>(null);
  const uid = useId().replace(/:/g, "");

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      setWidth(Math.max(bare ? 1 : 200, Math.round(e.contentRect.width)));
      if (fill) setMeasuredHeight(Math.max(1, Math.round(e.contentRect.height)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [bare, fill]);

  const shown = useMemo(() => (periods ? cutPeriod(points, period) : points), [points, period, periods]);
  const picker = periods && !bare ? <PeriodPicker value={period} onChange={setPeriod} className="mt-3 shrink-0" /> : null;

  if (points.length < 2)
    return (
      <div className={fill ? "flex h-full flex-col" : ""}>
        <p className={`px-2 py-8 text-center text-sm text-slate-500 ${fill ? "flex-1" : ""}`}>{empty}</p>
        {picker}
      </div>
    );

  const all = !periods || period === "todo";
  // Referencia de la rentabilidad: el capital inicial si se ve todo; si no, el valor al empezar el periodo.
  const ref = balanceOnly ? shown[0].equity : all ? initial : shown[0].equity;
  const asPct = unit === "pct" && !balanceOnly;
  const val = (e: number) => (asPct ? ((e - ref) / (ref || 1)) * 100 : e);
  const fmtAxis = (v: number, span: number) => (asPct ? pct(v, span < 4 ? 1 : 0) : balanceOnly ? eur(v, 2) : eur0(v));
  const pad = bare ? { l: 4, r: 6, t: 6, b: 4 } : { l: 2, r: 2, t: 18, b: 24 };
  const w = width;
  const h = fill ? measuredHeight : height;
  const series = shown.map((p) => val(p.equity));
  const baseLine = balanceOnly ? null : asPct ? 0 : all ? initial : null;
  const vals = series.concat(baseLine !== null ? [baseLine] : []);
  const yt = ticks(Math.min(...vals), Math.max(...vals));
  const min = Math.min(...series);
  const max = Math.max(...series);
  const span = max - min || Math.abs(max) * 0.01 || 1;
  const lo = bare ? min - span * 0.15 : Math.min(...vals) - span * 0.08;
  const hi = bare ? max + span * 0.15 : Math.max(...vals) + span * 0.14;
  const startAt = new Date(shown[0].day).getTime();
  const endAt = new Date(shown[shown.length - 1].day).getTime();
  const duration = Math.max(1, endAt - startAt);
  const x = (i: number) => pad.l + (
    intraday ? (new Date(shown[i].day).getTime() - startAt) / duration : i / (shown.length - 1)
  ) * (w - pad.l - pad.r);
  const y = (v: number) => pad.t + ((hi - v) / (hi - lo)) * (h - pad.t - pad.b);
  const line = series.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const last = shown[shown.length - 1].equity;
  const up = last >= ref;
  const col = balanceOnly ? "#2563eb" : up ? "#16a34a" : "#dc2626";
  const grad = `eq-${uid}`;
  // Etiquetas del eje X: repartidas por tiempo y nunca más juntas de ~90 px.
  const xIdx = (() => {
    const lastI = shown.length - 1;
    const n = w < 420 ? 3 : 4;
    const nearest = (t: number) => {
      let best = 0;
      for (let i = 1; i <= lastI; i++) if (Math.abs(new Date(shown[i].day).getTime() - t) < Math.abs(new Date(shown[best].day).getTime() - t)) best = i;
      return best;
    };
    const cand: number[] = shown.length <= n ? shown.map((_, i) => i) : Array.from({ length: n }, (_, k) => (intraday ? nearest(startAt + (duration * k) / (n - 1)) : Math.round((lastI * k) / (n - 1))));
    const out: number[] = [];
    for (const i of [...new Set(cand)].sort((a, b) => a - b)) {
      if (!out.length || x(i) - x(out[out.length - 1]) >= 90) out.push(i);
      else if (i === lastI) out[out.length - 1] = lastI;
    }
    if (out.length > 1 && x(out[out.length - 1]) - x(out[out.length - 2]) < 90) out.splice(out.length - 2, 1);
    return out;
  })();
  const hp = hover !== null ? shown[hover] : null;
  const hpPct = hp ? ((hp.equity - ref) / (ref || 1)) * 100 : 0;

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * w;
    const fraction = Math.max(0, Math.min(1, (px - pad.l) / (w - pad.l - pad.r)));
    if (intraday) {
      const target = startAt + fraction * duration;
      let a = 0;
      let b = shown.length - 1;
      while (a < b) {
        const mid = Math.floor((a + b) / 2);
        if (new Date(shown[mid].day).getTime() < target) a = mid + 1;
        else b = mid;
      }
      const before = Math.max(0, a - 1);
      setHover(Math.abs(new Date(shown[before].day).getTime() - target) < Math.abs(new Date(shown[a].day).getTime() - target) ? before : a);
    } else {
      setHover(Math.max(0, Math.min(shown.length - 1, Math.round(fraction * (shown.length - 1)))));
    }
  };

  return (
    <div className={fill ? "flex h-full min-h-0 flex-col" : ""}>
      <div ref={box} className={`relative w-full ${fill ? "min-h-0 flex-1" : ""}`}>
        <svg
          width={w}
          height={h}
          viewBox={`0 0 ${w} ${h}`}
          className={fill ? "block h-full w-full touch-pan-y select-none" : "block max-w-full touch-pan-y select-none"}
          role="img"
          aria-label={asPct ? "Evolución de la rentabilidad" : "Evolución del patrimonio"}
          onPointerMove={bare ? undefined : onMove}
          onPointerDown={bare ? undefined : onMove}
          onPointerLeave={() => setHover(null)}
        >
          <defs>
            <linearGradient id={grad} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={col} stopOpacity="0.22" />
              <stop offset="100%" stopColor={col} stopOpacity="0" />
            </linearGradient>
          </defs>
          {!bare && yt.filter((v) => v >= lo && v <= hi && (baseLine === null || Math.abs(y(v) - y(baseLine)) > 12)).map((v) => (
            <g key={v}>
              <line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} stroke="#f1f5f9" />
              <text x={pad.l + 2} y={y(v) - 4} fontSize="10" fill="#94a3b8">
                {fmtAxis(v, span)}
              </text>
            </g>
          ))}
          {!bare && baseLine !== null && baseLine >= lo && baseLine <= hi && (
            <g>
              <line x1={pad.l} x2={w - pad.r} y1={y(baseLine)} y2={y(baseLine)} stroke="#94a3b8" strokeDasharray="4 4" />
              <text x={w - pad.r - 2} y={y(baseLine) - 4} fontSize="10" fill="#64748b" textAnchor="end">
                {asPct ? "0 %" : "capital inicial"}
              </text>
            </g>
          )}
          <path d={`${line}L${x(shown.length - 1)},${h - pad.b}L${x(0)},${h - pad.b}Z`} fill={`url(#${grad})`} />
          <path d={line} fill="none" stroke={col} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {!bare && xIdx.map((i, k) => (
            <text key={i} x={x(i)} y={h - 6} fontSize="11" fill="#94a3b8" textAnchor={k === 0 ? "start" : k === xIdx.length - 1 ? "end" : "middle"}>
              {dayLabel(shown[i].day, false, intraday)}
            </text>
          ))}
          {hover !== null && hp ? (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={h - pad.b} stroke="#cbd5e1" />
              <circle cx={x(hover)} cy={y(series[hover])} r={5} fill="white" stroke={col} strokeWidth={2.5} />
            </g>
          ) : (
            <circle cx={x(shown.length - 1)} cy={y(series[series.length - 1])} r={bare ? 3 : 4} fill={col} />
          )}
        </svg>
        {hover !== null && hp && (
          <div
            className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 whitespace-nowrap rounded-lg bg-slate-900/90 px-2.5 py-1.5 text-xs text-white shadow-lg backdrop-blur"
            style={{ left: `${Math.min(Math.max((x(hover) / w) * 100, 16), 84)}%` }}
          >
            {asPct ? (
              <>
                <b className={`tabular-nums ${hpPct >= 0 ? "text-emerald-300" : "text-red-300"}`}>{pct(hpPct, 2)}</b>
                <span className="tabular-nums text-slate-300"> · {eur0(hp.equity)}</span>
              </>
            ) : (
              <>
                <b className="tabular-nums">{balanceOnly ? eur(hp.equity, 2) : eur0(hp.equity)}</b>
                {!balanceOnly && <span className={hpPct >= 0 ? "text-emerald-300" : "text-red-300"}> {pct(hpPct)}</span>}
              </>
            )}
            <span className="text-slate-300"> · {dayLabel(hp.day, !intraday, intraday)}</span>
          </div>
        )}
      </div>
      {picker}
    </div>
  );
}

/** Versión compacta (sin selector de periodo), para las filas y fichas de los agentes. */
export function EquityCurve({ points, initial, height = 180, empty }: { points: Point[]; initial: number; height?: number; empty?: string }) {
  return <EquityChart points={points} initial={initial} height={height} unit="pct" bare={height < 120} empty={empty} />;
}
