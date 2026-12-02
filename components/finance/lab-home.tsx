"use client";
// Laboratorio: pantallas de prueba antes de llevarlas a la app (sin menú; se entra por /finanzas/laboratorio).
import { LabPlanStart } from "./lab-plan-start";

export function LabHome() {
  return (
    <div className="space-y-4 pb-6">
      <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">
        Laboratorio: «Descubrir mi plan personalizado» con tus datos, como si fueras un usuario nuevo. No guarda nada.
      </p>
      <LabPlanStart />
    </div>
  );
}
