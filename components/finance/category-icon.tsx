"use client";
// Icono de cada categoría: Phosphor relleno en blanco sobre el color vivo de su familia (como los Ajustes del
// iPhone). Lo usan las listas de movimientos, el detalle, el selector de categorías, Mi plan e Inicio.
import type { ComponentType, CSSProperties } from "react";
import {
  Armchair, ArrowDownLeft, Broom, ArrowsLeftRight, Baby, Bank, Barbell, BeerStein, Briefcase, Buildings, Bus, Car, Confetti, DeviceMobile,
  Drop, Flame, ForkKnife, GameController, GasPump, Gift, GraduationCap, HandHeart, House, Laptop, LetterCircleP, Lightbulb, Money,
  Moped, PaintBrush, Mountains, Airplane, Cake, Heart, Wine, Diamond, Church, TreeEvergreen, UsersThree, MusicNotes, Balloon, Backpack, Truck, CalendarBlank, PawPrint, Percent, PiggyBank, Pill, Plug, Question, Receipt, Repeat, Scissors, ShieldCheck, ShoppingBag,
  ShoppingCart, Stethoscope, Suitcase, TShirt, Tag, Ticket, Toolbox, TrendUp, Umbrella, Wallet, WifiHigh, Wrench,
} from "@phosphor-icons/react";
import { categoryHex } from "@/lib/finance/categories";

type Icon = ComponentType<{ size?: number | string; color?: string; weight?: "fill" | "duotone"; className?: string; style?: CSSProperties }>;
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
};

export const categoryIconOf = (key: string): Icon => ICONS[key] ?? Tag;

/**
 * Icono de una categoría. «outline» (los grupos padre de Inicio): al revés que el normal, fondo sin color, borde con
 * un degradado de su color y el dibujo en su color con relleno suave, para distinguirlo de las líneas de dentro.
 */
export function CategoryIcon({ category, size = "md", outline = false }: { category: string; size?: "md" | "lg"; outline?: boolean }) {
  const Icon = categoryIconOf(category);
  const hex = categoryHex(category);
  const box = size === "lg" ? "h-11 w-11 rounded-[13px]" : "h-9 w-9 rounded-[11px]";
  if (outline) return (
    <span className={`flex shrink-0 items-center justify-center border-[1.5px] border-transparent ${box}`}
      style={{ background: `linear-gradient(#fff, #fff) padding-box, linear-gradient(150deg, ${hex}, ${hex}66 55%, ${hex}) border-box`, boxShadow: `0 2px 6px -2px ${hex}55, inset 0 -3px 6px -3px ${hex}40` }} aria-hidden="true">
      <Icon size={size === "lg" ? 24 : 20} color={hex} weight="duotone" />
    </span>
  );
  return (
    <span className={`flex shrink-0 items-center justify-center shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] ${box}`}
      style={{ background: `linear-gradient(160deg, ${hex}e6, ${hex})` }} aria-hidden="true">
      <Icon size={size === "lg" ? 24 : 20} color="#ffffff" weight="fill" />
    </span>
  );
}
