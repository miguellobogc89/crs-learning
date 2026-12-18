"use client";
// Conexiones · ScraperAPI (18/12/2026): clave opcional para que Listas lea tiendas que bloquean a los servidores
// (Leroy Merlin). Se comprueba con ScraperAPI antes de guardarla y se guarda cifrada.
import { useState } from "react";
import { ExternalLink, Loader2, ShoppingBag, Unlink } from "lucide-react";
import type { scraperView } from "@/lib/finance/lists";
import { card, flat, ghost, primary } from "@/components/trading/format";
import { ErrorNote, SectionTitle } from "@/components/trading/ui";
import { errorText, fapi, refreshFinance, useFinance } from "./api";

type View = Awaited<ReturnType<typeof scraperView>>;

export function ScraperCard() {
  const { data, reload } = useFinance<View>("scraper");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState<null | "save" | "off">(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const run = async (what: "save" | "off") => {
    setBusy(what); setErr(null); setNote(null);
    try {
      if (what === "save") {
        await fapi("scraper/save", { key });
        setKey("");
        setNote("Clave guardada. Al abrir Listas se volverán a leer los productos a los que les falte la foto o el precio.");
        // Que Listas vuelva a intentar los productos incompletos con la clave nueva.
        try { sessionStorage.removeItem("crs-list-filled-v2"); } catch { /* sin almacenamiento */ }
      } else await fapi("scraper/remove", {});
      reload();
      refreshFinance();
    } catch (e) { setErr(errorText(e)); }
    setBusy(null);
  };
  return (
    <section className={`${card} ${flat} p-4 sm:p-5`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionTitle icon={ShoppingBag} tint="blue" size="base">Lector de tiendas · ScraperAPI</SectionTitle>
        {data?.connected && (
          <button type="button" onClick={() => void run("off")} disabled={!!busy} className={ghost} aria-label="Quitar la clave de ScraperAPI">
            {busy === "off" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Unlink className="h-4 w-4" />}
          </button>
        )}
      </div>
      <p className="mt-2 text-sm text-slate-500">
        {data?.connected
          ? `Clave ••••${data.last4}${"used" in data && data.limit ? ` · ${data.used ?? 0} de ${data.limit} lecturas este mes` : ""}`
          : "Para que Listas pueda leer la foto y el precio en tiendas que bloquean a los servidores, como Leroy Merlin. Solo se usa cuando la lectura normal falla. El plan gratuito da unas 1.000 lecturas al mes."}
      </p>
      {data?.connected && "error" in data && data.error && <div className="mt-3"><ErrorNote>{data.error}</ErrorNote></div>}
      {data && !data.connected && (
        <form className="mt-3 space-y-2" onSubmit={(e) => { e.preventDefault(); void run("save"); }}>
          <input type="password" value={key} onChange={(e) => { setKey(e.target.value); setErr(null); }} autoComplete="off" autoCapitalize="off" spellCheck={false}
            placeholder="Pega aquí tu clave de ScraperAPI" aria-label="Clave de ScraperAPI"
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-3 text-base text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" />
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={!!busy || !key.trim()} className={primary}>
              {busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Guardar clave
            </button>
            <a href="https://www.scraperapi.com/" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-blue-700">
              Crear cuenta gratis <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        </form>
      )}
      {err && <div className="mt-3"><ErrorNote>{err}</ErrorNote></div>}
      {note && <p className="mt-3 text-sm text-emerald-700">{note}</p>}
    </section>
  );
}
