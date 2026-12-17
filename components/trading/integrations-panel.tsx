"use client";
// Conexiones: catálogo de brókeres y conexiones del usuario. Todo lo que se pinta sale del módulo
// central (/api/brokers): proveedores, capacidades, entornos, permisos y estado. Aquí no hay lógica
// de ningún bróker concreto. Las credenciales se envían una vez y no vuelven nunca al navegador.
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, ChevronRight, ClipboardList, Loader2, MoreHorizontal, RefreshCw } from "lucide-react";
import type { ConnectionView, ProviderView } from "@/lib/brokers/gateway";
import type { BrokerEnvironment, BrokerPermission, OrderStatus } from "@/lib/brokers/types";
import { api, errorText, field, ghost, panel, primary, th } from "./format";
import { refreshTrading } from "./navigation";
import { AccountModal } from "./integrations-account";
import { ErrorNote, LoadingCard, Modal, Pill, Segmented } from "./ui";

type Data = { providers: ProviderView[]; connections: ConnectionView[]; realEnabled: boolean; canManage: boolean };
type LogItem = {
  id: string;
  provider: string;
  environment: string;
  actor: string;
  reference: string | null;
  symbol: string;
  side: string;
  type: string;
  quantity: number;
  status: OrderStatus;
  orderId: string | null;
  error: string | null;
  createdAt: string;
};

async function brokerApi<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/brokers/${path}`, {
    method: body === undefined ? "GET" : "POST",
    cache: "no-store",
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "No se pudo completar la operación");
  return data as T;
}

const CAPABILITY: Record<string, string> = {
  accounts: "Saldos",
  positions: "Posiciones",
  orders: "Órdenes abiertas",
  executions: "Historial",
  instruments: "Instrumentos",
  place_order: "Enviar órdenes",
  order_status: "Estado de órdenes",
  cancel_order: "Cancelar órdenes",
};
const ORDER_TYPE: Record<string, string> = { market: "a mercado", limit: "limitada", stop: "stop", stop_limit: "stop limitada" };
const PERMISSION: { key: BrokerPermission; label: string; text: string }[] = [
  { key: "read", label: "Leer", text: "Saldos, posiciones, órdenes e historial." },
  { key: "trade", label: "Operar", text: "Enviar y cancelar las órdenes que tú pidas." },
  { key: "auto", label: "Automático", text: "Que los automatismos de CRS (guardián del stop, modo automático) operen por ti." },
];
const ORDER_STATUS: Record<OrderStatus, string> = {
  pending_submit: "enviando",
  open: "abierta",
  partially_filled: "ejecutada en parte",
  filled: "ejecutada",
  cancelled: "cancelada",
  rejected: "rechazada",
  expired: "caducada",
  unknown: "sin confirmar",
};
const envLabel = (e: string) => (e === "real" ? "Real" : "Demo");
const when = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" }).format(new Date(iso)) : "—";

function Logo({ p, size = "h-10 w-10" }: { p: { logo: string | null; name: string }; size?: string }) {
  return (
    <span className={`flex ${size} shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-100 bg-white`}>
      {p.logo ? (
        // eslint-disable-next-line @next/next/no-img-element -- logotipos externos pequeños
        <img src={p.logo} alt="" className="h-6 w-6 object-contain" />
      ) : (
        <span className="text-xs font-bold text-slate-500">{p.name.slice(0, 2).toUpperCase()}</span>
      )}
    </span>
  );
}

export function IntegrationsPanel() {
  const [data, setData] = useState<Data | null>(null);
  const [log, setLog] = useState<LogItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState<ProviderView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [viewing, setViewing] = useState<{ c: ConnectionView; p: ProviderView } | null>(null);
  const [copies, setCopies] = useState<string | null>(null);
  const [view, setView] = useState<"cuentas" | "historial">("cuentas");
  useEffect(() => {
    api<{ mirrors: { name: string; mode: string; active: boolean; leverage: number | null }[]; shortAgents: string[] }>("mirror")
      .then((m) => {
        const list = m.mirrors.filter((x) => x.active && x.mode === "real" && x.leverage !== null).map((x) => `${x.name}${x.leverage && x.leverage > 1 ? ` x${x.leverage}` : ""}`);
        setCopies(list.length ? list.join(", ") : null);
      })
      .catch(() => setCopies(null));
  }, []);

  const load = useCallback(async () => {
    try {
      const [d, l] = await Promise.all([brokerApi<Data>("integrations"), brokerApi<{ items: LogItem[] }>("log?limit=20")]);
      setData(d);
      setLog(l.items);
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (key: string, path: string, body: unknown, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(key);
    setError(null);
    try {
      await brokerApi(path, body);
      await load();
      refreshTrading();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  if (!data) return error ? <ErrorNote>{error}</ErrorNote> : <LoadingCard />;
  const connectionsByProvider = new Map<string, ConnectionView[]>();
  for (const connection of data.connections) {
    if (connection.status === "disconnected") continue;
    const existing = connectionsByProvider.get(connection.provider) ?? [];
    connectionsByProvider.set(connection.provider, [...existing, connection]);
  }
  // Arriba, las cuentas conectadas; debajo, lo que se puede conectar: cripto (con comisiones) y bolsa.
  const hero = data.connections
    .filter((c) => c.status !== "disconnected")
    .map((c) => ({ c, p: data.providers.find((p) => p.id === c.provider) }))
    .filter((x): x is { c: ConnectionView; p: ProviderView } => !!x.p);
  const connected = new Set(hero.map((x) => x.p.id));
  const isStock = (p: ProviderView) => !p.markets.includes("crypto");
  const crypto = data.providers.filter((p) => p.availability === "available" && !connected.has(p.id) && !isStock(p)).sort((a, b) => (a.fees?.taker ?? 9) - (b.fees?.taker ?? 9));
  const stocks = data.providers.filter((p) => isStock(p) && !connected.has(p.id));
  const maxFee = Math.max(0.01, ...crypto.map((p) => p.fees?.taker ?? 0));

  return (
    <div className="space-y-6">
      {error && <ErrorNote>{error}</ErrorNote>}

      <Segmented
        label="Sección de Conexiones"
        value={view}
        onChange={setView}
        options={[
          { value: "cuentas", label: "Cuentas" },
          { value: "historial", label: `Historial de órdenes${log?.length ? ` (${log.length})` : ""}` },
        ]}
      />

      {view === "cuentas" && (<>
      {/* Cuentas conectadas: una franja por cuenta (verde si va bien; ámbar con un solo aviso claro si falla). */}
      {hero.map(({ c, p }) => (
        <ConnectedHero
          key={c.id}
          c={c}
          p={p}
          copying={c.provider === "kraken" && c.environment === "real" ? copies : c.usedByTrading ? "Tu cartera de Trading" : null}
          canManage={data.canManage}
          busy={busy}
          canAddEnv={p.environments.some((e) => (e !== "real" || data.realEnabled) && !(connectionsByProvider.get(p.id) ?? []).some((x) => x.environment === e))}
          readOnly={!p.capabilities.includes("place_order")}
          onView={() => setViewing({ c, p })}
          onVerify={() => act(`verify:${c.id}`, "verify", { connectionId: c.id })}
          onAddEnv={() => setConnecting(p)}
          onDisconnect={() =>
            act(`disc:${c.id}`, "disconnect", { connectionId: c.id }, `¿Desconectar ${p.name} (${envLabel(c.environment)})? Se borran las claves guardadas; el historial de órdenes se conserva.`)
          }
          onPermissions={(perms) => act(`perm:${c.id}`, "permissions", { connectionId: c.id, permissions: perms })}
          onUseForTrading={(use) => act(`use:${c.id}`, "use-for-trading", { connectionId: use ? c.id : null })}
        />
      ))}

      <div className="flex flex-wrap items-start gap-x-14 gap-y-9">
        {crypto.length > 0 && (
          <section className="min-w-0 flex-[999_1_600px]">
            <div className="flex items-baseline justify-between pb-2.5 sm:pb-2">
              <h2 className="text-lg font-semibold tracking-tight text-slate-900">Cripto</h2>
              <span className="text-[13px] text-slate-500 sm:hidden">Comisión por operación</span>
            </div>
            {/* Móvil: filas que abren la conexión. */}
            <div className="sm:hidden">
              {crypto.map((p) => (
                <button key={p.id} type="button" onClick={() => setConnecting(p)} className="flex min-h-[60px] w-full items-center gap-3.5 border-t border-slate-200/70 text-left">
                  <Logo p={p} size="h-[34px] w-[34px]" />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-base font-semibold text-slate-900">{p.name}</span>
                    {feeNote(p) && <span className="text-[13px] text-slate-500">{feeNote(p)}</span>}
                  </span>
                  <span className="flex items-center gap-2 text-base font-semibold tabular-nums text-slate-900">
                    {p.fees ? feePct(p.fees.taker) : ""}
                    <ChevronRight className="h-[18px] w-[18px] text-slate-500" aria-hidden />
                  </span>
                </button>
              ))}
            </div>
            {/* Web: tabla con las comisiones. */}
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full min-w-[620px] border-separate border-spacing-0">
                <thead>
                  <tr>
                    <th scope="col" className="w-[34%] px-4 py-2.5 text-left text-[13px] font-medium text-slate-500">Exchange</th>
                    <th scope="col" className="w-[30%] px-4 py-2.5 text-left text-[13px] font-medium text-slate-500">Comisión al momento (copias)</th>
                    <th scope="col" className="w-[20%] px-4 py-2.5 text-left text-[13px] font-medium text-slate-500">Con orden en espera</th>
                    <th scope="col" className="w-[16%] px-4 py-2.5"><span className="sr-only">Acción</span></th>
                  </tr>
                </thead>
                <tbody>
                  {crypto.map((p) => (
                    <tr key={p.id}>
                      <th scope="row" className="border-t border-slate-200/70 px-4 py-3 text-left align-middle">
                        <div className="flex items-center gap-3.5">
                          <Logo p={p} size="h-9 w-9" />
                          <div className="flex flex-col gap-0.5">
                            <span className="text-[15px] font-semibold text-slate-900">{p.name}</span>
                            {feeNote(p) && <span className="text-[13px] font-normal text-slate-500">{feeNote(p)}</span>}
                          </div>
                        </div>
                      </th>
                      <td className="border-t border-slate-200/70 px-4 py-3 align-middle">
                        {p.fees ? (
                          <div className="flex items-center gap-3.5 whitespace-nowrap">
                            <span className="w-[62px] text-base font-semibold tabular-nums text-slate-900">{feePct(p.fees.taker)}</span>
                            <span aria-hidden className="h-2 rounded bg-blue-600" style={{ width: `${Math.max(8, Math.round((p.fees.taker / maxFee) * 110))}px` }} />
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap border-t border-slate-200/70 px-4 py-3 align-middle text-[15px] tabular-nums text-slate-600">
                        {p.fees && p.fees.maker !== p.fees.taker ? feePct(p.fees.maker) : "—"}
                      </td>
                      <td className="border-t border-slate-200/70 px-4 py-3 text-right align-middle">
                        <button type="button" onClick={() => setConnecting(p)} aria-label={`Conectar ${p.name}`} className="min-h-[44px] rounded-[10px] bg-blue-50 px-[18px] text-sm font-semibold text-blue-700 hover:bg-blue-100">
                          Conectar
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-1 pl-0 text-[13px] text-slate-500 sm:pl-4">La comisión puede bajar con más volumen y variar por región.</p>
          </section>
        )}
        {stocks.length > 0 && (
          <section className="min-w-0 flex-[1_1_330px]">
            <h2 className="pb-2.5 text-lg font-semibold tracking-tight text-slate-900 sm:pb-4">Bolsa</h2>
            {stocks.map((p) => {
              const ready = p.availability === "available";
              return (
                <div key={p.id} className="flex min-h-[60px] items-center gap-3.5 border-t border-slate-200/70 py-3">
                  <Logo p={p} size="h-9 w-9" />
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-[15px] font-semibold text-slate-900">{p.name}</span>
                    {p.description && <span className="line-clamp-1 text-[13px] text-slate-500">{p.description}</span>}
                  </div>
                  {ready ? (
                    <button type="button" onClick={() => setConnecting(p)} aria-label={`Conectar ${p.name}`} className="min-h-[44px] rounded-[10px] bg-blue-50 px-[18px] text-sm font-semibold text-blue-700 hover:bg-blue-100">
                      Conectar
                    </button>
                  ) : (
                    <span className="text-[13px] text-slate-500 sm:text-sm">Próximamente</span>
                  )}
                </div>
              );
            })}
          </section>
        )}
      </div>

      </>)}

      {view === "historial" && (
      <section className={`${panel} overflow-x-auto`}>
        <header className="border-b border-slate-100 px-5 py-4">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold text-slate-900">
            <ClipboardList className="h-5 w-5 text-blue-600" /> Registro de órdenes
          </h2>
          <p className="text-xs text-slate-500">Todo lo que se ha pedido a tus brókeres desde CRS, quién lo pidió y qué respondió el bróker.</p>
        </header>
        {!log?.length ? (
          <p className="px-5 py-6 text-sm text-slate-500">Aún no se ha enviado ninguna orden.</p>
        ) : (
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr>
                <th className={`${th} pl-5`}>Cuándo</th>
                <th className={th}>Bróker</th>
                <th className={th}>Orden</th>
                <th className={th}>Pedida por</th>
                <th className={th}>Estado</th>
                <th className={th}>Detalle</th>
              </tr>
            </thead>
            <tbody>
              {log.map((o) => (
                <tr key={o.id} className="border-t border-slate-100 align-top">
                  <td className="py-2.5 pl-5 pr-3 text-slate-600">{when(o.createdAt)}</td>
                  <td className="px-3 py-2.5">
                    {data.providers.find((p) => p.id === o.provider)?.name ?? o.provider} <span className="text-xs text-slate-500">· {envLabel(o.environment)}</span>
                  </td>
                  <td className="px-3 py-2.5">
                    <b className="font-medium text-slate-900">
                      {o.side === "sell" ? "Venta" : "Compra"} {o.quantity} {o.symbol}
                    </b>{" "}
                    <span className="text-xs text-slate-500">{ORDER_TYPE[o.type] ?? o.type}</span>
                  </td>
                  <td className="px-3 py-2.5 text-slate-600">{o.actor}</td>
                  <td className="px-3 py-2.5">
                    <Pill color={o.status === "filled" || o.status === "open" ? "emerald" : o.status === "rejected" || o.status === "unknown" ? "orange" : "slate"}>
                      {ORDER_STATUS[o.status] ?? o.status}
                    </Pill>
                  </td>
                  <td className="px-3 py-2.5 text-xs text-slate-500">
                    {o.orderId ? `orden ${o.orderId}` : ""}
                    {o.error && <div className="text-red-700">{o.error}</div>}
                    {o.reference && <div>{o.reference}</div>}
                    {(o.status === "unknown" || o.status === "open" || o.status === "partially_filled" || o.status === "pending_submit") && (
                      <button
                        type="button"
                        className="mt-1 font-semibold text-blue-700 hover:underline disabled:opacity-50"
                        disabled={!!busy}
                        onClick={() => act(`refresh:${o.id}`, "refresh-order", { requestId: o.id })}
                      >
                        {busy === `refresh:${o.id}` ? "Consultando…" : "Consultar estado en el bróker"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      )}

      {viewing && (
        <AccountModal
          c={viewing.c}
          provider={viewing.p}
          onClose={() => setViewing(null)}
          onChanged={() => {
            void load();
            refreshTrading();
          }}
        />
      )}
      {connecting && (
        <ConnectModal
          provider={connecting}
          taken={data.connections.filter((c) => c.provider === connecting.id && c.status !== "disconnected").map((c) => c.environment)}
          realEnabled={data.realEnabled}
          savedEnvironments={data.connections
            .filter((c) => c.provider === connecting.id && c.hasSavedCredentials)
            .map((c) => c.environment)}
          onStored={() => void load()}
          onClose={() => setConnecting(null)}
          onDone={async (created) => {
            const p = connecting;
            setConnecting(null);
            await load();
            refreshTrading();
            // Exchanges con efectivo en USDC: se abre la cuenta para ofrecer el cambio de euros a USDC.
            if (created && p && p.cashCurrencies?.includes("USDC")) setViewing({ c: created, p });
          }}
        />
      )}
    </div>
  );
}

const feeNote = (p: ProviderView) => {
  const m = p.fees?.note?.match(/USDC,?\s*([\d.,]+\s*%)/);
  return m ? `Pares en USDC: ${m[1]}` : null;
};

/**
 * Una cuenta conectada (diseño de Conexiones 17/12/2026): verde si va bien; si falla, ámbar con un solo aviso claro
 * (de quién es el fallo y que el dinero y los stops siguen en el bróker), la última lectura y «Reintentar».
 */
function ConnectedHero({
  c, p, copying, canManage, busy, canAddEnv, readOnly, onView, onVerify, onAddEnv, onDisconnect, onPermissions, onUseForTrading,
}: {
  c: ConnectionView;
  p: ProviderView;
  copying: string | null;
  canManage: boolean;
  busy: string | null;
  canAddEnv: boolean;
  readOnly: boolean;
  onView: () => void;
  onVerify: () => void;
  onAddEnv: () => void;
  onDisconnect: () => void;
  onPermissions: (p: BrokerPermission[]) => void;
  onUseForTrading: (use: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const ok = c.status === "active";
  const toggle = (k: BrokerPermission) => {
    const has = c.permissions.includes(k);
    onPermissions(has ? c.permissions.filter((x) => x !== k && !(k === "trade" && x === "auto")) : [...new Set([...c.permissions, k, ...(k === "auto" ? (["trade"] as BrokerPermission[]) : [])])]);
  };
  const item = "block w-full min-h-[44px] rounded-lg px-3.5 text-left text-sm font-medium text-slate-900 hover:bg-slate-50 disabled:opacity-50";
  return (
    <section
      aria-label={`Cuenta conectada: ${p.name}`}
      className={`relative flex flex-col gap-4 rounded-[18px] p-[18px] sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-14 sm:gap-y-5 sm:px-7 sm:py-6 ${ok ? "bg-[#E3F7EE]" : "bg-amber-50"}`}
    >
      <div className="flex items-center gap-3.5 sm:flex-[1_1_280px] sm:gap-[18px]">
        <Logo p={p} size="h-11 w-11 sm:h-[52px] sm:w-[52px]" />
        <div className="flex min-w-0 flex-1 flex-col gap-1 sm:gap-1.5">
          <h2 className="text-lg font-bold tracking-tight text-slate-900 sm:text-[22px]">{p.name}</h2>
          <div className={`flex items-center gap-2 text-sm font-semibold sm:text-[15px] ${ok ? "text-[#0B5D43]" : "text-amber-800"}`}>
            <span aria-hidden className={`h-[9px] w-[9px] rounded-full sm:h-2.5 sm:w-2.5 ${ok ? "bg-[#12A36F]" : "bg-amber-500"}`} />
            <span>{ok ? (copying ? "Conectada y operando" : "Conectada") : "No responde ahora mismo"}</span>
          </div>
        </div>
        <MenuButton open={open} setOpen={setOpen} name={p.name} className="sm:hidden" />
      </div>
      {!ok && (
        <p className="text-sm leading-snug text-amber-900 sm:basis-full sm:order-last">
          {p.name} no ha respondido a la última comprobación{c.lastCheckedAt ? ` (${when(c.lastCheckedAt)})` : ""}. Suele ser un fallo pasajero de {p.name}, no de tu cuenta: tu dinero y tus stops siguen allí.
        </p>
      )}
      <div className="flex items-center justify-between gap-3 sm:contents">
        <div className="hidden flex-col gap-1 sm:flex">
          <span className={`text-[13px] ${ok ? "text-[#3D5A50]" : "text-amber-800"}`}>Entorno</span>
          <span className="text-base font-semibold text-slate-900">{envLabel(c.environment)}</span>
        </div>
        <div className="flex flex-col gap-1">
          <span className={`text-[13px] ${ok ? "text-[#3D5A50]" : "text-amber-800"}`}>
            <span className="sm:hidden">{envLabel(c.environment)}, </span>
            <span className="max-sm:lowercase">Copiando a</span>
          </span>
          <span className="text-base font-semibold text-slate-900">{copying ?? "Nada todavía"}</span>
        </div>
        <div className="relative flex items-center gap-2">
          {ok ? (
            <button type="button" onClick={onView} className="min-h-[44px] rounded-[10px] bg-[#0B5D43] px-5 text-sm font-semibold text-white hover:bg-[#094d38]">
              Ver cuenta
            </button>
          ) : (
            <button type="button" onClick={onVerify} disabled={!!busy} className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] bg-amber-700 px-5 text-sm font-semibold text-white hover:bg-amber-800 disabled:opacity-60">
              {busy === `verify:${c.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Reintentar
            </button>
          )}
          <MenuButton open={open} setOpen={setOpen} name={p.name} className="hidden sm:grid" />
        </div>
      </div>
      {open && (
        <div className="z-10 rounded-xl bg-white p-1.5 shadow-[0_10px_30px_rgba(16,25,54,.18)] sm:absolute sm:right-4 sm:top-[calc(100%-12px)] sm:w-64">
          {ok && !readOnly && (
            <div className="border-b border-slate-100 px-3.5 pb-2 pt-1.5">
              <p className="pb-1 text-xs font-medium text-slate-500">Qué permites a CRS</p>
              {PERMISSION.map((perm) => (
                <label key={perm.key} className="flex min-h-[36px] items-center gap-2 text-sm text-slate-800" title={perm.text}>
                  <input type="checkbox" checked={c.permissions.includes(perm.key)} disabled={perm.key === "read" || !!busy} onChange={() => toggle(perm.key)} />
                  {perm.label}
                </label>
              ))}
              {(canManage || c.usedByTrading) && (
                <label className="flex min-h-[36px] items-center gap-2 text-sm text-slate-800">
                  <input type="checkbox" checked={c.usedByTrading} disabled={!!busy || !canManage} onChange={() => onUseForTrading(!c.usedByTrading)} />
                  Usar para la cartera
                </label>
              )}
            </div>
          )}
          {canAddEnv && (
            <button type="button" className={item} onClick={() => { setOpen(false); onAddEnv(); }}>
              Conectar otro entorno
            </button>
          )}
          <button type="button" className={`${item} text-red-700`} disabled={!!busy} onClick={() => { setOpen(false); onDisconnect(); }}>
            {busy === `disc:${c.id}` ? "Desconectando…" : "Desconectar"}
          </button>
        </div>
      )}
    </section>
  );
}

function MenuButton({ open, setOpen, name, className }: { open: boolean; setOpen: (v: boolean) => void; name: string; className: string }) {
  return (
    <button
      type="button"
      aria-label={`Más opciones de ${name}`}
      aria-expanded={open}
      onClick={() => setOpen(!open)}
      className={`${className} h-11 w-11 shrink-0 place-items-center rounded-[10px] text-slate-900 hover:bg-black/5`}
    >
      <MoreHorizontal className="mx-auto h-5 w-5" aria-hidden />
    </button>
  );
}

function ConnectModal({
  provider,
  taken,
  realEnabled,
  savedEnvironments,
  onStored,
  onClose,
  onDone,
}: {
  provider: ProviderView;
  taken: BrokerEnvironment[];
  realEnabled: boolean;
  savedEnvironments: BrokerEnvironment[];
  onStored: () => void;
  onClose: () => void;
  onDone: (created?: ConnectionView) => void | Promise<void>;
}) {
  const envs = provider.environments.filter((e) => (e !== "real" || realEnabled) && !taken.includes(e));
  const [environment, setEnvironment] = useState<BrokerEnvironment>(envs[0] ?? "demo");
  const [useServer, setUseServer] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  // Los proveedores sin capacidad place_order se conectan únicamente en modo lectura.
  const [perms, setPerms] = useState<BrokerPermission[]>(provider.capabilities.includes("place_order") ? ["read", "trade", "auto"] : ["read"]);
  const [realOk, setRealOk] = useState(false);
  const [remember, setRemember] = useState(true);
  const [saving, setSaving] = useState(false);
  const [storing, setStoring] = useState(false);
  const [storedLocally, setStoredLocally] = useState<BrokerEnvironment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const filled = provider.credentialFields.every((f) => (values[f.key] ?? "").trim());
  const empty = provider.credentialFields.every((f) => !(values[f.key] ?? "").trim());
  const hasSaved = savedEnvironments.includes(environment) || storedLocally.includes(environment);
  const useSaved = !useServer && hasSaved && empty;
  const complete = (useServer || filled || useSaved) && (environment !== "real" || realOk);

  const storeCredentials = async () => {
    if (!filled || storing || saving || useServer) return;
    setStoring(true);
    setError(null);
    try {
      await brokerApi("save-credentials", { provider: provider.id, environment, credentials: values });
      setStoredLocally((current) => [...new Set([...current, environment])]);
      setValues({});
      onStored();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setStoring(false);
    }
  };

  const save = async () => {
    if (!complete || saving || storing) return;
    setSaving(true);
    setError(null);
    try {
      // «Recordar»: se guarda cifrada antes de conectar, así se conserva aunque la conexión falle.
      if (remember && !useServer && !useSaved && filled) {
        await brokerApi("save-credentials", { provider: provider.id, environment, credentials: values });
        setStoredLocally((current) => [...new Set([...current, environment])]);
        onStored();
      }
      const created = await brokerApi<ConnectionView>("connect", {
        provider: provider.id,
        environment,
        credentials: useServer || useSaved ? undefined : values,
        useServerCredentials: useServer,
        useSavedCredentials: useSaved,
        permissions: perms,
      });
      setValues({});
      await onDone(created);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={
        <span className="flex items-center gap-2.5">
          <Logo p={provider} size="h-8 w-8" /> Conectar {provider.name}
        </span>
      }
      subtitle="Guardar cifra la API key sin conectarte. Conectar verifica tus credenciales leyendo el saldo, sin enviar órdenes."
      footer={
        <>
          <button type="button" className={ghost} onClick={onClose}>
            Cancelar
          </button>
          {!useServer && (
            <button type="button" className={ghost} disabled={!filled || saving || storing || !envs.length} onClick={() => void storeCredentials()}>
              {storing && <Loader2 className="h-4 w-4 animate-spin" />} Guardar API key
            </button>
          )}
          <button type="button" className={primary} disabled={!complete || saving || storing || !envs.length} onClick={() => void save()}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Conectar
          </button>
        </>
      }
    >
      <div className="space-y-4 text-sm text-slate-700">
        {provider.fees && (
          <section>
            <h3 className="pb-2 text-base font-semibold text-slate-900">Comisiones</h3>
            {[
              ["Al momento (copias)", feePct(provider.fees.taker)],
              ...(provider.fees.maker !== provider.fees.taker ? [["Con orden en espera", feePct(provider.fees.maker)]] : []),
              ...(feeNote(provider) ? [["Pares en USDC", feeNote(provider)!.replace("Pares en USDC: ", "")]] : []),
            ].map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-3 border-t border-slate-200/70 py-3 text-[15px]">
                <span className="text-slate-600">{k}</span>
                <span className="whitespace-nowrap font-semibold tabular-nums text-slate-900">{v}</span>
              </div>
            ))}
          </section>
        )}
        <div>
          <div className="mb-1.5 text-xs font-medium text-slate-600">Entorno (no se puede cambiar después)</div>
          <Segmented
            full
            label="Entorno"
            value={environment}
            onChange={(e) => {
              setEnvironment(e);
              setValues({});
              setUseServer(false);
              setError(null);
            }}
            options={envs.map((e) => ({ value: e, label: e === "real" ? "Real (dinero de verdad)" : "Demo (dinero ficticio)" }))}
          />
        </div>

        {provider.serverCredentials && environment === "demo" && (
          <label className="flex items-start gap-2 rounded-xl bg-slate-50 px-3 py-2">
            <input type="checkbox" className="mt-1" checked={useServer} onChange={(e) => setUseServer(e.target.checked)} />
            <span>
              <b>Usar la clave configurada en el servidor</b> (solo en local, solo demo). No se guarda ninguna clave en la base de datos.
            </span>
          </label>
        )}

        {!useServer &&
          provider.credentialFields.map((f) => (
            <label key={f.key} className="block">
              <span className="text-sm font-medium text-slate-800">{f.label}</span>
              <input
                className={`${field} mt-1.5 h-12 w-full rounded-xl text-base`}
                type={f.secret ? "password" : "text"}
                autoComplete="off"
                spellCheck={false}
                value={values[f.key] ?? ""}
                onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
              />
              {f.help && <span className="mt-1 block text-xs text-slate-500">{f.help}</span>}
            </label>
          ))}
        {!useServer && !useSaved && (
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            <span>
              <b>Recordar API key</b>: se guarda cifrada en tu cuenta aunque la conexión falle, para no tener que volver a pegarla.
            </span>
          </label>
        )}
        {!useServer && hasSaved && (
          <p className="flex items-center gap-2 text-xs text-emerald-700">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            API key guardada cifrada. Deja los campos vacíos y pulsa Conectar para reutilizarla.
          </p>
        )}
        {!useServer && !hasSaved && (
          <p className="text-xs text-slate-500">
            Puedes guardar la API key sin conectar todavía. Quedará cifrada en tu cuenta y no tendrás que introducirla otra vez.
          </p>
        )}

        {environment === "real" && (
          <label className="flex items-start gap-2 rounded-xl border border-orange-200 bg-orange-50 px-3 py-2 text-orange-900">
            <input type="checkbox" className="mt-1" checked={realOk} onChange={(e) => setRealOk(e.target.checked)} />
            <span>
              <b>Es mi cuenta con dinero real</b> y mi clave no tiene los retiros habilitados.
              {provider.capabilities.includes("place_order") && " Con «Operar» y «Automático» la app podrá comprar y vender por mí (Oportunidades y copias)."}
            </span>
          </label>
        )}

        <div>
          <div className="mb-1.5 text-xs font-medium text-slate-600">Qué permites a CRS</div>
          <div className="space-y-1.5">
            {PERMISSION.filter((p) => provider.capabilities.includes("place_order") || p.key === "read").map((p) => {
              const on = perms.includes(p.key);
              return (
                <label key={p.key} className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={on}
                    disabled={p.key === "read"}
                    onChange={() =>
                      setPerms((list) => (on ? list.filter((x) => x !== p.key && !(p.key === "trade" && x === "auto")) : [...new Set([...list, p.key, ...(p.key === "auto" ? (["trade"] as BrokerPermission[]) : [])])]))
                    }
                  />
                  <span>
                    <b>{p.label}</b> <span className="text-slate-500">· {p.text}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </div>
        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Modal>
  );
}

const feePct = (v: number) => `${v.toLocaleString("es-ES", { maximumFractionDigits: 2 })} %`;

/** Comisión por compra o venta: la que pagan las copias (al momento) y la de las órdenes que esperan. */
function Fees({ fees }: { fees: NonNullable<ProviderView["fees"]> }) {
  return (
    <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600" title={`Fuente: ${fees.source}${fees.note ? `. ${fees.note}` : ""}`}>
      <b className="font-semibold text-slate-900">Comisión {feePct(fees.taker)}</b> por compra o venta al momento (como las copias)
      {fees.maker !== fees.taker && <> · {feePct(fees.maker)} con órdenes que esperan</>}
      {fees.note && <span className="block text-[11px] text-slate-400">{fees.note}</span>}
    </p>
  );
}

