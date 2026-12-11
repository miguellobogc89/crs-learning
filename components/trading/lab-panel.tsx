"use client";
// Laboratorio (11/12/2026): borradores de pantallas que estamos probando, con un selector para cambiar entre ellos.
// Nada de lo que se toca aquí se guarda: son maquetas con tus datos de verdad para decidir cómo deben quedar.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlaskConical, Info } from "lucide-react";
import { kamikazeByKey } from "@/lib/trading/kamikaze/roster";
import { api, errorText, eur } from "./format";
import { AGENT_DOT, Button, EmptyState, ErrorNote, Pill, Section, Segmented, Stat } from "./ui";

const DRAFTS = [{ value: "reparto", label: "Repartir el dinero" }] as const;
type DraftKey = (typeof DRAFTS)[number]["value"];

export function LabPanel() {
  const [draft, setDraft] = useState<DraftKey>("reparto");
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-50 text-violet-600">
          <FlaskConical className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-semibold text-slate-900">Laboratorio</h1>
          <p className="text-sm text-slate-500">Borradores de pantallas con tus datos reales. Nada de lo que toques aquí se guarda.</p>
        </div>
        <Segmented label="Borrador" options={DRAFTS} value={draft} onChange={setDraft} />
      </div>
      {draft === "reparto" && <SplitDraft />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Borrador 1: repartir el dinero de Kraken entre los agentes de cortos (como mucho tres).

type Leg = { status: string; mode: string; short: boolean; amount: number | null; symbol: string; unrealized: number | null };
type MirrorRow = { agent: string; name: string; budget: number; mode: string; active: boolean; paused: boolean; result: number; unrealized: number; legs: Leg[] };
type MirrorData = {
  funds: { kraken: { total: number | null; assigned: number; error: string | null } };
  kraken: { ready: boolean; problem: string | null };
  shortKeys: string[];
  mirrors: MirrorRow[];
};

type Slot = { key: string; name: string; color: string; copied: boolean; paused: boolean; budget: number; committed: number; open: string[] };

const COLORS = ["#4f46e5", "#059669", "#d97706"];

function SplitDraft() {
  const [data, setData] = useState<MirrorData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<MirrorData>("/api/trading/mirror").then(setData, (e) => setError(errorText(e)));
  }, []);

  const slots = useMemo<Slot[]>(() => {
    if (!data) return [];
    const real = data.mirrors.filter((m) => m.active && m.mode === "real" && data.shortKeys.includes(m.agent));
    const rows: Slot[] = real.map((m) => {
      const open = m.legs.filter((l) => l.status === "abierta" && l.mode === "real");
      return {
        key: m.agent,
        name: m.name,
        color: kamikazeByKey(m.agent)?.color ?? "slate",
        copied: true,
        paused: m.paused,
        budget: m.budget + m.result,
        committed: open.reduce((s, l) => s + (l.amount ?? 0), 0),
        open: open.map((l) => l.symbol.replace(/-EUR$/, "")),
      };
    });
    // Hasta tres: se completan con los agentes de cortos que aún no copias (el nuevo primero).
    const extra = ["enjambre-x3-ancho", ...data.shortKeys].filter((k, i, all) => all.indexOf(k) === i && !rows.some((r) => r.key === k));
    for (const k of extra) {
      if (rows.length >= 3) break;
      const def = kamikazeByKey(k);
      if (!def) continue;
      rows.push({ key: k, name: def.name, color: def.color, copied: false, paused: false, budget: 0, committed: 0, open: [] });
    }
    return rows.slice(0, 3);
  }, [data]);

  const total = data?.funds.kraken.total ?? null;
  const committed = slots.reduce((s, x) => s + x.committed, 0);
  const assigned = slots.reduce((s, x) => s + (x.copied ? x.budget : 0), 0);

  // Reparto propuesto en %: arranca con el reparto de ahora (los pausados a 0 %) hasta que lo muevas.
  const start = useMemo(() => {
    if (!slots.length) return null;
    const now = slots.map((s) => (s.copied && !s.paused ? Math.max(0, s.budget) : 0));
    const sum = now.reduce((a, v) => a + v, 0);
    return sum > 0 ? now.map((v) => (v / sum) * 100) : slots.map((_, i) => (i === 0 ? 100 : 0));
  }, [slots]);
  const [moved, setW] = useState<number[] | null>(null);
  const w = moved ?? start;

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data || !w) return <Section title="Repartir el dinero"><EmptyState>Cargando…</EmptyState></Section>;
  if (!data.kraken.ready) return <ErrorNote>{data.kraken.problem ?? "Kraken no está conectado"}</ErrorNote>;

  const free = total === null ? null : total - assigned;
  const money = (i: number) => (total === null ? null : (total * w[i]) / 100);

  return (
    <div className="space-y-4">
      <Section title="Tu dinero en Kraken" right={<Pill color="violet">Borrador</Pill>}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Tienes en Kraken" value={eur(total)} sub="todo tu dinero para los agentes de cortos" />
          <Stat label="En operaciones abiertas" value={eur(committed)} sub="garantía de los cortos que siguen vivos" valueClass="text-amber-700" />
          <Stat label="Asignado a agentes" value={eur(assigned)} sub="también los que están en pausa" />
          <Stat label="Libre para repartir" value={eur(free)} valueClass={free !== null && free > 0 ? "text-emerald-700" : "text-slate-900"} sub="lo que puedes dar ahora mismo" />
        </div>
        <ul className="mt-4 space-y-2">
          {slots.filter((s) => s.copied).map((s) => (
            <li key={s.key} className="flex items-start gap-2 rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-700">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
              <span>
                <b>{s.name}</b>{" "}
                {s.paused
                  ? `está en pausa: no abre nada nuevo. ${s.open.length ? `Sus ${s.open.length} cortos (${s.open.join(", ")}) siguen abiertos con su stop y ocupan ${eur(s.committed)}.` : "No tiene nada abierto."} Puedes bajarle el importe y dárselo a otro sin cerrar nada.`
                  : `opera con ${eur(s.budget)}. ${s.open.length ? `Ahora tiene ${s.open.length} cortos abiertos (${s.open.join(", ")}) que ocupan ${eur(s.committed)}.` : "Ahora no tiene nada abierto."}`}
              </span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Cómo lo repartes">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="flex items-center justify-center">
            {slots.length === 3 ? (
              <Triangle slots={slots} w={w} onChange={setW} />
            ) : slots.length === 2 ? (
              <TwoBar slots={slots} w={w} onChange={setW} />
            ) : (
              <p className="text-sm text-slate-500">Con un solo agente, todo va a él.</p>
            )}
          </div>
          <div className="space-y-3">
            {slots.map((s, i) => (
              <div key={s.key} className="rounded-xl border border-slate-100 px-3 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: COLORS[i] }} aria-hidden />
                  <span className={`h-2 w-2 shrink-0 rounded-full ${AGENT_DOT[s.color] ?? AGENT_DOT.slate}`} aria-hidden />
                  <span className="min-w-0 flex-1 truncate font-medium text-slate-900">{s.name}</span>
                  {s.paused && <Pill color="amber">En pausa</Pill>}
                  {!s.copied && <Pill color="slate">Sin copiar</Pill>}
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <label className="sr-only" htmlFor={`pct-${s.key}`}>Porcentaje para {s.name}</label>
                  <input
                    id={`pct-${s.key}`}
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={Math.round(w[i])}
                    onChange={(e) => setW(setOne(w, i, Number(e.target.value)))}
                    className="w-20 rounded-lg border border-slate-200 px-2 py-1.5 text-right text-sm tabular-nums"
                  />
                  <span className="text-sm text-slate-500">%</span>
                  <span className="ml-auto text-sm font-semibold tabular-nums text-slate-900">{eur(money(i))}</span>
                </div>
                {s.committed > 0 && (
                  <p className="mt-1 text-xs text-slate-500">
                    {eur(s.committed)} siguen en sus cortos abiertos hasta que se cierren{money(i) !== null && money(i)! < s.committed ? ": le das menos de lo que tiene abierto, así que no abrirá nada nuevo hasta que se liberen." : "."}
                  </p>
                )}
              </div>
            ))}
            <div className="flex items-center gap-2 pt-1">
              <Button disabled title="Borrador: todavía no guarda nada">Aplicar este reparto</Button>
              <span className="text-xs text-slate-500">Borrador: aún no guarda nada.</span>
            </div>
          </div>
        </div>
      </Section>
    </div>
  );
}

/** Cambia el % de uno y reparte la diferencia entre los demás en proporción a lo que tienen: siempre suma 100. */
function setOne(w: number[], i: number, v: number): number[] {
  const val = Math.min(100, Math.max(0, Number.isFinite(v) ? v : 0));
  const rest = w.reduce((a, x, j) => (j === i ? a : a + x), 0);
  return w.map((x, j) => (j === i ? val : rest > 0 ? (x / rest) * (100 - val) : (100 - val) / (w.length - 1)));
}

/** Triángulo: cada esquina es un agente; el punto reparte el 100 % según lo cerca que esté de cada esquina. */
function Triangle({ slots, w, onChange }: { slots: Slot[]; w: number[]; onChange: (w: number[]) => void }) {
  const ref = useRef<SVGSVGElement>(null);
  const A = { x: 150, y: 20 }, B = { x: 20, y: 245 }, C = { x: 280, y: 245 };
  const V = [A, B, C];
  const p = { x: (w[0] * A.x + w[1] * B.x + w[2] * C.x) / 100, y: (w[0] * A.y + w[1] * B.y + w[2] * C.y) / 100 };
  const fromPoint = useCallback(
    (x: number, y: number) => {
      const det = (B.y - C.y) * (A.x - C.x) + (C.x - B.x) * (A.y - C.y);
      let a = ((B.y - C.y) * (x - C.x) + (C.x - B.x) * (y - C.y)) / det;
      let b = ((C.y - A.y) * (x - C.x) + (A.x - C.x) * (y - C.y)) / det;
      let c = 1 - a - b;
      [a, b, c] = [a, b, c].map((v) => Math.max(0, v));
      const s = a + b + c || 1;
      onChange([(a / s) * 100, (b / s) * 100, (c / s) * 100]);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- vértices fijos
    [onChange],
  );
  const drag = (e: React.PointerEvent<SVGSVGElement>) => {
    const svg = ref.current;
    if (!svg) return;
    const r = svg.getBoundingClientRect();
    fromPoint(((e.clientX - r.left) / r.width) * 300, ((e.clientY - r.top) / r.height) * 270);
  };
  const [down, setDown] = useState(false);
  return (
    <svg
      ref={ref}
      viewBox="0 0 300 270"
      className="w-full max-w-sm touch-none select-none"
      role="img"
      aria-label={`Reparto: ${slots.map((s, i) => `${s.name} ${Math.round(w[i])} %`).join(", ")}`}
      onPointerDown={(e) => {
        setDown(true);
        e.currentTarget.setPointerCapture(e.pointerId);
        drag(e);
      }}
      onPointerMove={(e) => down && drag(e)}
      onPointerUp={() => setDown(false)}
    >
      <polygon points={V.map((v) => `${v.x},${v.y}`).join(" ")} fill="#f8fafc" stroke="#cbd5e1" strokeWidth="2" strokeLinejoin="round" />
      {V.map((v, i) => (
        <line key={i} x1={p.x} y1={p.y} x2={v.x} y2={v.y} stroke={COLORS[i]} strokeWidth={1 + (w[i] / 100) * 5} strokeLinecap="round" opacity="0.7" />
      ))}
      {V.map((v, i) => (
        <g key={`v${i}`}>
          <circle cx={v.x} cy={v.y} r="9" fill={COLORS[i]} />
          <text x={v.x} y={i === 0 ? v.y - 2 : v.y + 22} textAnchor="middle" className="fill-slate-700 text-[11px] font-semibold" dy={i === 0 ? -12 : 0}>
            {Math.round(w[i])} %
          </text>
        </g>
      ))}
      <circle cx={p.x} cy={p.y} r="11" fill="#0f172a" stroke="#fff" strokeWidth="3" className="cursor-grab" />
    </svg>
  );
}

/** Con dos agentes, una barra: a la izquierda uno, a la derecha el otro. */
function TwoBar({ slots, w, onChange }: { slots: Slot[]; w: number[]; onChange: (w: number[]) => void }) {
  return (
    <div className="w-full max-w-sm space-y-2">
      <div className="flex justify-between text-xs font-semibold text-slate-600">
        <span>{slots[0].name} · {Math.round(w[0])} %</span>
        <span>{slots[1].name} · {Math.round(w[1])} %</span>
      </div>
      <input
        type="range"
        min={0}
        max={100}
        value={Math.round(w[1])}
        onChange={(e) => onChange([100 - Number(e.target.value), Number(e.target.value)])}
        className="w-full accent-indigo-600"
        aria-label="Reparto entre los dos agentes"
      />
    </div>
  );
}
