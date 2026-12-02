"use client";

import { CategoryIcon, ICON_STYLE, ICON_STYLES, type IconStyle } from "./category-icon";
import { categoryLabel } from "@/lib/finance/categories";

const NAMES: Record<IconStyle, string> = { solid: "Macizo", ring: "Borde con degradado", duo: "Dos tonos, sin borde", glossy: "Cuadrado con volumen" };
const SAMPLE = ["alimentacion", "restaurantes", "vivienda", "transporte", "ocio", "suscripciones"];

/** Biblioteca de estilos de icono: cada estilo con varias categorías, y qué usa hoy cada sitio de Inicio. */
export function LabIcons() {
  return (
    <div className="space-y-5 pb-8">
      <p className="text-sm text-slate-600">
        Ahora en Inicio: grupos padre «{NAMES[ICON_STYLE.parent]}», líneas de dentro «{NAMES[ICON_STYLE.child]}».
      </p>
      {ICON_STYLES.map((v) => (
        <section key={v}>
          <p className="mb-2 text-sm font-semibold text-slate-900">{NAMES[v]} <span className="font-normal text-slate-500">({v})</span></p>
          <div className="flex flex-wrap gap-4">
            {SAMPLE.map((c) => (
              <div key={c} className="flex w-14 flex-col items-center gap-1">
                <CategoryIcon category={c} variant={v} />
                <span className="w-full truncate text-center text-[10px] text-slate-500">{categoryLabel(c)}</span>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
