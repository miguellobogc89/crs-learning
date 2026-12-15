// components/app/crs-coin-button.tsx

"use client";

import { useState } from "react";
import Image from "next/image";
import { CreditCard, ExternalLink, MessageSquare, Wallet } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

/**
 * Moneda CRS (token del ecosistema Crussader): el icono de la barra superior abre el panel derecho con el saldo, la
 * recarga y lo que cuesta usar el asistente. De momento es solo la interfaz (en pruebas): el saldo, los pagos con
 * tarjeta y los de la wallet todavía no están conectados.
 */
const CONTRACT = "0x11FFEC67EDAdb77A70429741f688f0aCb2E83a83";
const NETWORK = "Base Sepolia (red de pruebas)";
const EXPLORER = `https://sepolia.basescan.org/token/${CONTRACT}`;
/** Cambio interno provisional, para enseñar los precios en euros mientras no se decide: 1 CRS = 0,01 €. */
const EUR_PER_CRS = 0.01;
const PER_MESSAGE = 10;
const PACKS = [500, 2000, 5000];

const crs = (n: number) => `${n.toLocaleString("es-ES")} CRS`;
const eur = (n: number) => n.toLocaleString("es-ES", { style: "currency", currency: "EUR" });

function CoinMark({ className }: { className?: string }) {
  return <span className={cn("flex items-center justify-center rounded-full border-[1.5px] border-current", className)}>
    <Image src="/logo/logo.png" alt="" width={16} height={16} className="size-[55%] object-contain" />
  </span>;
}

export function CrsCoinButton() {
  const [pack, setPack] = useState(PACKS[1]);
  const [method, setMethod] = useState<"tarjeta" | "wallet">("tarjeta");
  const balance = 0;

  return (
    <Sheet>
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
          <SheetDescription>La moneda de Crussader para pagar lo que usas en las apps.</SheetDescription>
        </SheetHeader>

        <div className="space-y-5 px-5 py-5">
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">En pruebas: el saldo y los pagos todavía no están conectados.</p>

          {/* Saldo */}
          <section className="rounded-2xl bg-[#0f172a] px-5 py-4 text-white">
            <p className="text-xs text-slate-300">Saldo disponible</p>
            <p className="mt-1 text-3xl font-semibold tabular-nums">{crs(balance)}</p>
            <p className="mt-1 text-xs text-slate-400">≈ {eur(balance * EUR_PER_CRS)} · {Math.floor(balance / PER_MESSAGE)} mensajes del asistente</p>
          </section>

          {/* Recarga */}
          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">Recargar</h3>
            <div className="grid grid-cols-3 gap-2">
              {PACKS.map(p => <button key={p} type="button" onClick={() => setPack(p)}
                className={cn("rounded-xl border px-2 py-3 text-center", pack === p ? "border-[#0A58FF] bg-[#EDF3FF]" : "border-slate-200 hover:border-slate-300")}>
                <span className="block text-sm font-semibold text-slate-900">{crs(p)}</span>
                <span className="block text-xs text-slate-500">{eur(p * EUR_PER_CRS)}</span>
              </button>)}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {([["tarjeta", CreditCard, "Tarjeta", "Pago en euros"], ["wallet", Wallet, "Wallet", "Envía CRS desde MetaMask"]] as const).map(([k, Icon, label, hint]) =>
                <button key={k} type="button" onClick={() => setMethod(k)}
                  className={cn("flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left", method === k ? "border-[#0A58FF] bg-[#EDF3FF]" : "border-slate-200 hover:border-slate-300")}>
                  <Icon className="size-4 shrink-0 text-slate-600" />
                  <span className="min-w-0"><span className="block text-sm font-medium text-slate-900">{label}</span><span className="block truncate text-[11px] text-slate-500">{hint}</span></span>
                </button>)}
            </div>
            {method === "wallet" && <div className="space-y-1.5 rounded-xl border border-slate-200 px-3 py-2.5 text-xs text-slate-600">
              <p>Envía <b className="text-slate-900">{crs(pack)}</b> a la cuenta de Crussader en {NETWORK}. Cuando llegue el pago se suma a tu saldo.</p>
              <p className="break-all font-mono text-[11px] text-slate-500">Contrato CRS: {CONTRACT}</p>
              <a href={EXPLORER} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-[#0A58FF] hover:underline">Ver la moneda en BaseScan<ExternalLink className="size-3" /></a>
            </div>}
            <button type="button" disabled
              className="flex h-11 w-full items-center justify-center rounded-xl bg-[#0A58FF] text-sm font-semibold text-white disabled:opacity-50">
              {method === "tarjeta" ? `Pagar ${eur(pack * EUR_PER_CRS)}` : `Ya he enviado ${crs(pack)}`}
            </button>
          </section>

          {/* Consumo */}
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">Qué cuesta</h3>
            <div className="flex items-center gap-3 rounded-xl border border-slate-200 px-3 py-2.5">
              <MessageSquare className="size-4 text-slate-500" />
              <span className="flex-1 text-sm text-slate-700">Cada mensaje del asistente</span>
              <span className="text-sm font-semibold tabular-nums text-slate-900">{crs(PER_MESSAGE)}</span>
            </div>
          </section>

          {/* Movimientos */}
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">Movimientos</h3>
            <p className="rounded-xl border border-dashed border-slate-200 px-3 py-6 text-center text-xs text-slate-500">Aquí saldrán tus recargas y lo que gastes.</p>
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
