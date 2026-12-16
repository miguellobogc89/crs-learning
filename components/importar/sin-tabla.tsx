"use client";

import { useCallback, useEffect, useState } from "react";
import { FileQuestion, Loader2, Sparkles } from "lucide-react";
import { ProgressBar, TemplateDialog, useTemplateRunner, type Group } from "@/components/knowledge/templates/template-dialog";

/**
 * «Importar»: los tipos de documento que la app ha leído pero no tiene dónde guardar. Por cada uno, una pregunta en
 * palabras normales: crear su tabla (se propone con columnas, se revisa y se crea) o dejarlo en «Otros documentos».
 * Nada se crea sin que la persona lo pida; nada se pierde (lo que no tiene tabla sale en «Otros documentos»).
 */
type Pending = Group & { otros?: boolean };

export function SinTabla({ refreshKey, canManage }: { refreshKey: number; canManage: boolean }) {
  const [groups, setGroups] = useState<Pending[]>([]);
  const [editing, setEditing] = useState<Pending | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/knowledge/intake/templates", { cache: "no-store" }).catch(() => null);
    const json = await r?.json().catch(() => null);
    if (r?.ok && json) setGroups((json.grupos as Pending[]).filter(g => !g.plantilla && !g.otros && g.documentos.some(d => d.estado !== "ignorado")));
  }, []);
  useEffect(() => { void load(); }, [load, refreshKey]);
  const { running, process } = useTemplateRunner(load);

  async function leave(g: Pending) {
    setBusy(`${g.familia}|${g.tipo}|${g.subtipo ?? ""}`); setError(null);
    try {
      const r = await fetch("/api/knowledge/intake/templates/otros", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ familia: g.familia, tipo: g.tipo, subtipo: g.subtipo }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "No se pudo guardar");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(null); }
  }

  if (!groups.length && !running) return null;
  return <section className="space-y-2">
    {running && <div className="rounded-xl border border-slate-200 bg-white px-4 py-3"><ProgressBar running={running} /></div>}
    {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
    {groups.map(g => {
      const key = `${g.familia}|${g.tipo}|${g.subtipo ?? ""}`;
      const n = g.documentos.filter(d => d.estado !== "ignorado").length;
      return <div key={key} className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3">
        <FileQuestion className="size-5 shrink-0 text-amber-600" />
        <p className="min-w-0 flex-1 text-sm text-slate-800">
          No tengo dónde guardar <b className="font-semibold">«{g.label}»</b> ({n} documento{n === 1 ? "" : "s"}: {g.documentos.slice(0, 2).map(d => d.archivo).join(", ")}{n > 2 ? "…" : ""}).
          {canManage ? " ¿Le creo su tabla?" : " Pídele al propietario que decida dónde guardarlo."}
        </p>
        {canManage && <span className="flex shrink-0 items-center gap-2">
          <button type="button" disabled={!!busy || !!running} onClick={() => void leave(g)}
            className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            {busy === key ? <Loader2 className="size-4 animate-spin" /> : "Dejarlo en Otros"}</button>
          <button type="button" disabled={!!busy || !!running} onClick={() => setEditing(g)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0A58FF] px-3.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
            <Sparkles className="size-4" />Crear tabla</button>
        </span>}
      </div>;
    })}
    {editing && <TemplateDialog group={editing} onClose={() => setEditing(null)}
      onCreated={(id, nombre, toDo, ignore) => { setEditing(null); void process(id, nombre, toDo, ignore); }} />}
  </section>;
}
