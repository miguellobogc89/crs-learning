"use client";

import type { LucideIcon } from "lucide-react";

/** Colores de cada círculo: el del aro, su tono muy claro (pista, círculo interior y pastilla) y el de la cifra. */
export const RING_TONES = {
  blue: { color: "#2f7bf6", soft: "#e3edfd", ink: "#1d4fb8" },
  gray: { color: "#4b5a80", soft: "#e6e9f0", ink: "#334063" },
  orange: { color: "#f2684f", soft: "#fde6e1", ink: "#b8381f" },
  green: { color: "#2fc463", soft: "#e0f6e8", ink: "#1a7f3f" },
  red: { color: "#dc2626", soft: "#fde4e4", ink: "#b91c1c" },
} as const;
export type RingTone = keyof typeof RING_TONES;

/**
 * Círculo de resumen: aro con un brillo leve de su color (y un halo muy suave alrededor de la circunferencia), pista
 * muy clara, círculo interior del mismo tono separado del aro por un hueco blanco y el icono dentro. Debajo, la
 * cantidad en una pastilla del tono del círculo interior y la etiqueta en gris.
 */
export function StatRing({ id, tone, pct, Icon, amount, label, active }: { id: string; tone: RingTone; pct: number; Icon: LucideIcon; amount: string; label: string; active?: boolean }) {
  const { color, soft, ink } = RING_TONES[tone];
  const c = 50, r = 40, w = 9, len = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(1, pct));
  return (
    <div className="flex flex-col items-center">
      <div className="relative w-full">
        <svg viewBox="-10 -10 120 120" className="block h-auto w-full overflow-visible" aria-hidden>
          <defs>
            <filter id={`${id}-glow`} x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="2" /></filter>
            <filter id={`${id}-halo`} x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="3" /></filter>
            <linearGradient id={`${id}-g`} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor={color} stopOpacity="0.55" />
              <stop offset="1" stopColor={color} />
            </linearGradient>
          </defs>
          <circle cx={c} cy={c} r={r} fill="none" stroke={color} strokeOpacity={0.22} strokeWidth={w + 2} filter={`url(#${id}-halo)`} />
          <circle cx={c} cy={c} r={r} fill="none" stroke={soft} strokeWidth={w} />
          {p > 0 && <>
            <circle cx={c} cy={c} r={r} fill="none" stroke={color} strokeWidth={w} strokeLinecap="round" strokeDasharray={`${len * p} ${len}`} transform={`rotate(-90 ${c} ${c})`} opacity={0.35} filter={`url(#${id}-glow)`} />
            <circle cx={c} cy={c} r={r} fill="none" stroke={`url(#${id}-g)`} strokeWidth={w} strokeLinecap="round" strokeDasharray={`${len * p} ${len}`} transform={`rotate(-90 ${c} ${c})`} />
          </>}
          <circle cx={c} cy={c} r={r - w / 2 - 7} fill={soft} />
        </svg>
        <Icon className="absolute left-1/2 top-1/2 h-[26%] w-[26%] -translate-x-1/2 -translate-y-1/2" style={{ color }} strokeWidth={1.8} />
      </div>
      <span className="amount mt-2 whitespace-nowrap rounded-full px-2 py-0.5 text-[13px] font-semibold tabular-nums" style={{ background: soft, color: ink }}>{amount}</span>
      <span className={`mt-1 text-xs ${active ? "font-semibold text-slate-700" : "text-slate-500"}`}>{label}</span>
    </div>
  );
}
