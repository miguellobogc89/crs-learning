"use client";
// Laboratorio · Aro (01/12/2026): bocetos estáticos del aro de Inicio con un solo color (el gris de Comprometido)
// para dar con un estilo más moderno, tipo burbuja. Nada de datos: solo forma y acabado.
import type { ReactNode } from "react";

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

export function LabArc() {
  const full = arc(R, 0, 1);
  return (
    <div className="space-y-3 pb-8">
      <p className="text-sm text-slate-600">Cuatro acabados con un solo color. Dime cuál se acerca más y lo afinamos.</p>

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
