"use client";
// Listas (18/12/2026): cosas que quieres comprar. Pegas el enlace de un producto y la app lee su foto, su precio, un
// nombre legible y la tienda. Todo se corrige tocando el producto. Las categorías vendrán después.
import { useEffect, useState } from "react";
import { ExternalLink, ImageOff, Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";
import type { ListItem } from "@/lib/finance/lists";
import { eur } from "@/components/trading/format";
import { ErrorNote } from "@/components/trading/ui";
import { SkeletonList } from "@/components/trading/skeletons";
import { errorText, fapi, refreshFinance, useFinance } from "./api";
import { BottomSheet, TextSheet } from "./movement-detail";

type View = { items: ListItem[]; total: number };

const price = (i: ListItem) => (i.price == null ? null : i.currency === "EUR" ? eur(i.price, 2) : `${i.price.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${i.currency}`);

/** La foto del producto (o un hueco si no hay o no carga). */
function Photo({ src, big = false }: { src: string | null; big?: boolean }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);
  const box = big ? "h-56 w-full rounded-2xl" : "h-16 w-16 rounded-xl";
  if (!src || broken) return <span className={`flex shrink-0 items-center justify-center bg-slate-100 text-slate-300 ${box}`} aria-hidden="true"><ImageOff className={big ? "h-8 w-8" : "h-5 w-5"} /></span>;
  // eslint-disable-next-line @next/next/no-img-element -- fotos de cualquier tienda: sin pasar por el optimizador
  return <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className={`shrink-0 bg-white object-contain ${box} ${big ? "" : "border border-slate-100"}`} />;
}

export function ListsPanel() {
  const { data, error } = useFinance<View>("lists");
  const [url, setUrl] = useState("");
  const [adding, setAdding] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => { if (!note) return; const t = window.setTimeout(() => setNote(null), 6000); return () => window.clearTimeout(t); }, [note]);
  // Al abrir (o actualizar) Listas, los productos sin foto o sin precio se vuelven a leer solos, uno a uno, para
  // completar lo que falta. Una vez por producto y sesión, para no repetirlo en cada recarga de datos.
  const [filling, setFilling] = useState<Set<string>>(new Set());
  const missing = (data?.items ?? []).filter((i) => !i.imageUrl || i.price == null).map((i) => i.id).join(",");
  useEffect(() => {
    if (!missing) return;
    let tried: string[] = [];
    try { tried = JSON.parse(sessionStorage.getItem("crs-list-filled-v2") ?? "[]"); } catch { /* sin almacenamiento */ }
    const ids = missing.split(",").filter((id) => !tried.includes(id));
    if (!ids.length) return;
    try { sessionStorage.setItem("crs-list-filled-v2", JSON.stringify([...tried, ...ids])); } catch { /* sin almacenamiento */ }
    // Sin cancelar al cambiar la lista: cada producto completado cambia «missing» y cortaría el resto.
    void (async () => {
      setFilling((f) => new Set([...f, ...ids]));
      for (const id of ids) {
        try { await fapi("list/update", { id, fill: true }); refreshFinance(); } catch { /* se queda como estaba */ }
        setFilling((f) => { const n = new Set(f); n.delete(id); return n; });
      }
    })();
  }, [missing]);
  if (error && !data) return <ErrorNote>{error}</ErrorNote>;

  const add = async () => {
    const link = url.trim();
    if (!link) { setErr("Pega el enlace del producto"); return; }
    setAdding(true); setErr(null);
    try {
      const res = await fapi<{ item: ListItem; read: boolean }>("list/add", { url: link });
      setUrl("");
      refreshFinance();
      if (!res.read) setNote(`${res.item.store ?? "La tienda"} no deja leer la página: he sacado el nombre del enlace. Tócalo para poner el precio o la foto.`);
    } catch (e) { setErr(errorText(e)); }
    setAdding(false);
  };
  const items = data?.items ?? [];
  const open = items.find((i) => i.id === openId) ?? null;

  return (
    <div className="pb-6">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <input value={url} onChange={(e) => { setUrl(e.target.value); setErr(null); }} inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false}
          placeholder="Pega el enlace de un producto" aria-label="Enlace del producto"
          className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-3 text-base text-slate-900 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100" />
        <button type="submit" disabled={adding} aria-label="Añadir a la lista"
          className="flex h-[50px] w-[50px] shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white active:bg-blue-700 disabled:opacity-60">
          {adding ? <Loader2 className="h-5 w-5 animate-spin" /> : <Plus className="h-5 w-5" />}
        </button>
      </form>
      {err && <p className="mt-2 text-sm text-red-600">{err}</p>}
      {note && <p className="mt-2 text-sm text-amber-700">{note}</p>}

      {!data ? (
        <div className="mt-4"><SkeletonList rows={4} /></div>
      ) : (
        <>
          {items.length > 0 && (
            <p className="mt-5 text-sm text-slate-500">
              {items.length === 1 ? "1 producto" : `${items.length} productos`}
              {data.total > 0 && <> · <span className="amount tabular-nums">{eur(data.total, 2)}</span> en total</>}
            </p>
          )}
          <ul className="mt-1 divide-y divide-slate-100">
            {adding && (
              <li className="flex items-center gap-3 py-3">
                <span className="h-16 w-16 shrink-0 animate-pulse rounded-xl bg-slate-100" />
                <span className="min-w-0 flex-1 text-sm text-slate-500">Leyendo el producto…</span>
              </li>
            )}
            {items.map((i) => (
              <li key={i.id}>
                <button type="button" onClick={() => setOpenId(i.id)} className="flex w-full items-center gap-3 py-3 text-left active:bg-slate-50">
                  <Photo src={i.imageUrl} />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-[15px] font-medium leading-snug text-slate-900">{i.title}</span>
                    {i.store && <span className="mt-0.5 block truncate text-xs text-slate-500">{i.store}</span>}
                    {filling.has(i.id) && <span className="mt-0.5 flex items-center gap-1 text-xs text-blue-600"><Loader2 className="h-3 w-3 animate-spin" />Completando la foto y el precio…</span>}
                  </span>
                  <span className={`amount shrink-0 text-[15px] font-semibold tabular-nums ${i.price == null ? "text-slate-300" : "text-slate-900"}`}>{price(i) ?? "—"}</span>
                </button>
              </li>
            ))}
          </ul>
          {!items.length && !adding && (
            <p className="mt-10 px-6 text-center text-sm text-slate-500">Pega arriba el enlace de algo que quieras comprar: saco su foto, su precio, el nombre y la tienda.</p>
          )}
        </>
      )}
      <ItemSheet item={open} onClose={() => setOpenId(null)} />
    </div>
  );
}

/** Un producto: foto, nombre, tienda y precio (se corrigen tocándolos), abrir en la tienda, volver a leer y quitar. */
function ItemSheet({ item, onClose }: { item: ListItem | null; onClose: () => void }) {
  const [edit, setEdit] = useState<null | "title" | "store" | "price">(null);
  const [busy, setBusy] = useState<null | "reread" | "delete">(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { setEdit(null); setBusy(null); setErr(null); setConfirm(false); }, [item?.id]);

  const save = async (patch: Record<string, unknown>) => {
    if (!item) return;
    setErr(null);
    try { await fapi("list/update", { id: item.id, ...patch }); refreshFinance(); } catch (e) { setErr(errorText(e)); }
  };
  const reread = async () => {
    if (!item) return;
    setBusy("reread"); setErr(null);
    try { await fapi("list/update", { id: item.id, reread: true }); refreshFinance(); } catch (e) { setErr(errorText(e)); }
    setBusy(null);
  };
  const remove = async () => {
    if (!item) return;
    setBusy("delete");
    try { await fapi("list/delete", { id: item.id }); refreshFinance(); onClose(); } catch (e) { setErr(errorText(e)); setBusy(null); }
  };
  const row = "flex w-full items-center gap-3 py-3.5 text-left active:bg-slate-50";

  return (
    <>
      <BottomSheet open={!!item && !edit} onClose={onClose} title={item?.title ?? "Producto"} subtitle={item?.store ?? undefined} tall>
        {item && (
          <div className="overflow-y-auto px-5 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <Photo src={item.imageUrl} big />
            <ul className="mt-3 divide-y divide-slate-100 border-y border-slate-100">
              <li><button type="button" onClick={() => setEdit("title")} className={row}>
                <span className="w-16 shrink-0 text-xs text-slate-400">Nombre</span>
                <span className="min-w-0 flex-1 text-[15px] text-slate-900">{item.title}</span>
              </button></li>
              <li><button type="button" onClick={() => setEdit("store")} className={row}>
                <span className="w-16 shrink-0 text-xs text-slate-400">Tienda</span>
                <span className={`min-w-0 flex-1 text-[15px] ${item.store ? "text-slate-900" : "text-slate-400"}`}>{item.store ?? "Sin tienda"}</span>
              </button></li>
              <li><button type="button" onClick={() => setEdit("price")} className={row}>
                <span className="w-16 shrink-0 text-xs text-slate-400">Precio</span>
                <span className={`amount min-w-0 flex-1 text-[15px] tabular-nums ${item.price == null ? "text-slate-400" : "text-slate-900"}`}>{price(item) ?? "Sin precio"}</span>
              </button></li>
            </ul>
            {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
            {item.readLog && (!item.imageUrl || item.price == null) && (
              <p className="mt-3 text-xs leading-relaxed text-slate-400">
                Última lectura ({new Date(item.readLog.at).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}):{" "}
                {item.readLog.tries.map((t) => `${t.via}: ${t.result}`).join(" · ")}
              </p>
            )}
            <a href={item.url} target="_blank" rel="noopener noreferrer" className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-3 text-sm font-semibold text-white active:bg-blue-700">
              <ExternalLink className="h-4 w-4" />Abrir en {item.store ?? "la tienda"}
            </a>
            <button type="button" disabled={!!busy} onClick={() => void reread()} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-slate-100 py-3 text-sm font-semibold text-slate-700 active:bg-slate-200 disabled:opacity-60">
              {busy === "reread" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}Volver a leer el enlace
            </button>
            <button type="button" disabled={!!busy} onClick={() => (confirm ? void remove() : setConfirm(true))}
              className={`mt-3 flex w-full items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold disabled:opacity-60 ${confirm ? "bg-red-600 text-white" : "text-red-600 active:bg-red-50"}`}>
              <Trash2 className="h-4 w-4" />{confirm ? "Sí, quitarlo de la lista" : "Quitar de la lista"}
            </button>
          </div>
        )}
      </BottomSheet>
      {item && (
        <>
          <TextSheet open={edit === "title"} onClose={() => setEdit(null)} title="Nombre" initial={item.title} placeholder="Nombre del producto"
            onSave={(v) => { if (v.trim() && v.trim() !== item.title) void save({ title: v.trim() }); }} />
          <TextSheet open={edit === "store"} onClose={() => setEdit(null)} title="Tienda" initial={item.store ?? ""} placeholder="Dónde lo quieres comprar"
            onSave={(v) => { if (v.trim() !== (item.store ?? "")) void save({ store: v.trim() || null }); }} />
          <TextSheet open={edit === "price"} onClose={() => setEdit(null)} title="Precio" initial={item.price == null ? "" : String(item.price).replace(".", ",")} placeholder="0,00"
            onSave={(v) => {
              const t = v.trim().replace(/\s|€/g, "");
              const n = t ? Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t) : null;
              if (n === null || (Number.isFinite(n) && n >= 0)) void save({ price: n === null ? null : Math.round(n * 100) / 100 });
              else setErr("Precio no válido");
            }} />
        </>
      )}
    </>
  );
}
