// components/app/crs-coin-button.tsx

"use client";

import { useState } from "react";
import Image from "next/image";
import { CalendarClock, CreditCard, ExternalLink, Loader2, MessageSquare, Wallet } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { CrsPayDialog } from "@/components/crs/crs-banner";
import { goToPayment, refreshCrs, useCrsWallet, type CrsWallet } from "@/components/crs/use-crs-wallet";

/**
 * Moneda CRS (token del ecosistema Crussader): el icono de la barra superior abre el panel derecho con la cuota
 * mensual del negocio, el saldo, la recarga y lo que cuesta usar el asistente. El saldo y la cuota son reales
 * (lib/crs/wallet.ts); los pagos con tarjeta y con la wallet todavía no están conectados: mientras tanto, el
 * administrador activa la cuota y suma CRS a mano desde aquí.
 */
const STATUS: Record<CrsWallet["status"], { label: string; className: string }> = {
  activa: { label: "Activa", className: "bg-emerald-50 text-emerald-700" },
  pendiente: { label: "Sin activar", className: "bg-slate-100 text-slate-600" },
  vencida: { label: "Vencida", className: "bg-rose-50 text-rose-700" },
  cancelada: { label: "Cancelada", className: "bg-slate-100 text-slate-600" },
};
const date = (iso: string) => new Date(iso).toLocaleDateString("es-ES", { day: "numeric", month: "long" });
const when = (iso: string) => new Date(iso).toLocaleString("es-ES", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
const CONTRACT = "0x11FFEC67EDAdb77A70429741f688f0aCb2E83a83";
const NETWORK = "Base Sepolia (red de pruebas)";
const EXPLORER = `https://sepolia.basescan.org/token/${CONTRACT}`;
/** Cambio interno provisional, para enseñar los precios en euros mientras no se decide: 1 CRS = 0,01 €. */
const EUR_PER_CRS = 0.01;

const crs = (n: number) => `${n.toLocaleString("es-ES")} CRS`;
const eur = (n: number) => n.toLocaleString("es-ES", { style: "currency", currency: "EUR" });

function CoinMark({ className }: { className?: string }) {
  return <span className={cn("flex items-center justify-center rounded-full border-[1.5px] border-current", className)}>
    <Image src="/logo/logo.png" alt="" width={16} height={16} className="size-[55%] object-contain" />
  </span>;
}

export function CrsCoinButton() {
  const [open, setOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const { data, error: loadError, load } = useCrsWallet(open);
  const [busy, setBusy] = useState(false);
  const [actionError, setError] = useState<string | null>(null);
  const error = actionError ?? loadError;
  const [amount, setAmount] = useState("");

  async function admin(body: Record<string, unknown>) {
    setBusy(true);
    try {
      const r = await fetch("/api/crs/wallet", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = await r.json().catch(() => null);
      if (!r.ok) setError(json?.error ?? "No se pudo hacer");
      else { await load(); refreshCrs(); setAmount(""); }
    } finally { setBusy(false); }
  }

  const wallet = data?.wallet;
  const balance = wallet?.balance ?? 0;
  const average = wallet?.averageMessage ?? null;

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button
          type="button"
          aria-label="Moneda CRS: saldo y recarga"
          title="Saldo CRS"
          className="flex size-control-lg items-center justify-center rounded-xl border border-[#e5eaf5] bg-white text-[#0f172a] shadow-[0_2px_5px_rgba(30,64,175,0.05)] transition-colors hover:border-[#2563eb]"
        >
          <CoinMark className="size-7" />
        </button>
      </SheetTrigger>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto p-0 sm:max-w-md">
        <SheetHeader className="border-b border-slate-100 px-5 py-4">
          <SheetTitle className="flex items-center gap-2 text-base"><CoinMark className="size-6 text-[#0f172a]" />Tu saldo CRS</SheetTitle>
          <SheetDescription>La moneda de Crussader para pagar lo que usas en las apps.{data ? ` Saldo de ${data.workspace.name}.` : ""}</SheetDescription>
        </SheetHeader>

        <div className="space-y-5 px-5 py-5">
          {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
          {!data && !error && <p className="flex items-center gap-2 text-xs text-slate-500"><Loader2 className="size-3.5 animate-spin" />Leyendo el saldo…</p>}

          {/* Cuota mensual del negocio */}
          {wallet && <section className="space-y-2 rounded-2xl border border-slate-200 px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-sm font-semibold text-slate-900"><CalendarClock className="size-4 text-slate-500" />Cuota mensual</p>
              <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", STATUS[wallet.status].className)}>{STATUS[wallet.status].label}</span>
            </div>
            <p className="text-xs text-slate-600">
              {eur(wallet.priceEur)} al mes para <b className="font-medium text-slate-800">{data?.workspace.name}</b>: {crs(wallet.monthlyCrs)} cada mes para el asistente.
              {wallet.status === "activa" && wallet.periodEnd && <> {wallet.autoRenew ? "Se renueva" : "Vence"} el {date(wallet.periodEnd)}.</>}
              {wallet.status !== "activa" && " Sin cuota activa, el asistente no responde; el resto de la app funciona igual."}
            </p>

            {data?.admin && <div className="flex flex-wrap gap-2 border-t border-dashed border-slate-200 pt-2">
              <span className="w-full text-[11px] font-medium uppercase tracking-wide text-slate-400">Solo tú · a mano</span>
              {wallet.status !== "activa"
                ? <button type="button" disabled={busy} onClick={() => void admin({ action: "activar" })} className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">Activar cuota (+{crs(wallet.monthlyCrs)})</button>
                : <button type="button" disabled={busy} onClick={() => void admin({ action: "cancelar" })} className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cancelar cuota</button>}
              <span className="flex items-center gap-1">
                <input value={amount} onChange={e => setAmount(e.target.value)} inputMode="numeric" placeholder="± CRS" className="h-7 w-20 rounded-lg border border-slate-200 px-2 text-base sm:text-xs" />
                <button type="button" disabled={busy || !Number(amount)} onClick={() => void admin({ action: "ajustar", amount: Math.trunc(Number(amount)) })} className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">Sumar/restar</button>
              </span>
            </div>}
          </section>}

          {/* Saldo */}
          <section className="rounded-2xl bg-[#0f172a] px-5 py-4 text-white">
            <p className="text-xs text-slate-300">Saldo disponible</p>
            <p className="mt-1 text-3xl font-semibold tabular-nums">{crs(balance)}</p>
            <p className="mt-1 text-xs text-slate-400">≈ {eur(balance * EUR_PER_CRS)}{average ? ` · unos ${Math.floor(Math.max(balance, 0) / average)} mensajes del asistente` : ""}</p>
          </section>

          {/* Recarga */}
          {wallet && <section className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">{wallet.status === "activa" ? "Recargar" : "Activar el asistente"}</h3>
            <button type="button" onClick={() => setPayOpen(true)}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0A58FF] text-sm font-semibold text-white hover:bg-blue-700">
              <CreditCard className="size-4" />
              {wallet.status === "activa" ? `${crs(wallet.monthlyCrs)} más por ${eur(wallet.priceEur)}` : `Cuota de ${eur(wallet.priceEur)}/mes · ${crs(wallet.monthlyCrs)}`}
            </button>
            {wallet.provider === "stripe" && data?.canPay && <button type="button" onClick={() => void goToPayment(true)} className="w-full text-center text-xs font-medium text-[#0A58FF] hover:underline">Cambiar la tarjeta o darse de baja</button>}
            <details className="rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-600">
              <summary className="flex cursor-pointer items-center gap-2 font-medium text-slate-700"><Wallet className="size-3.5" />Pagar con CRS desde tu wallet (próximamente)</summary>
              <p className="mt-1.5">Enviarás CRS a la cuenta de Crussader en {NETWORK} y se sumarán a tu saldo.</p>
              <p className="mt-1 break-all font-mono text-[11px] text-slate-500">Contrato CRS: {CONTRACT}</p>
              <a href={EXPLORER} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 font-medium text-[#0A58FF] hover:underline">Ver la moneda en BaseScan<ExternalLink className="size-3" /></a>
            </details>
          </section>}

          {/* Consumo */}
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">Qué cuesta</h3>
            <div className="flex items-center gap-3 rounded-xl border border-slate-200 px-3 py-2.5">
              <MessageSquare className="size-4 text-slate-500" />
              <span className="flex-1 text-sm text-slate-700">Cada mensaje del asistente<span className="block text-[11px] text-slate-500">Según lo que gasta en IA: una pregunta larga o con muchos datos cuesta más.</span></span>
              <span className="text-sm font-semibold tabular-nums text-slate-900">{average ? `≈ ${crs(average)}` : "—"}</span>
            </div>
          </section>

          {/* Movimientos */}
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">Movimientos</h3>
            {wallet?.movements.length
              ? <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">{wallet.movements.map(m => <li key={m.id} className="flex items-center gap-3 px-3 py-2">
                  <span className="min-w-0 flex-1"><span className="block truncate text-xs text-slate-800">{m.kind === "mensaje" ? `Mensaje: ${m.note ?? ""}` : m.note ?? m.kind}</span><span className="block text-[11px] text-slate-400">{when(m.at)}</span></span>
                  <span className={cn("text-xs font-semibold tabular-nums", m.delta > 0 ? "text-emerald-700" : "text-slate-700")}>{m.delta > 0 ? "+" : ""}{m.delta.toLocaleString("es-ES")}</span>
                </li>)}</ul>
              : <p className="rounded-xl border border-dashed border-slate-200 px-3 py-6 text-center text-xs text-slate-500">Aquí saldrán la cuota, las recargas y lo que gastes.</p>}
          </section>
        </div>
      </SheetContent>
      <CrsPayDialog open={payOpen} onOpenChange={setPayOpen} data={data} />
    </Sheet>
  );
}
