"use client";
// Laboratorio · Aro (01/12/2026): bocetos estáticos del aro de Inicio con un solo color (el gris de Comprometido)
// para dar con un estilo más moderno, tipo burbuja. Nada de datos: solo forma y acabado.
import type { ReactNode } from "react";
import { CreditCard, Euro, Home, PiggyBank, type LucideIcon } from "lucide-react";

const cx = 160, cy = 166, R = 114, W = 30, RO = R + W / 2 + 9;
const pt = (r: number, f: number) => { const a = Math.PI * (1 - f); return [cx + r * Math.cos(a), cy - r * Math.sin(a)]; };
const arc = (r: number, f0: number, f1: number) => {
  const [x0, y0] = pt(r, f0), [x1, y1] = pt(r, f1);
  return `M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
};
const GRAY = "#9aaccb", LIGHT = "#c9d4e6", DARK = "#7c8fb2";
const inner = (R - W / 2) / (R + W / 2), mid = R / (R + W / 2);

/** Degradado a lo ancho del arco (oscuro en los bordes, claro en el centro): da volumen de tubo. */
const Tube = ({ id, edge = DARK, center = LIGHT }: { id: string; edge?: string; center?: string }) => (
  <radialGradient id={id} gradientUnits="userSpaceOnUse" cx={cx} cy={cy} r={R + W / 2}>
    <stop offset={inner} stopColor={edge} />
    <stop offset={mid - 0.04} stopColor={center} />
    <stop offset={mid + 0.02} stopColor={GRAY} />
    <stop offset={1} stopColor={edge} />
  </radialGradient>
);

function Frame({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-100 bg-white p-3">
      <svg viewBox="0 0 320 188" className="block h-auto w-full overflow-visible" role="img" aria-label={title}>
        {children}
        <path d={arc(RO, 0, 1)} fill="none" stroke="#b9d2fd" strokeWidth={6} />
        <text x={cx} y={cy - 46} textAnchor="middle" fontSize="13" fill="#64748b">Te quedan</text>
        <text x={cx} y={cy - 12} textAnchor="middle" fontSize="38" fontWeight="700" letterSpacing="-1" fill="#0f172a">612 €</text>
        <text x={cx} y={cy + 10} textAnchor="middle" fontSize="13" fill="#64748b">unos 27 € al día</text>
      </svg>
      <p className="mt-1 text-sm font-semibold text-slate-900">{title}</p>
      <p className="text-xs text-slate-500">{note}</p>
    </section>
  );
}

/**
 * Referencia de Lovable (01/12/2026), portada tal cual: halo fino por fuera, pista base clara, resplandor de color
 * desenfocado y desplazado hacia abajo, tramos nítidos con separaciones rectas de 4 px y solo los extremos redondos.
 */
const L = { cx: 170, cy: 168, r: 140, stroke: 26, gap: 4 };
const lpt = (t: number, r = L.r) => ({ x: L.cx + r * Math.cos(t), y: L.cy - r * Math.sin(t) });
const lpath = (from: number, to: number, r = L.r) => { const a = lpt(from, r), b = lpt(to, r); return `M ${a.x.toFixed(2)} ${a.y.toFixed(2)} A ${r} ${r} 0 0 1 ${b.x.toFixed(2)} ${b.y.toFixed(2)}`; };
const LV = { committed: "oklch(0.61 0.219 260)", spent: "oklch(0.745 0.154 36)", saving: "oklch(0.725 0.147 158)", available: "oklch(0.72 0.054 264)", track: "oklch(0.932 0.03 265)", base: "oklch(0.935 0.015 273)" };

function RefArc({ id, segs }: { id: string; segs: { key: string; v: number; c: string }[] }) {
  const total = segs.reduce((t, x) => t + x.v, 0);
  const cap = L.stroke / 2 / L.r, gap = L.gap / L.r;
  const start = Math.PI - cap, end = cap;
  const usable = start - end - gap * (segs.length - 1);
  let cur = start;
  const parts = segs.map((x) => { const sweep = (x.v / total) * usable; const from = cur, to = cur - sweep; cur -= sweep + gap; return { ...x, from, to, d: lpath(from, to) }; });
  const first = parts[0], last = parts[parts.length - 1];
  return (
    <svg viewBox="0 0 340 186" className="block h-auto w-full overflow-visible" role="img" aria-label="Reparto del mes">
      <defs><filter id={id} x="-20%" y="-20%" width="140%" height="160%"><feGaussianBlur stdDeviation="9" /></filter></defs>
      <path d={lpath(Math.PI, 0, L.r + 24)} fill="none" stroke={LV.track} strokeWidth={10} strokeLinecap="round" />
      <path d={lpath(start, end)} fill="none" stroke={LV.base} strokeWidth={L.stroke} strokeLinecap="round" />
      <g filter={`url(#${id})`} opacity={0.22} transform="translate(0 5)">
        {parts.map((p) => <path key={p.key} d={p.d} fill="none" stroke={p.c} strokeWidth={L.stroke} />)}
      </g>
      {parts.map((p) => <path key={p.key} d={p.d} fill="none" stroke={p.c} strokeWidth={L.stroke} />)}
      <circle cx={lpt(first.from).x} cy={lpt(first.from).y} r={L.stroke / 2} fill={first.c} />
      <circle cx={lpt(last.to).x} cy={lpt(last.to).y} r={L.stroke / 2} fill={last.c} />
    </svg>
  );
}

/** El aro de referencia con su centro (pastilla, cifra grande y «al día») sobre el fondo de cristal de la maqueta. */
function RefFrame({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-[28px] border border-white p-5" style={{ background: "linear-gradient(135deg, oklch(0.95 0.023 24), oklch(0.96 0.021 275) 50%, oklch(0.947 0.025 230))" }}>
      <div className="relative">
        {children}
        <div className="pointer-events-none absolute inset-x-0 bottom-0.5 flex flex-col items-center">
          <span className="rounded-full px-3.5 py-1 text-[12px] font-medium" style={{ color: "oklch(0.56 0.034 275)", background: "color-mix(in oklab, oklch(0.947 0.024 268) 65%, transparent)" }}>Disponible este mes</span>
          <span className="mt-1.5 text-[52px] font-[750] leading-[1.16] tabular-nums" style={{ color: "oklch(0.245 0.033 275)" }}>612 €</span>
          <span className="mt-0.5 text-[14px]" style={{ color: "oklch(0.56 0.034 275)" }}>unos <b className="font-semibold">27 €</b> al día</span>
        </div>
      </div>
      <p className="mt-3 text-sm font-semibold text-slate-900">{title}</p>
      <p className="text-xs text-slate-500">{note}</p>
    </section>
  );
}

/** Círculo de la fila de resumen (referencia de la captura): aro con un brillo leve de su color, pista muy clara y
 * un círculo interior del mismo tono claro, separado del aro por un hueco blanco; dentro, el icono. Debajo, la
 * cantidad en una pastilla del tono del círculo interior y la etiqueta en gris. */
function Ring({ id, color, soft, ink, pct, Icon, amount, label }: { id: string; color: string; soft: string; ink: string; pct: number; Icon: LucideIcon; amount: string; label: string }) {
  const S = 100, c = S / 2, r = 40, w = 9, len = 2 * Math.PI * r;
  return (
    <div className="flex flex-col items-center">
      <div className="relative w-full">
        <svg viewBox="-10 -10 120 120" className="block h-auto w-full overflow-visible" aria-hidden>
          <defs>
            <filter id={`${id}-glow`} x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="2" /></filter>
            <linearGradient id={`${id}-g`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor={color} stopOpacity="0.55" />
              <stop offset="1" stopColor={color} />
            </linearGradient>
          </defs>
          <circle cx={c} cy={c} r={r} fill="none" stroke={soft} strokeWidth={w} />
          <circle cx={c} cy={c} r={r} fill="none" stroke={color} strokeWidth={w} strokeLinecap="round" strokeDasharray={`${len * pct} ${len}`} transform={`rotate(-90 ${c} ${c})`} opacity={0.35} filter={`url(#${id}-glow)`} />
          <circle cx={c} cy={c} r={r} fill="none" stroke={`url(#${id}-g)`} strokeWidth={w} strokeLinecap="round" strokeDasharray={`${len * pct} ${len}`} transform={`rotate(-90 ${c} ${c})`} />
          <circle cx={c} cy={c} r={r - w / 2 - 7} fill={soft} />
        </svg>
        <Icon className="absolute left-1/2 top-1/2 h-[26%] w-[26%] -translate-x-1/2 -translate-y-1/2" style={{ color }} strokeWidth={1.8} />
      </div>
      <span className="mt-2 rounded-full px-2.5 py-1 text-sm font-semibold tabular-nums" style={{ background: soft, color: ink }}>{amount}</span>
      <span className="mt-1 text-xs text-slate-500">{label}</span>
    </div>
  );
}
const RINGS = [
  { id: "r-a", color: "#2f7bf6", soft: "#e3edfd", ink: "#1d4fb8", pct: 0.75, Icon: PiggyBank, amount: "+2.300 €", label: "Ahorro" },
  { id: "r-c", color: "#4b5a80", soft: "#e6e9f0", ink: "#334063", pct: 0.6, Icon: Home, amount: "1.430 €", label: "Comprometido" },
  { id: "r-g", color: "#f2684f", soft: "#fde6e1", ink: "#b8381f", pct: 0.45, Icon: CreditCard, amount: "856 €", label: "Gastado" },
  { id: "r-d", color: "#2fc463", soft: "#e0f6e8", ink: "#1a7f3f", pct: 0.3, Icon: Euro, amount: "612 €", label: "Disponible" },
];

export function LabArc() {
  const full = arc(R, 0, 1);
  return (
    <div className="space-y-3 pb-8">
      <section className="px-1 pb-2">
        <p className="mb-2 text-sm font-semibold text-slate-900">Círculos (solo los aros)</p>
        <div className="grid grid-cols-4 gap-2">{RINGS.map((x) => <Ring key={x.id} {...x} />)}</div>
      </section>
      <RefFrame title="E · Referencia (Lovable)" note="Su aro tal cual, con los cuatro colores de la maqueta y sus cifras.">
        <RefArc id="e-glow" segs={[{ key: "c", v: 1430, c: LV.committed }, { key: "g", v: 856, c: LV.spent }, { key: "a", v: 2300, c: LV.saving }, { key: "d", v: 612, c: LV.available }]} />
      </RefFrame>
      <RefFrame title="F · Referencia, un solo color" note="El mismo acabado con un único tramo gris, para comparar con A–D.">
        <RefArc id="f-glow" segs={[{ key: "g", v: 1, c: GRAY }]} />
      </RefFrame>
      <p className="pt-2 text-sm text-slate-600">Los de antes, con un solo color:</p>

      <Frame title="A · Tubo" note="Degradado a lo ancho: bordes más oscuros y centro claro, como un tubo.">
        <defs><Tube id="a-tube" /></defs>
        <path d={full} fill="none" stroke="url(#a-tube)" strokeWidth={W} strokeLinecap="round" />
      </Frame>

      <Frame title="B · Burbuja" note="Tubo con brillo blanco difuso arriba y sombra suave de su color debajo.">
        <defs>
          <Tube id="b-tube" />
          <filter id="b-shadow" x="-20%" y="-20%" width="140%" height="160%"><feDropShadow dx="0" dy="6" stdDeviation="7" floodColor={GRAY} floodOpacity="0.55" /></filter>
          <filter id="b-blur"><feGaussianBlur stdDeviation="2.2" /></filter>
        </defs>
        <path d={full} fill="none" stroke="url(#b-tube)" strokeWidth={W} strokeLinecap="round" filter="url(#b-shadow)" />
        <path d={arc(R + W / 5, 0.02, 0.98)} fill="none" stroke="#ffffff" strokeOpacity={0.75} strokeWidth={5} strokeLinecap="round" filter="url(#b-blur)" />
      </Frame>

      <Frame title="C · Cristal" note="Color translúcido con borde blanco por dentro y reflejo; más ligero.">
        <defs>
          <linearGradient id="c-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={LIGHT} stopOpacity="0.95" />
            <stop offset="1" stopColor={GRAY} stopOpacity="0.85" />
          </linearGradient>
          <filter id="c-blur"><feGaussianBlur stdDeviation="1.6" /></filter>
        </defs>
        <path d={full} fill="none" stroke="url(#c-fill)" strokeWidth={W} strokeLinecap="round" />
        <path d={full} fill="none" stroke="#ffffff" strokeOpacity={0.7} strokeWidth={W - 3} strokeLinecap="round" style={{ mixBlendMode: "soft-light" }} />
        <path d={arc(R + W / 2 - 3, 0.01, 0.99)} fill="none" stroke="#ffffff" strokeOpacity={0.9} strokeWidth={1.5} strokeLinecap="round" />
        <path d={arc(R + W / 6, 0.05, 0.6)} fill="none" stroke="#ffffff" strokeOpacity={0.6} strokeWidth={4} strokeLinecap="round" filter="url(#c-blur)" />
      </Frame>

      <Frame title="D · Brillo difuso" note="Color plano con un resplandor amplio y borroso de su color detrás (blur).">
        <defs><filter id="d-glow" x="-30%" y="-30%" width="160%" height="180%"><feGaussianBlur stdDeviation="10" /></filter></defs>
        <path d={full} fill="none" stroke={GRAY} strokeOpacity={0.7} strokeWidth={W + 6} strokeLinecap="round" filter="url(#d-glow)" />
        <path d={full} fill="none" stroke={GRAY} strokeWidth={W} strokeLinecap="round" />
        <path d={arc(R + W / 5, 0.02, 0.98)} fill="none" stroke="#ffffff" strokeOpacity={0.35} strokeWidth={3} strokeLinecap="round" />
      </Frame>
    </div>
  );
}
