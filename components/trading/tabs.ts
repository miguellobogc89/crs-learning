// components/trading/tabs.ts
// Secciones del módulo de trading (panel lateral y rutas /trading/<clave>).
import type { ComponentType } from "react";
import { Bell, Bot, Flame, Home, LineChart, Plug, Wallet } from "lucide-react";

export const VIRTUAL_PORTFOLIO_TITLE = "Mi cartera virtual";
export const CARTERA_REAL_HREF = "/trading/cartera";
export const CARTERA_VIRTUAL_HREF = `${CARTERA_REAL_HREF}?modo=virtual`;

export const TRADING_TAB_KEYS = ["inicio", "oportunidades", "agentes", "cartera", "mercados", "integraciones", "notificaciones"] as const;
export type TradingTab = (typeof TRADING_TAB_KEYS)[number];
type TabDef = { key: TradingTab; label: string; icon: ComponentType<{ className?: string }>; description: string };

export const TRADING_SECTIONS: { title: string | null; items: TabDef[] }[] = [
  {
    title: null,
    items: [
      { key: "inicio", label: "Inicio", icon: Home, description: "Cómo va tu dinero: rentabilidad sin contar ingresos, lo que hay abierto y lo último que ha pasado." },
      { key: "oportunidades", label: "Oportunidades", icon: Flame, description: "Las ideas que publica FARO y siguen los agentes: qué habría pasado siguiéndolas y quién entró." },
      { key: "agentes", label: "Agentes", icon: Bot, description: "Los agentes que operan solos: cómo trabajan, cómo les va y, en Actividad, qué han hecho." },
      { key: "cartera", label: "Mi cartera", icon: Wallet, description: "Tu dinero real, los agentes que trabajan para ti y sus resultados." },
      { key: "mercados", label: "Mercados", icon: LineChart, description: "El panorama del mercado, los valores seguidos con sus gráficos, noticias y aprendizaje." },
    ],
  },
  {
    title: "Ajustes",
    items: [
      { key: "integraciones", label: "Conexiones", icon: Plug, description: "Tus brókeres conectados: cuentas, entorno demo o real, permisos y registro de órdenes." },
      { key: "notificaciones", label: "Notificaciones", icon: Bell, description: "Avisos en el móvil: qué te llega (compras y ventas, stops, fallos) y en qué dispositivos." },
    ],
  },
];

export const TRADING_TABS: TabDef[] = TRADING_SECTIONS.flatMap((s) => s.items);
export const isTradingTab = (v: string): v is TradingTab => (TRADING_TAB_KEYS as readonly string[]).includes(v);

/** Secciones cuyo contenido se desplaza internamente para mantener visibles las pestañas. */
export const FITTED_TABS: readonly TradingTab[] = ["inicio", "oportunidades", "agentes", "mercados"];
export const isFittedTab = (tab: string) => (FITTED_TABS as readonly string[]).includes(tab);
