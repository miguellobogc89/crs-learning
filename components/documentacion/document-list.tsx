"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { cn } from "@/lib/utils";
import type { DocSummary } from "@/lib/documentacion/service";

const fecha = (iso: string) => new Date(iso).toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Madrid" });

/** The list: file name and upload date, a blue dot while it has not been opened. */
export function DocumentList({ docs, selected }: { docs: DocSummary[]; selected: string | null }) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => { const t = q.trim().toLowerCase(); return t ? docs.filter(d => d.nombre.toLowerCase().includes(t)) : docs; }, [docs, q]);
  return <section aria-label="Documentos" className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white">
    <label className="block border-b border-slate-100 p-3">
      <span className="sr-only">Buscar</span>
      <span className="flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3">
        <Search className="size-4 text-slate-400" aria-hidden />
        <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar documentos" className="w-full bg-transparent text-base text-slate-900 outline-none placeholder:text-slate-400 sm:text-sm" />
      </span>
    </label>
    {!shown.length && <p className="px-4 py-6 text-sm text-slate-500">{docs.length ? "Ningún documento con ese nombre." : "Todavía no hay documentos."}</p>}
    <ul className="max-h-[70vh] divide-y divide-slate-100 overflow-y-auto">
      {shown.map(d => <li key={d.id}>
        <Link href={`/documentacion?doc=${d.id}`} aria-current={d.id === selected ? "page" : undefined}
          className={cn("flex items-start gap-3 px-4 py-3 hover:bg-slate-50", d.id === selected && "bg-[#EEF4FF] hover:bg-[#EEF4FF]")}>
          <span className="min-w-0 flex-1">
            <span className={cn("block truncate text-sm text-slate-900", d.nuevo ? "font-semibold" : "font-medium")}>{d.nombre}</span>
            <span className="text-xs text-slate-500">Subido el {fecha(d.subido)}</span>
          </span>
          {d.nuevo && d.id !== selected && <span aria-label="Nuevo" className="mt-1.5 size-2 shrink-0 rounded-full bg-[#0A58FF]" />}
        </Link>
      </li>)}
    </ul>
  </section>;
}
