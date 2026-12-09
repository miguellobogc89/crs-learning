"use client";
// Botón «+» de la cabecera (30/11/2026), como el de Fintonic: abre desde abajo lo que se puede añadir: «Nuevo gasto
// previsto» (como «Añadir gasto») y «Nuevo evento» (un previsto con nombre, fecha y categoría al que luego se le
// incluyen sus gastos) y «Nuevo proyecto» (como un evento, pero de varios meses: junta sus gastos hasta cerrarlo).
import { useState } from "react";
import { CalendarClock, CalendarPlus, ChevronRight, FolderKanban, Plus } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { AddExpenseSheet, type Planned } from "./planned";
import { IncludeSheet } from "./movement-detail";
import { ProjectFormSheet, asPlanned } from "./projects";

export function AddButton() {
  const [menu, setMenu] = useState(false);
  const [event, setEvent] = useState(false);
  const [expense, setExpense] = useState(false);
  const [project, setProject] = useState(false);
  // Un proyecto recién creado: se le incluyen sus gastos al momento (o luego, desde el proyecto).
  const [fillingProject, setFillingProject] = useState<{ id: string; title: string; category: string } | null>(null);
  // Un evento sin presupuesto se llena justo después de crearlo: si no se le incluye ningún gasto, no se guarda.
  const [filling, setFilling] = useState<Planned | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // Si no le incluyes ningún gasto todavía, el evento se queda igual (sale en Inicio «Sin gastos todavía»).
  const doneFilling = (included: number) => {
    const p = filling;
    setFilling(null);
    if (p && included === 0) {
      setNote(`«${p.title}» creado. Añade sus gastos cuando quieras desde el evento.`);
      window.setTimeout(() => setNote(null), 4000);
    }
  };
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
              <button type="button" onClick={() => { setMenu(false); setExpense(true); }} className="flex w-full items-center gap-3 rounded-2xl px-2 py-3 text-left active:bg-slate-50">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-blue-50 text-blue-600" aria-hidden="true"><CalendarPlus className="h-5 w-5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold text-slate-900">Nuevo gasto previsto</span>
                  <span className="block text-xs text-slate-500">Un pago que sabes que llegará: el seguro, una matrícula, una compra.</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
              </button>
            </li>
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
            <li>
              <button type="button" onClick={() => { setMenu(false); setProject(true); }} className="flex w-full items-center gap-3 rounded-2xl px-2 py-3 text-left active:bg-slate-50">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-indigo-50 text-indigo-600" aria-hidden="true"><FolderKanban className="h-5 w-5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold text-slate-900">Nuevo proyecto</span>
                  <span className="block text-xs text-slate-500">Algo que dura meses (una reforma, tu negocio): junta sus gastos de cada mes hasta que lo cierres.</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
              </button>
            </li>
          </ul>
        </SheetContent>
      </Sheet>
      <AddExpenseSheet open={expense} onClose={() => setExpense(false)} />
      <AddExpenseSheet open={event} onClose={() => setEvent(false)} asEvent onCreated={(p) => { if (!p.amount) setFilling(p); }} />
      <ProjectFormSheet open={project} onClose={() => setProject(false)} onCreated={(p) => setFillingProject(p)} />
      {fillingProject && <IncludeSheet open onClose={(n) => { const p = fillingProject; setFillingProject(null); if (!n) { setNote(`«${p.title}» creado. Añade sus gastos cuando quieras desde Inicio.`); window.setTimeout(() => setNote(null), 4000); } }} planned={asPlanned(fillingProject)} intro={`Marca los gastos de «${fillingProject.title}»`} />}
      {filling && <IncludeSheet open onClose={(n) => doneFilling(n)} planned={filling} intro={`Marca los gastos de «${filling.title}»`} />}
      {note && (
        <div role="status" className="fixed inset-x-4 bottom-[max(5rem,calc(env(safe-area-inset-bottom)+4rem))] z-[70] mx-auto max-w-md rounded-xl bg-slate-900 px-4 py-3 text-sm text-white shadow-lg">{note}</div>
      )}
    </>
  );
}
