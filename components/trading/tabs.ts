// components/trading/tabs.ts
// Secciones del módulo de trading (panel lateral y rutas /trading/<clave>).
import type { ComponentType } from "react";
import { Activity, Bell, Bot, FlaskConical, Home, Plug, Wallet } from "lucide-react";

export const VIRTUAL_PORTFOLIO_TITLE = "Mi cartera virtual";
export const CARTERA_REAL_HREF = "/trading/cartera";
export const CARTERA_VIRTUAL_HREF = `${CARTERA_REAL_HREF}?modo=virtual`;

export const TRADING_TAB_KEYS = ["inicio", "mercado", "agentes", "cartera", "integraciones", "notificaciones", "laboratorio"] as const;
export type TradingTab = (typeof TRADING_TAB_KEYS)[number];
type TabDef = { key: TradingTab; label: string; icon: ComponentType<{ className?: string }>; description: string };

export const TRADING_SECTIONS: { title: string | null; items: TabDef[] }[] = [
  {
    title: null,
    items: [
      { key: "inicio", label: "Inicio", icon: Home, description: "Cómo vas frente a los agentes y lo que ha ido haciendo cada uno." },
      { key: "mercado", label: "Mercado", icon: Activity, description: "Cómo está el mercado (Bitcoin, su fase y los indicadores), el buscador de valores, noticias y aprende." },
      { key: "agentes", label: "Agentes", icon: Bot, description: "Tres gestores de IA con su propia cartera que deciden y operan solos." },
      { key: "cartera", label: "Mi cartera", icon: Wallet, description: "Tu dinero real, los agentes que trabajan para ti y sus resultados." },
    ],
  },
  {
    title: "Ajustes",
    items: [
      { key: "integraciones", label: "Conexiones", icon: Plug, description: "Tus brókeres conectados: cuentas, entorno demo o real, permisos y registro de órdenes." },
      { key: "notificaciones", label: "Notificaciones", icon: Bell, description: "Avisos en el móvil: qué te llega (compras y ventas, stops, fallos) y en qué dispositivos." },
    ],
  },
  {
    title: "Pruebas",
    items: [
      { key: "laboratorio", label: "Laboratorio", icon: FlaskConical, description: "Borradores de pantallas con tus datos reales, para decidir cómo deben quedar. Nada de lo que toques aquí se guarda." },
    ],
  },
];

export const TRADING_TABS: TabDef[] = TRADING_SECTIONS.flatMap((s) => s.items);
export const isTradingTab = (v: string): v is TradingTab => (TRADING_TAB_KEYS as readonly string[]).includes(v);

/** Secciones cuyo contenido se desplaza internamente para mantener visibles las pestañas. */
export const FITTED_TABS: readonly TradingTab[] = ["inicio", "mercado", "agentes"];
export const isFittedTab = (tab: string) => (FITTED_TABS as readonly string[]).includes(tab);
