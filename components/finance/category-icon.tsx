"use client";
// Icono de cada categoría: Phosphor relleno en blanco sobre el color vivo de su familia (como los Ajustes del
// iPhone). Lo usan las listas de movimientos, el detalle, el selector de categorías, Mi plan e Inicio.
import type { ComponentType, CSSProperties } from "react";
import {
  Armchair, ArrowDownLeft, Broom, ArrowsLeftRight, Baby, Bank, Barbell, BeerStein, Briefcase, Buildings, Bus, Car, Confetti, DeviceMobile,
  Drop, Flame, ForkKnife, GameController, GasPump, Gift, GraduationCap, HandHeart, House, Laptop, LetterCircleP, Lightbulb, Money,
  Moped, PaintBrush, Mountains, Airplane, Cake, Heart, Wine, Diamond, Church, TreeEvergreen, UsersThree, MusicNotes, Balloon, Backpack, Truck, CalendarBlank, PawPrint, Percent, PiggyBank, Pill, Plug, Question, Receipt, Repeat, Scissors, ShieldCheck, ShoppingBag,
  ShoppingCart, Stethoscope, Suitcase, TShirt, Tag, Ticket, Toolbox, TrendUp, Umbrella, Wallet, WifiHigh, Wrench,
  Rocket, Hammer, Key, Heartbeat, FolderSimple, Trophy,
} from "@phosphor-icons/react";
import { categoryHex } from "@/lib/finance/categories";

type Icon = ComponentType<{ size?: number | string; color?: string; weight?: "fill" | "duotone" | "regular"; className?: string; style?: CSSProperties }>;
const ICONS: Record<string, Icon> = {
  vivienda: House, comunidad: Buildings, seguro_hogar: ShieldCheck, mantenimiento_hogar: Toolbox, limpieza_hogar: Broom, muebles_decoracion: Armchair,
  luz: Lightbulb, gas: Flame, agua: Drop, internet_fijo: WifiHigh, movil: DeviceMobile, suministros: Plug,
  alimentacion: ShoppingCart, comida_domicilio: Moped,
  restaurantes: ForkKnife, bares_copas: BeerStein, conciertos_espectaculos: Ticket, viajes: Suitcase, hobbies: PaintBrush,
  videojuegos: GameController, ocio: Confetti,
  gasolina: GasPump, transporte: Bus, parking_peaje: LetterCircleP, mantenimiento_vehiculo: Wrench, seguro_coche: Car,
  moda: TShirt, electronica: Laptop, regalos: Gift, compras: ShoppingBag,
  farmacia: Pill, salud: Stethoscope, deporte: Barbell, cuidado_personal: Scissors,
  suscripciones: Repeat, educacion: GraduationCap, mascotas: PawPrint, hijos: Baby,
  prestamos: Bank, comisiones: Percent, impuestos: Receipt, seguros: Umbrella, efectivo: Money,
  solidaridad: HandHeart, otros_gastos: Wallet,
  nomina: Briefcase, intereses: TrendUp, otros_ingresos: ArrowDownLeft, regalo_recibido: Gift,
  transferencia_interna: ArrowsLeftRight, ahorro_inversion: PiggyBank, sin_clasificar: Question,
  ev_escapada: Mountains, ev_viaje: Airplane, ev_cumpleanos: Cake, ev_aniversario: Heart, ev_despedida: Wine, ev_boda: Diamond,
  ev_celebracion: Church, ev_navidad: TreeEvergreen, ev_comida_empresa: Briefcase, ev_cena_amigos: UsersThree, ev_concierto: MusicNotes,
  ev_fiesta: Balloon, ev_vuelta_cole: Backpack, ev_mudanza: Truck, ev_otro: CalendarBlank,
  pr_negocio: Rocket, pr_reforma: Hammer, pr_casa: Key, pr_formacion: GraduationCap, pr_vehiculo: Car, pr_bebe: Baby, pr_mascota: PawPrint,
  pr_salud: Heartbeat, pr_boda: Diamond, pr_aficion: Trophy, pr_otro: FolderSimple,
};

export const categoryIconOf = (key: string): Icon => ICONS[key] ?? Tag;

/**
 * Biblioteca de estilos de icono (para probar combinaciones y cambiar en un solo sitio):
 * - «solid»: cuadrado del color de la categoría y dibujo blanco relleno (el de siempre).
 * - «ring»: sin fondo de color, borde fino con degradado de su color, sombra leve y dibujo en dos tonos.
 * - «duo»: sin fondo ni borde, solo el dibujo en dos tonos de su color.
 * - «glossy»: cuadrado con degradado de su color (más claro arriba), volumen (luz arriba, sombra fuera) y el dibujo
 *   blanco con una sombra suave debajo; del mismo tamaño y forma que los logos de las tiendas.
 */
export type IconStyle = "solid" | "ring" | "duo" | "glossy";
export const ICON_STYLES: IconStyle[] = ["solid", "ring", "duo", "glossy"];
/** Qué estilo usa cada sitio de Inicio. Cambiar aquí para probar otra combinación. */
export const ICON_STYLE: { parent: IconStyle; child: IconStyle } = { parent: "ring", child: "glossy" };

export function CategoryIcon({ category, size = "md", variant = "solid" }: { category: string; size?: "sm" | "md" | "lg"; variant?: IconStyle }) {
  const Icon = categoryIconOf(category);
  const hex = categoryHex(category);
  const box = size === "lg" ? "h-11 w-11 rounded-[13px]" : size === "sm" ? "h-8 w-8 rounded-[10px]" : "h-9 w-9 rounded-[11px]";
  if (variant === "ring") return (
    <span className={`flex shrink-0 items-center justify-center border-[1.5px] border-transparent ${box}`}
      style={{ background: `linear-gradient(#fff, #fff) padding-box, linear-gradient(150deg, ${hex}, ${hex}66 55%, ${hex}) border-box`, boxShadow: `0 2px 6px -2px ${hex}55, inset 0 -3px 6px -3px ${hex}40` }} aria-hidden="true">
      <Icon size={size === "lg" ? 24 : 20} color={hex} weight="duotone" />
    </span>
  );
  if (variant === "glossy") return (
    <span className={`flex shrink-0 items-center justify-center ${box}`}
      style={{ background: `linear-gradient(150deg, color-mix(in srgb, ${hex} 62%, #fff), ${hex})`, boxShadow: `0 3px 8px -3px ${hex}99, inset 0 1px 0 rgba(255,255,255,0.4), inset 0 -2px 4px rgba(0,0,0,0.08)` }} aria-hidden="true">
      <Icon size={size === "lg" ? 24 : size === "sm" ? 18 : 20} color="#ffffff" weight="regular" style={{ filter: "drop-shadow(0 1.5px 1.5px rgba(0,0,0,0.22))" }} />
    </span>
  );
  if (variant === "duo") return (
    <span className={`flex shrink-0 items-center justify-center ${box}`} aria-hidden="true">
      <Icon size={size === "lg" ? 26 : 24} color={hex} weight="duotone" />
    </span>
  );
  return (
    <span className={`flex shrink-0 items-center justify-center shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] ${box}`}
      style={{ background: `linear-gradient(160deg, ${hex}e6, ${hex})` }} aria-hidden="true">
      <Icon size={size === "lg" ? 24 : 20} color="#ffffff" weight="fill" />
    </span>
  );
}
