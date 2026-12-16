"use client";
// Mercado · detectores del equipo con tres franjas (16/12/2026): VOLATILIDAD (tranquilo/normal/agitado, por mercado)
// y RANGO DEL DÍA (estrecho/normal/ancho, por moneda de CENTINELA). Lo que previó cada día frente a lo que pasó: dos
// líneas (prevista y real), el fondo con el color de la previsión, los límites de la franja normal y, abajo, si acertó.
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { api } from "./format";
import { useTradingRefresh } from "./navigation";
import { VOL_MARKETS } from "@/lib/trading/detectores/volatilidad-core";
import { RANGE_EXTRA } from "@/lib/trading/detectores/rango-core";

type Row = { day: string; state: string; pred: number; lo: number; hi: number; real: number | null; got: string | null; hit: boolean | null; big: boolean | null };
type StateMeta = { label: string; band: string; dot: string; chip: string };
const LOW = { band: "rgba(59,130,246,0.09)", dot: "#3b82f6", chip: "bg-blue-50 text-blue-700" };
const MID = { band: "rgba(100,116,139,0.07)", dot: "#94a3b8", chip: "bg-slate-100 text-slate-700" };
const HIGH = { band: "rgba(245,158,11,0.13)", dot: "#f59e0b", chip: "bg-amber-50 text-amber-800" };

type Config = {
  title: string;
  /** Texto bajo el título (recibe la etiqueta del plazo). */
  intro: (m: { horizon: number }) => string;
  markets: { key: string; label: string; group?: string; horizon: number; year?: number }[];
  url: (key: string) => string;
  states: Record<string, StateMeta>;
  /** De la medida guardada a % (anual en volatilidad, del día en rango). */
  pct: (m: { year?: number }) => number;
  aheadLabel: (m: { horizon: number }) => string;
  predLabel: string;
  realLabel: (m: { horizon: number }) => string;
  normalHint: string;
  foot: (key: string) => string;
};

const VOL: Config = {
  title: "Volatilidad · prevista frente a real",
  intro: (m) => `Cada día el detector dice si los próximos ${m.horizon} días serán tranquilos, normales o agitados, comparando con el último año. Acierta si la volatilidad real cae en la misma franja.`,
  markets: VOL_MARKETS,
  url: (k) => `detectores/volatilidad?mercado=${k}`,
  states: { tranquilo: { label: "Tranquilo", ...LOW }, normal: { label: "Normal", ...MID }, agitado: { label: "Agitado", ...HIGH } },
  pct: (m) => Math.sqrt(m.year ?? 252) * 100,
  aheadLabel: (m) => `Próximos ${m.horizon} días`,
  predLabel: "volatilidad prevista",
  realLabel: (m) => `Real (de los ${m.horizon} días siguientes)`,
  normalHint: "volatilidad al año; por debajo, tranquilo; por encima, agitado",
  foot: (k) =>
    `Detector V v1: mezcla la volatilidad de los últimos 5, 20 y 60 días${k === "nasdaq" ? " y el VIX" : ""}. Abajo: verde, acertó; rojo claro, falló por una franja; rojo oscuro, falló de lleno; gris, aún pendiente. En el estudio desde 1995 acierta un 51-57 % según el mercado, y al menos un 46 % en cada década (al azar, un 33 %).`,
};

const RANGE: Config = {
  title: "Rango del día · previsto frente a real",
  intro: () => "Cada día, al empezar, el detector dice cuánto se moverá el precio ese día, del máximo al mínimo: estrecho, normal o ancho frente a su último año. Acierta si el rango real cae en la misma franja. En cripto el día va de 00:00 a 00:00 UTC; en oro, plata, petróleo y Nasdaq 100, es la sesión del mercado.",
  markets: [
    ...["BTC", "ETH", "SOL", "XRP", "BNB", "ADA", "DOGE", "AVAX", "LINK", "DOT", "LTC", "TRX"].map((c) => ({ key: c, label: c, horizon: 1, group: "Cripto" })),
    ...RANGE_EXTRA.map((x) => ({ key: x.key, label: x.label, horizon: 1, group: x.group })),
  ],
  url: (k) => `detectores/rango?moneda=${k}`,
  states: { estrecho: { label: "Estrecho", ...LOW }, normal: { label: "Normal", ...MID }, ancho: { label: "Ancho", ...HIGH } },
  pct: () => 100,
  aheadLabel: () => "Hoy",
  predLabel: "rango previsto",
  realLabel: () => "Real (del día)",
  normalHint: "rango del día; por debajo, estrecho; por encima, ancho",
  foot: () =>
    "Detector R v1: mezcla el rango de ayer y la media de los últimos 7 y 30 días. Abajo: verde, acertó; rojo claro, falló por una franja; rojo oscuro, falló de lleno; gris, aún pendiente. En el estudio acierta un 48,5 % en las 12 monedas (2021-2026) y un 44-51 % en oro, plata, petróleo y Nasdaq 100 (desde 2001); al azar, 33 %.",
};

export function VolatilityHistory() {
  return <DetectorHistory cfg={VOL} />;
}
export function RangeHistory() {
  return <DetectorHistory cfg={RANGE} />;
}
const PRED = "#f97316";
const REAL = "#2563eb";
const dayLabel = (d: string, long = false) =>
  new Intl.DateTimeFormat("es-ES", long ? { weekday: "short", day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" } : { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

function DetectorHistory({ cfg }: { cfg: Config }) {
  const META = cfg.states;
  const [market, setMarket] = useState<string>(cfg.markets[0].key);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const meta = cfg.markets.find((m) => m.key === market)!;
  const ann = cfg.pct(meta);

  const load = useCallback(() => {
    api<Row[]>(cfg.url(market)).then(setRows, () => setRows([]));
  }, [market, cfg]);
  useEffect(() => {
    setRows(null);
    load();
  }, [load]);
  useTradingRefresh(load);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [rows]);

  const sum = useMemo(() => {
    const done = (rows ?? []).filter((r) => r.hit !== null);
    return { n: done.length, hits: done.filter((r) => r.hit).length, big: done.filter((r) => r.big).length };
  }, [rows]);

  // Mercados por grupos, en una fila que se desliza (son muchos).
  const tabs = (
    <div role="group" aria-label="Mercado" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 text-xs font-semibold [scrollbar-width:none]">
      {cfg.markets.map((m, i) => (
        <span key={m.key} className="flex shrink-0 items-center gap-1">
          {i > 0 && cfg.markets[i - 1].group !== m.group && <span className="mx-1 h-4 w-px bg-slate-200" aria-hidden />}
          <button type="button" aria-pressed={market === m.key} onClick={() => setMarket(m.key)} className={`whitespace-nowrap rounded-full px-3 py-1.5 ${market === m.key ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:text-slate-900"}`}>
            {m.label}
          </button>
        </span>
      ))}
    </div>
  );
  const head = (
    <div className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold text-slate-950 sm:text-xl">{cfg.title}</h2>
        <p className="mt-0.5 max-w-2xl text-sm text-slate-500">{cfg.intro(meta)}</p>
      </div>
      {tabs}
    </div>
  );

  if (rows === null)
    return (
      <section className="rounded-2xl bg-white">
        {head}
        <div className="mt-4 h-72 animate-pulse rounded-xl bg-slate-50" />
      </section>
    );
  if (rows.length < 2)
    return (
      <section className="rounded-2xl bg-white">
        {head}
        <p className="mt-4 text-sm text-slate-500">Aún no hay decisiones guardadas para este mercado.</p>
      </section>
    );

  const n = rows.length;
  const today = rows[n - 1];
  const w = width;
  const step = w / n;
  const top = { y: 4, h: 200 };
  const vals = rows.flatMap((r) => [r.pred, r.lo, r.hi, r.real ?? r.pred]).map((v) => v * ann);
  const vmax = Math.max(...vals) * 1.05;
  const vmin = Math.max(0, Math.min(...vals) * 0.9);
  const y = (v: number) => top.y + ((vmax - v * ann) / (vmax - vmin || 1)) * top.h;
  const xc = (i: number) => i * step + step / 2;
  const path = (f: (r: Row) => number | null) => {
    let d = "";
    let pen = false;
    rows.forEach((r, i) => {
      const v = f(r);
      if (v === null) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${xc(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const runs: { a: number; b: number; s: string }[] = [];
  rows.forEach((r, i) => {
    const last = runs[runs.length - 1];
    if (last && last.s === r.state) last.b = i;
    else runs.push({ a: i, b: i, s: r.state });
  });
  const strip = { y: top.y + top.h + 22, h: 12 };
  const axisY = strip.y + strip.h + 16;
  const h = axisY + 4;
  const labelIdx = [0, Math.round((n - 1) / 3), Math.round((2 * (n - 1)) / 3), n - 1].filter((v, i, a) => a.indexOf(v) === i);
  const hr = hover !== null ? rows[hover] : null;
  const fmt = (v: number) => `${(v * ann).toFixed(ann === 100 ? 1 : 0).replace(".", ",")} %`;
  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setHover(Math.max(0, Math.min(n - 1, Math.floor((((e.clientX - rect.left) / rect.width) * w) / step))));
  };

  return (
    <section className="rounded-2xl bg-white">
      {head}
      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl bg-slate-50 px-3 py-2.5">
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{cfg.aheadLabel(meta)}</dt>
          <dd className="mt-1"><span className={`rounded-full px-2 py-0.5 text-sm font-semibold ${META[today.state].chip}`}>{META[today.state].label}</span></dd>
          <dd className="mt-1 text-[11px] text-slate-500">{cfg.predLabel} {fmt(today.pred)}</dd>
        </div>
        <div className="rounded-xl bg-slate-50 px-3 py-2.5">
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Acierta</dt>
          <dd className="mt-0.5 text-xl font-bold tabular-nums text-slate-900">{sum.n ? `${Math.round((sum.hits / sum.n) * 100)} %` : "—"}</dd>
          <dd className="text-[11px] text-slate-500">{sum.hits} de {sum.n} días · al azar, 33 %</dd>
        </div>
        <div className="rounded-xl bg-slate-50 px-3 py-2.5">
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Errores gordos</dt>
          <dd className="mt-0.5 text-xl font-bold tabular-nums text-slate-900">{sum.n ? `${Math.round((sum.big / sum.n) * 100)} %` : "—"}</dd>
          <dd className="text-[11px] text-slate-500">dijo tranquilo y fue agitado, o al revés</dd>
        </div>
        <div className="rounded-xl bg-slate-50 px-3 py-2.5">
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Franja normal hoy</dt>
          <dd className="mt-0.5 text-xl font-bold tabular-nums text-slate-900">{fmt(today.lo)}–{fmt(today.hi)}</dd>
          <dd className="text-[11px] text-slate-500">{cfg.normalHint}</dd>
        </div>
      </dl>

      <div className="mt-4 flex min-h-[40px] flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
        {hr ? (
          <>
            <b className="text-slate-900">{dayLabel(hr.day, true)}</b>
            <span>
              previó <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${META[hr.state].chip}`}>{META[hr.state].label}</span> <b className="tabular-nums" style={{ color: PRED }}>{fmt(hr.pred)}</b>
            </span>
            {hr.got ? (
              <span>
                fue <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${META[hr.got].chip}`}>{META[hr.got].label}</span> <b className="tabular-nums" style={{ color: REAL }}>{fmt(hr.real ?? 0)}</b>
                <b className={hr.hit ? " text-emerald-600" : " text-red-600"}> · {hr.hit ? "acertó" : hr.big ? "falló de lleno" : "falló por una franja"}</b>
              </span>
            ) : (
              <span className="text-slate-400">real: pendiente (faltan días)</span>
            )}
          </>
        ) : (
          <>
            <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed" style={{ borderColor: PRED }} /> Prevista</span>
            <span className="flex items-center gap-1.5"><span className="h-0.5 w-4" style={{ background: REAL }} /> {cfg.realLabel(meta)}</span>
            <span className="flex items-center gap-1.5"><span className="w-4 border-t border-dotted border-slate-500" /> Límites de la franja normal</span>
            {Object.keys(META).map((s) => (
              <span key={s} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: META[s].dot, opacity: 0.5 }} /> {META[s].label}</span>
            ))}
          </>
        )}
      </div>

      <div ref={box} className="relative mt-1 w-full">
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="block max-w-full touch-pan-y select-none" role="img" aria-label="Volatilidad prevista frente a real" onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}>
          {runs.map((t) => (
            <rect key={t.a} x={t.a * step} y={top.y} width={(t.b - t.a + 1) * step} height={top.h} fill={META[t.s].band} />
          ))}
          <path d={path((r) => r.lo)} fill="none" stroke="#64748b" strokeWidth={1} strokeDasharray="1 3" />
          <path d={path((r) => r.hi)} fill="none" stroke="#64748b" strokeWidth={1} strokeDasharray="1 3" />
          <path d={path((r) => r.pred)} fill="none" stroke={PRED} strokeWidth={1.75} strokeDasharray="4 3" />
          <path d={path((r) => r.real)} fill="none" stroke={REAL} strokeWidth={2} strokeLinejoin="round" />
          <text x={0} y={strip.y - 6} fontSize="11" fill="#64748b">¿Acertó?</text>
          {rows.map((r, i) => (
            <rect key={`s${r.day}`} x={i * step} y={strip.y} width={Math.max(1, step - (step > 4 ? 1 : 0))} height={strip.h} fill={r.hit === null ? "#e2e8f0" : r.hit ? "#10b981" : r.big ? "#b91c1c" : "#f87171"} />
          ))}
          {labelIdx.map((i, k) => (
            <text key={i} x={k === 0 ? 0 : k === labelIdx.length - 1 ? w : xc(i)} y={axisY} fontSize="11" fill="#94a3b8" textAnchor={k === 0 ? "start" : k === labelIdx.length - 1 ? "end" : "middle"}>
              {dayLabel(rows[i].day)}
            </text>
          ))}
          {hover !== null && <line x1={xc(hover)} x2={xc(hover)} y1={top.y} y2={strip.y + strip.h} stroke="#475569" strokeDasharray="3 3" />}
        </svg>
      </div>
      <p className="mt-3 max-w-2xl text-[11px] leading-snug text-slate-400">{cfg.foot(market)}</p>
    </section>
  );
}
