"use client";
// Botón «+» de la cabecera (30/11/2026), como el de Fintonic: abre desde abajo lo que se puede añadir. Por ahora,
// «Nuevo evento»: un gasto previsto con nombre, importe, fecha y categoría al que luego se le incluyen sus gastos.
import { useState } from "react";
import { CalendarClock, ChevronRight, Plus } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { AddExpenseSheet } from "./planned";

export function AddButton() {
  const [menu, setMenu] = useState(false);
  const [event, setEvent] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setMenu(true)} aria-label="Añadir"
        className="flex h-11 w-11 items-center justify-center rounded-xl active:opacity-80">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#3478f6] text-white shadow-sm shadow-blue-600/30">
          <Plus className="h-5 w-5" strokeWidth={2.5} />
        </span>
      </button>
      <Sheet open={menu} onOpenChange={setMenu}>
        <SheetContent side="bottom" className="mx-auto w-full max-w-xl gap-0 rounded-t-3xl pb-[max(1rem,env(safe-area-inset-bottom))]">
          <SheetHeader className="px-5 pb-2 pt-5">
            <SheetTitle>Añadir</SheetTitle>
            <SheetDescription className="sr-only">Qué quieres añadir</SheetDescription>
          </SheetHeader>
          <ul className="px-3 pb-2">
            <li>
              <button type="button" onClick={() => { setMenu(false); setEvent(true); }} className="flex w-full items-center gap-3 rounded-2xl px-2 py-3 text-left active:bg-slate-50">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-blue-50 text-blue-600" aria-hidden="true"><CalendarClock className="h-5 w-5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold text-slate-900">Nuevo evento</span>
                  <span className="block text-xs text-slate-500">Una cena, un viaje, las compras de Navidad: lo que piensas gastar y, después, sus gastos.</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
              </button>
            </li>
          </ul>
        </SheetContent>
      </Sheet>
      <AddExpenseSheet open={event} onClose={() => setEvent(false)} asEvent />
    </>
  );
}
