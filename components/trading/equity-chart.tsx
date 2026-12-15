"use client";
// La gráfica de toda la app: área con degradado, línea de referencia, ejes dentro de la gráfica, globo flotante
// con el detalle y los mismos periodos (1D · 1S · 1M · 3M · 1A · Todo) en todas las pantallas.
import { Segmented } from "./ui";
import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from "react";
import { eur, pct } from "./format";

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

/**
 * Puntos de la gráfica del saldo real (Inicio y Mi cartera usan exactamente esto): hasta una semana, las lecturas de
 * cada 5 minutos; para periodos más largos, el cierre de cada día con el saldo de ahora como último punto.
 */
export function realBalancePoints(intradayHistory: Point[], dailyHistory: Point[], totalNow: number, key: PeriodKey) {
  const short = key === "1d" || key === "1s";
  const recent = short ? cutPeriod(intradayHistory.filter((p) => p.equity > 0), key) : [];
  if (recent.length >= 2) return { points: recent, intraday: true };
  return { points: cutPeriod(withLivePoint(dailyHistory, totalNow), key), intraday: false };
}

/** Puntos de la gráfica de la cartera virtual (Inicio y Cartera virtual): cierre de cada día más el valor de ahora. */
export function virtualBalancePoints(daily: Point[], totalNow: number, key: PeriodKey) {
  return cutPeriod(withLivePoint(daily, totalNow), key);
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

/** Curva suave que no se pasa de los puntos (monótona, Fritsch–Carlson): pendientes en cada punto. */
function tangents(X: number[], Y: number[]) {
  const n = X.length;
  const d = X.slice(0, -1).map((x, i) => (X[i + 1] - x > 0 ? (Y[i + 1] - Y[i]) / (X[i + 1] - x) : 0));
  const m = X.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2));
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const r = a * a + b * b;
    if (r > 9) {
      const t = 3 / Math.sqrt(r);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return m;
}

/**
 * La gráfica de la app. Un solo diseño: a todo el ancho, línea suave, valores del eje dentro de la gráfica, el detalle
 * en un globo flotante que sigue al ratón o al dedo sin mover nada y, si se pide, el selector de periodo debajo.
 * - unit "eur": euros. unit "pct": rentabilidad sobre el capital inicial (Todo) o sobre el inicio del periodo.
 * - balanceOnly: saldo real en euros (las aportaciones y retiradas también lo mueven: no se presenta como rentabilidad).
 * - pnlBase: la serie es la ganancia acumulada (empieza en 0); su rentabilidad se mide sobre esa base.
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
  pnlBase,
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
  pnlBase?: number;
  empty?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [measuredHeight, setMeasuredHeight] = useState(height);
  const [period, setPeriod] = useState<PeriodKey>(defaultPeriod);
  /** Posición del ratón o el dedo en píxeles (continua: el detalle se mueve fluido, no a saltos). */
  const [hoverX, setHoverX] = useState<number | null>(null);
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
  const isPnl = pnlBase !== undefined;
  const all = !periods || period === "todo";
  // Referencia: el capital inicial si se ve todo; si no, el valor al empezar el periodo. La ganancia acumulada, 0.
  const ref = isPnl ? 0 : balanceOnly || !all ? (shown[0]?.equity ?? 0) : initial;
  const asPct = unit === "pct" && !balanceOnly && !isPnl;
  const w = width;
  const h = fill ? measuredHeight : height;
  const pad = bare ? { l: 4, r: 6, t: 6, b: 4 } : { l: 2, r: 2, t: 10, b: 24 };

  const geo = useMemo(() => {
    if (shown.length < 2) return null;
    const val = (e: number) => (asPct ? ((e - ref) / (ref || 1)) * 100 : e);
    const series = shown.map((p) => val(p.equity));
    const baseLine = asPct ? 0 : isPnl ? 0 : balanceOnly ? null : all ? initial : null;
    const vals = series.concat(baseLine !== null ? [baseLine] : []);
    const min = Math.min(...series);
    const max = Math.max(...series);
    const span = max - min || Math.abs(max) * 0.01 || 1;
    const lo = bare ? min - span * 0.15 : Math.min(...vals) - span * 0.08;
    const hi = bare ? max + span * 0.15 : Math.max(...vals) + span * 0.14;
    const t = shown.map((p) => new Date(p.day).getTime());
    const startAt = t[0];
    const duration = Math.max(1, t[t.length - 1] - startAt);
    const X = shown.map((_, i) => pad.l + (intraday ? (t[i] - startAt) / duration : i / (shown.length - 1)) * (w - pad.l - pad.r));
    const y = (v: number) => pad.t + ((hi - v) / (hi - lo)) * (h - pad.t - pad.b);
    const Y = series.map(y);
    const M = tangents(X, Y);
    let line = `M${X[0].toFixed(1)},${Y[0].toFixed(1)}`;
    for (let i = 0; i < X.length - 1; i++) {
      const dx = (X[i + 1] - X[i]) / 3;
      line += `C${(X[i] + dx).toFixed(1)},${(Y[i] + M[i] * dx).toFixed(1)} ${(X[i + 1] - dx).toFixed(1)},${(Y[i + 1] - M[i + 1] * dx).toFixed(1)} ${X[i + 1].toFixed(1)},${Y[i + 1].toFixed(1)}`;
    }
    // Etiquetas del eje X: repartidas por tiempo y nunca más juntas de ~90 px.
    const lastI = shown.length - 1;
    const n = w < 420 ? 3 : 4;
    const nearest = (target: number) => t.reduce((best, ti, i) => (Math.abs(ti - target) < Math.abs(t[best] - target) ? i : best), 0);
    const cand = shown.length <= n ? shown.map((_, i) => i) : Array.from({ length: n }, (_, k) => (intraday ? nearest(startAt + (duration * k) / (n - 1)) : Math.round((lastI * k) / (n - 1))));
    const xIdx: number[] = [];
    for (const i of [...new Set(cand)].sort((a, b) => a - b)) {
      if (!xIdx.length || X[i] - X[xIdx[xIdx.length - 1]] >= 90) xIdx.push(i);
      else if (i === lastI) xIdx[xIdx.length - 1] = lastI;
    }
    if (xIdx.length > 1 && X[xIdx[xIdx.length - 1]] - X[xIdx[xIdx.length - 2]] < 90) xIdx.splice(xIdx.length - 2, 1);
    return { series, baseLine, lo, hi, span, X, Y, M, t, y, line, xIdx, yt: ticks(Math.min(...vals), Math.max(...vals)) };
  }, [shown, asPct, ref, isPnl, balanceOnly, all, initial, bare, intraday, w, h, pad.l, pad.r, pad.t, pad.b]);

  const picker = periods && !bare ? <PeriodPicker value={period} onChange={setPeriod} className="mt-3 shrink-0" /> : null;
  if (!geo)
    return (
      <div className={fill ? "flex h-full flex-col" : ""}>
        <p className={`px-2 py-8 text-center text-sm text-slate-500 ${fill ? "flex-1" : ""}`}>{empty}</p>
        {picker}
      </div>
    );

  const { series, baseLine, lo, hi, span, X, Y, M, t, y, line, xIdx, yt } = geo;
  const last = shown[shown.length - 1].equity;
  const up = isPnl ? last >= 0 : last >= ref;
  const col = balanceOnly || isPnl ? "#2563eb" : up ? "#16a34a" : "#dc2626";
  const grad = `eq-${uid}`;
  const fmtAxis = (v: number) => (asPct ? pct(v, span < 4 ? 1 : 0) : eur(v, 2));

  // Punto bajo el ratón: sobre la misma curva suave, entre dos lecturas si hace falta.
  const hov = (() => {
    if (hoverX === null) return null;
    const px = Math.max(X[0], Math.min(X[X.length - 1], hoverX));
    let i = 0;
    while (i < X.length - 2 && X[i + 1] < px) i++;
    const dx = X[i + 1] - X[i];
    const u = dx > 0 ? (px - X[i]) / dx : 0;
    const u2 = u * u;
    const u3 = u2 * u;
    const py = (2 * u3 - 3 * u2 + 1) * Y[i] + (u3 - 2 * u2 + u) * dx * M[i] + (-2 * u3 + 3 * u2) * Y[i + 1] + (u3 - u2) * dx * M[i + 1];
    const v = hi - ((py - pad.t) / (h - pad.t - pad.b)) * (hi - lo);
    const equity = asPct ? ref * (1 + v / 100) : v;
    const at = intraday ? t[i] + u * (t[i + 1] - t[i]) : t[u < 0.5 ? i : i + 1];
    return { px, py, equity, at };
  })();

  const rows = (() => {
    if (!hov) return [];
    const signed = (v: number) => `${v > 0 ? "+" : ""}${eur(v, 2)}`;
    const toneOf = (v: number) => (v >= 0 ? "text-emerald-600" : "text-red-600");
    if (isPnl) {
      const r = pnlBase ? (hov.equity / pnlBase) * 100 : null;
      return [
        { label: "Ganancia", value: signed(hov.equity), cls: toneOf(hov.equity) },
        ...(r !== null ? [{ label: "Rentabilidad", value: pct(r, 2), cls: toneOf(r) }] : []),
      ];
    }
    const diff = hov.equity - ref;
    if (balanceOnly)
      return [
        { label: "Saldo", value: eur(hov.equity, 2), cls: "text-slate-900" },
        { label: "Variación", value: signed(diff), cls: toneOf(diff) },
      ];
    const r = (diff / (ref || 1)) * 100;
    return [
      { label: "Valor", value: eur(hov.equity, 2), cls: "text-slate-900" },
      { label: "Ganancia", value: signed(diff), cls: toneOf(diff) },
      { label: "Rentabilidad", value: pct(r, 2), cls: toneOf(r) },
    ];
  })();

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setHoverX(((e.clientX - rect.left) / rect.width) * w);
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
          onPointerLeave={() => setHoverX(null)}
        >
          <defs>
            <linearGradient id={grad} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={col} stopOpacity="0.2" />
              <stop offset="100%" stopColor={col} stopOpacity="0" />
            </linearGradient>
          </defs>
          {!bare && yt.filter((v) => v >= lo && v <= hi && (baseLine === null || Math.abs(y(v) - y(baseLine)) > 12)).map((v) => (
            <g key={v}>
              <line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} stroke="#f1f5f9" />
              <text x={pad.l + 2} y={y(v) - 4} fontSize="10" fill="#94a3b8">
                {fmtAxis(v)}
              </text>
            </g>
          ))}
          {!bare && baseLine !== null && baseLine >= lo && baseLine <= hi && (
            <g>
              <line x1={pad.l} x2={w - pad.r} y1={y(baseLine)} y2={y(baseLine)} stroke="#94a3b8" strokeDasharray="4 4" />
              <text x={w - pad.r - 2} y={y(baseLine) - 4} fontSize="10" fill="#64748b" textAnchor="end">
                {asPct ? "0 %" : isPnl ? "0 €" : "capital inicial"}
              </text>
            </g>
          )}
          <path d={`${line}L${X[X.length - 1]},${h - pad.b}L${X[0]},${h - pad.b}Z`} fill={`url(#${grad})`} />
          <path d={line} fill="none" stroke={col} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {!bare && xIdx.map((i, k) => (
            <text key={i} x={X[i]} y={h - 6} fontSize="11" fill="#94a3b8" textAnchor={k === 0 ? "start" : k === xIdx.length - 1 ? "end" : "middle"}>
              {dayLabel(shown[i].day, false, intraday)}
            </text>
          ))}
          {hov ? (
            <g>
              <line x1={hov.px} x2={hov.px} y1={pad.t} y2={h - pad.b} stroke="#cbd5e1" strokeDasharray="3 3" />
              <circle cx={hov.px} cy={hov.py} r={9} fill={col} opacity={0.15} />
              <circle cx={hov.px} cy={hov.py} r={4.5} fill="white" stroke={col} strokeWidth={2.5} />
            </g>
          ) : (
            <circle cx={X[X.length - 1]} cy={Y[Y.length - 1]} r={bare ? 3 : 4} fill={col} />
          )}
        </svg>
        {hov && (
          // Globo: sigue al ratón por fuera de la línea (arriba o abajo según donde quede sitio) y nunca se sale.
          <div
            className="pointer-events-none absolute left-0 top-0 z-10 min-w-[10.5rem] rounded-xl border border-slate-200/70 bg-white/90 px-3 py-2 text-xs shadow-[0_8px_24px_-8px_rgba(15,23,42,0.25)] backdrop-blur-md transition-transform duration-75 ease-out"
            style={{
              transform: `translate(${Math.min(Math.max(hov.px - 84, 0), Math.max(0, w - 168))}px, ${hov.py > h / 2 ? Math.max(0, hov.py - 22 - rows.length * 18 - 26) : Math.min(hov.py + 16, h - rows.length * 18 - 30)}px)`,
            }}
          >
            <div className="mb-1 text-[11px] font-medium text-slate-500">{dayLabel(new Date(hov.at).toISOString(), !intraday, intraday)}</div>
            {rows.map((r) => (
              <div key={r.label} className="flex items-baseline justify-between gap-4 leading-[18px]">
                <span className="text-slate-500">{r.label}</span>
                <b className={`font-semibold tabular-nums ${r.cls}`}>{r.value}</b>
              </div>
            ))}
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
