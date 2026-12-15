"use client";

import { useCallback, useEffect, useState } from "react";

export type CrsWallet = {
  status: "activa" | "pendiente" | "vencida" | "cancelada"; provider: string | null; priceEur: number; monthlyCrs: number; autoRenew: boolean;
  periodEnd: string | null; balance: number; averageMessage: number | null; movements: { id: string; delta: number; kind: string; note: string | null; at: string }[];
};
export type CrsWalletData = { workspace: { id: string; name: string }; wallet: CrsWallet; admin: boolean; canPay: boolean; cardReady: boolean };

const EVENT = "crs:refresh";
/** Tell every CRS view (banner, chat, panel) to read the balance again. */
export const refreshCrs = () => window.dispatchEvent(new Event(EVENT));
/** Whether the assistant can answer: an active subscription with balance left. */
export const crsReady = (d: CrsWalletData | null) => !d || (d.wallet.status === "activa" && d.wallet.balance > 0);

/** The active business's CRS subscription and balance, shared by the banner, the chat and the coin panel. */
export function useCrsWallet(enabled = true) {
  const [data, setData] = useState<CrsWalletData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/crs/wallet", { cache: "no-store" }).catch(() => null);
    const json = await r?.json().catch(() => null);
    if (!r?.ok || !json) { setError(json?.error ?? "No se pudo leer el saldo"); return null; }
    setData(json); setError(null);
    return json as CrsWalletData;
  }, []);
  useEffect(() => {
    if (!enabled) return;
    void load();
    const on = () => { void load(); };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, [enabled, load]);
  return { data, error, load };
}

/** Opens Stripe's payment page (the subscription, a one-off top-up, or the page to manage the card) for the active business. */
export async function goToPayment(manage = false, topUp = false): Promise<string | null> {
  const r = await fetch("/api/crs/checkout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ gestionar: manage, recarga: topUp }) });
  const json = await r.json().catch(() => null);
  if (!r.ok || !json?.url) return json?.error ?? "No se pudo abrir la página de pago.";
  window.location.href = json.url;
  return null;
}
