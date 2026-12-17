import Link from "next/link";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { cn } from "@/lib/utils";
import type { DocContent } from "@/lib/documentacion/service";

const fecha = (iso: string) => new Date(iso).toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Madrid" });

/** A document exactly as it came: its text, and each table it holds with its own header (or «Columna 1, 2…»). */
export function DocumentView({ doc }: { doc: DocContent }) {
  const pages = doc.paginas.filter(p => p.bloques.length);
  return <article className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white">
    <header className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-5 py-4">
      <Link href="/documentacion" className="inline-flex size-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 lg:hidden" aria-label="Volver a la lista"><ArrowLeft className="size-4" /></Link>
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-base font-semibold text-slate-900">{doc.nombre}</h2>
        <p className="mt-0.5 text-xs text-slate-500">Subido el {fecha(doc.subido)}</p>
      </div>
      <a href={`/api/knowledge/intake/files/${doc.id}`} target="_blank" rel="noreferrer"
        className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 text-sm font-medium text-slate-800 hover:bg-slate-50">
        <ExternalLink className="size-4" aria-hidden />Abrir original</a>
    </header>
    <div className="flex flex-col gap-6 p-5">
      {!pages.length && <p className="text-sm text-slate-500">No se pudo leer nada de este documento. Ábrelo con «Abrir original».</p>}
      {pages.map(p => <section key={p.numero} className="flex flex-col gap-5">
        {pages.length > 1 && <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Página {p.numero}</p>}
        {p.bloques.map((b, i) => b.tipo === "texto"
          ? <p key={i} className="whitespace-pre-line text-sm leading-relaxed text-slate-800">{b.texto}</p>
          : b.tablas.map((t, j) => <div key={`${i}-${j}`} className="flex flex-col gap-2">
            {t.titulo && <h3 className="text-sm font-semibold text-slate-900">{t.titulo}</h3>}
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full border-collapse text-[13px]">
                <thead className="bg-slate-50"><tr>{t.columnas.map((c, k) =>
                  <th key={k} scope="col" className={cn("whitespace-nowrap border-b border-slate-200 px-3 py-2 font-semibold text-slate-600", t.numericas[k] ? "text-right" : "text-left")}>{c}</th>)}</tr></thead>
                <tbody>{t.filas.map((r, n) => <tr key={n} className="border-t border-slate-100">{r.map((v, k) =>
                  <td key={k} className={cn("whitespace-nowrap px-3 py-1.5 text-slate-800", t.numericas[k] && "text-right tabular-nums")}>{v}</td>)}</tr>)}</tbody>
              </table>
            </div>
          </div>))}
      </section>)}
    </div>
  </article>;
}
