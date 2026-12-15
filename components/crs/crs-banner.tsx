"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CreditCard, Loader2, Sparkles } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { crsReady, goToPayment, refreshCrs, useCrsWallet, type CrsWalletData } from "./use-crs-wallet";

const eur = (n: number) => n.toLocaleString("es-ES", { style: "currency", currency: "EUR" });

/** The simple modal: what the monthly subscription is, and pay it with a card (Stripe's page). */
export function CrsPayDialog({ open, onOpenChange, data }: { open: boolean; onOpenChange: (open: boolean) => void; data: CrsWalletData | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const w = data?.wallet;
  const price = w?.priceEur ?? 5, crs = w?.monthlyCrs ?? 500;
  // With the subscription on but no balance left, it is a one-off top-up of the same amount.
  const topUp = w?.status === "activa";
  async function pay() {
    setBusy(true); setError(null);
    const problem = await goToPayment(false, topUp);
    if (problem) { setError(problem); setBusy(false); }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Sparkles className="size-5 text-[#0A58FF]" />{topUp ? "Recarga el asistente" : "Activa el asistente"}</DialogTitle>
          <DialogDescription>Para {data?.workspace.name ?? "tu negocio"}: preguntas sobre tus facturas, compras y costes, cuando quieras.</DialogDescription>
        </DialogHeader>
        <div className="rounded-2xl bg-[#0f172a] px-5 py-4 text-white">
          <p className="text-3xl font-semibold">{eur(price)}{!topUp && <span className="text-base font-normal text-slate-300"> / mes</span>}</p>
          <p className="mt-1 text-sm text-slate-300">{topUp
            ? `${crs.toLocaleString("es-ES")} CRS más, una sola vez. Tu cuota mensual sigue igual.`
            : `${crs.toLocaleString("es-ES")} CRS cada mes para el asistente. Se renueva sola y la puedes cancelar cuando quieras.`}</p>
        </div>
        {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        {data && !data.canPay
          ? <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">La cuota la paga quien lleva el negocio: pídeselo al propietario.</p>
          : <button type="button" onClick={() => void pay()} disabled={busy || (data ? !data.cardReady : false)}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#0A58FF] text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
              {busy ? <Loader2 className="size-4 animate-spin" /> : <CreditCard className="size-4" />}
              {data && !data.cardReady ? "El pago con tarjeta aún no está configurado" : `Pagar ${eur(price)} con tarjeta`}
            </button>}
        <p className="text-center text-xs text-slate-400">Pago seguro con Stripe. Al terminar vuelves aquí y el asistente queda activo.</p>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The notice that the assistant is paused until the business pays its monthly subscription (or tops up): on «Inicio»
 * and in the assistant. Back from Stripe it waits for the payment to arrive and then disappears.
 */
export function CrsBanner({ compact = false, className }: { compact?: boolean; className?: string }) {
  const { data, load } = useCrsWallet();
  const [open, setOpen] = useState(false);
  const params = useSearchParams();
  const router = useRouter();
  const paid = params?.get("crs") === "pagado";
  const [waiting, setWaiting] = useState(paid);

  // Back from Stripe: the webhook activates the subscription in a few seconds.
  useEffect(() => {
    if (!paid) return;
    let tries = 0;
    const timer = setInterval(async () => {
      tries++;
      const d = await load();
      if (crsReady(d ?? null) || tries > 20) { clearInterval(timer); setWaiting(false); refreshCrs(); router.replace(window.location.pathname); }
    }, 3000);
    return () => clearInterval(timer);
  }, [paid, load, router]);

  if (waiting) return <div className={cn("flex items-center gap-2 rounded-xl bg-[#EDF3FF] px-4 py-3 text-sm text-[#0A58FF]", className)}>
    <Loader2 className="size-4 animate-spin" />Pago recibido. Activando el asistente…</div>;
  if (!data || crsReady(data)) return null;
  const w = data.wallet;
  const text = w.status === "activa" ? "Se ha gastado el saldo de CRS de este mes."
    : w.status === "vencida" ? "La cuota del asistente ha vencido."
    : "El asistente necesita la cuota mensual.";

  return <>
    <div className={cn("flex flex-wrap items-center gap-3 rounded-xl border border-[#0A58FF]/20 bg-[#EDF3FF] px-4 py-3", className)}>
      <Sparkles className="size-5 shrink-0 text-[#0A58FF]" />
      <p className="min-w-0 flex-1 text-sm text-slate-800">
        <b className="font-semibold">{text}</b>
        {!compact && ` Actívala por ${eur(w.priceEur)} al mes (${w.monthlyCrs.toLocaleString("es-ES")} CRS) para seguir preguntando.`}
      </p>
      <button type="button" onClick={() => setOpen(true)} className="h-9 shrink-0 rounded-xl bg-[#0A58FF] px-3.5 text-sm font-semibold text-white hover:bg-blue-700">
        {w.status === "activa" ? "Recargar" : "Activar"}
      </button>
    </div>
    <CrsPayDialog open={open} onOpenChange={setOpen} data={data} />
  </>;
}
