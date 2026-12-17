// lib/brokers/adapters/kraken_spot/index.ts
// Kraken, cuenta normal (al contado), 17/12/2026. Para el GESTOR de cartera: guardar en oro tokenizado (PAXG/EUR) el
// dinero que tus copias de cortos no usan. La clave necesita: consultar fondos, consultar órdenes (abiertas y cerradas)
// y crear y cancelar órdenes. Ningún permiso de retiradas: el dinero se mueve entre la cuenta normal y la de futuros con
// la clave de Kraken Futures (que ya tiene el permiso de transferencias).
// Firma (API REST de Kraken): API-Sign = base64(HMAC-SHA512(base64decode(secret), ruta + SHA256(nonce + datos))).
// Sin reintentos automáticos en las órdenes: si no se sabe si llegó, «unknown_outcome».
import { createHash, createHmac } from "node:crypto";
import type { BrokerAdapter, BrokerSession } from "../../adapter";
import { BrokerError, type ProviderInfo } from "../../types";

const ID = "kraken_spot";
const ORIGIN = "https://api.kraken.com";

export const KRAKEN_SPOT_INFO: ProviderInfo = {
  id: ID,
  name: "Kraken (cuenta normal)",
  logo: "https://www.google.com/s2/favicons?domain=kraken.com&sz=64",
  description: "Tu cuenta al contado de Kraken. La usa el gestor para guardar en oro (PAXG) el dinero que tus copias no usan.",
  availability: "available",
  environments: ["real"],
  markets: ["crypto"],
  capabilities: ["accounts"],
  orderTypes: [],
  credentialFields: [
    {
      key: "apiKey",
      label: "Clave de API",
      secret: true,
      help: "Kraken (web o Kraken Pro) → Configuración → API → Crear clave. Marca: Consultar fondos, Consultar órdenes y operaciones abiertas, Consultar órdenes y operaciones cerradas, Crear y modificar órdenes y Cancelar/cerrar órdenes. Nada de depósitos ni retiradas.",
    },
    { key: "apiSecret", label: "Clave privada (secreto)", secret: true, help: "La «Private key» que enseña Kraken al crear la clave (solo se ve una vez)." },
  ],
  notes: [
    "Es la cuenta normal de Kraken, no la de futuros: son claves distintas.",
    "La usa el gestor de cartera para comprar y vender oro tokenizado (PAXG) con euros.",
    "No des permisos de depósitos ni retiradas a esta clave.",
  ],
  fees: { maker: 0.25, taker: 0.4, source: "kraken.com/features/fee-schedule" },
};

export type SpotDeps = { fetch: typeof fetch };
type Json = Record<string, unknown>;

let lastNonce = 0;
const nonce = () => {
  lastNonce = Math.max(Date.now() * 1000, lastNonce + 1);
  return String(lastNonce);
};

function sign(path: string, body: string, n: string, secret: string) {
  if (!secret || !/^[A-Za-z0-9+/]+={0,2}$/.test(secret)) throw new BrokerError("auth_failed", "La clave privada de Kraken no es válida (debe estar en base64).", { provider: ID });
  const hash = createHash("sha256").update(n + body).digest();
  return createHmac("sha512", Buffer.from(secret, "base64")).update(Buffer.concat([Buffer.from(path), hash])).digest("base64");
}

function failure(errors: string[], write: boolean): BrokerError {
  const msg = errors.join(", ");
  if (/EAPI:Invalid key|EAPI:Invalid signature|EAPI:Invalid nonce|EGeneral:Permission denied/i.test(msg)) {
    return new BrokerError("auth_failed", `Kraken rechazó la clave o le falta un permiso (${msg}).`, { provider: ID });
  }
  if (/Rate limit|Too many/i.test(msg)) return new BrokerError("rate_limited", "Kraken ha limitado las peticiones.", { provider: ID, retryable: !write });
  if (/Insufficient funds/i.test(msg)) return new BrokerError("insufficient_funds", "Kraken: no hay saldo suficiente.", { provider: ID });
  return new BrokerError("invalid_request", `Kraken: ${msg.slice(0, 160)}.`, { provider: ID });
}

export function createKrakenSpotClient(deps: SpotDeps = { fetch: (i, init) => fetch(i, init) }) {
  async function call(path: string, init: RequestInit, write: boolean): Promise<Json> {
    let res: Response;
    try {
      res = await deps.fetch(`${ORIGIN}${path}`, { ...init, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000) });
    } catch {
      if (write) throw new BrokerError("unknown_outcome", "No se sabe si Kraken recibió la orden; se comprueba el saldo antes de repetir.", { provider: ID });
      throw new BrokerError("provider_unavailable", "No se pudo contactar con Kraken.", { provider: ID, retryable: true });
    }
    const data = (await res.json().catch(() => null)) as { error?: string[]; result?: Json } | null;
    if (!data) {
      if (write) throw new BrokerError("unknown_outcome", "Kraken devolvió una respuesta ilegible a la orden.", { provider: ID });
      throw new BrokerError("provider_unavailable", "Kraken devolvió una respuesta ilegible.", { provider: ID });
    }
    if (data.error?.length) throw failure(data.error, write);
    if (!res.ok || !data.result) throw new BrokerError(write ? "unknown_outcome" : "provider_unavailable", `Kraken: error HTTP ${res.status}.`, { provider: ID });
    return data.result;
  }

  async function priv(session: BrokerSession, method: string, params: Record<string, string> = {}, write = false) {
    const { apiKey, apiSecret } = session.credentials;
    if (!apiKey || !apiSecret) throw new BrokerError("auth_failed", "Faltan la clave o el secreto de Kraken.", { provider: ID });
    const n = nonce();
    const body = new URLSearchParams({ nonce: n, ...params }).toString();
    const path = `/0/private/${method}`;
    return call(path, {
      method: "POST",
      headers: { "API-Key": apiKey, "API-Sign": sign(path, body, n, apiSecret), "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body,
    }, write);
  }

  const pub = (method: string, q: string) => call(`/0/public/${method}?${q}`, { method: "GET", headers: { Accept: "application/json" } }, false);

  /** Saldos por activo (EUR, PAXG…), con los nombres de Kraken normalizados (ZEUR → EUR). */
  async function balances(session: BrokerSession): Promise<Record<string, number>> {
    const r = await priv(session, "Balance");
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(r)) {
      const name = k === "ZEUR" ? "EUR" : k === "ZUSD" ? "USD" : k;
      out[name] = (out[name] ?? 0) + (Number(v) || 0);
    }
    return out;
  }

  /** Precio (último) y reglas de cantidad del par. */
  async function pair(name: string): Promise<{ price: number; lotDecimals: number; ordermin: number; costmin: number }> {
    const [t, a] = await Promise.all([pub("Ticker", `pair=${name}`), pub("AssetPairs", `pair=${name}`)]);
    const tick = Object.values(t)[0] as { c?: [string, string] } | undefined;
    const info = Object.values(a)[0] as { lot_decimals?: number; ordermin?: string; costmin?: string } | undefined;
    const price = Number(tick?.c?.[0]);
    if (!(price > 0) || !info) throw new BrokerError("provider_unavailable", `Kraken no dio el precio de ${name}.`, { provider: ID });
    return { price, lotDecimals: info.lot_decimals ?? 8, ordermin: Number(info.ordermin) || 0, costmin: Number(info.costmin) || 0 };
  }

  /** Orden a mercado. Devuelve el id (txid). */
  async function marketOrder(session: BrokerSession, pairName: string, side: "buy" | "sell", volume: string): Promise<string> {
    if (!/^[A-Z]{3,12}$/.test(pairName) || !/^\d+(\.\d+)?$/.test(volume) || !(Number(volume) > 0)) {
      throw new BrokerError("invalid_request", "Orden de Kraken no válida.", { provider: ID });
    }
    const r = await priv(session, "AddOrder", { pair: pairName, type: side, ordertype: "market", volume }, true);
    const id = Array.isArray(r.txid) ? String(r.txid[0] ?? "") : "";
    if (!id) throw new BrokerError("unknown_outcome", "Kraken no devolvió el id de la orden.", { provider: ID });
    return id;
  }

  /** Estado de una orden: ejecutado (cantidad), coste en euros y comisión. */
  async function order(session: BrokerSession, txid: string) {
    const r = await priv(session, "QueryOrders", { txid });
    const o = r[txid] as { status?: string; vol_exec?: string; cost?: string; fee?: string; price?: string } | undefined;
    if (!o) return null;
    return { status: o.status ?? "", volume: Number(o.vol_exec) || 0, cost: Number(o.cost) || 0, fee: Number(o.fee) || 0, price: Number(o.price) || 0 };
  }

  return { balances, pair, marketOrder, order };
}

export function createKrakenSpotAdapter(deps?: SpotDeps): BrokerAdapter {
  const client = createKrakenSpotClient(deps);
  async function account(session: BrokerSession) {
    const b = await client.balances(session);
    const eur = b.EUR ?? 0;
    const gold = b.PAXG ?? 0;
    const goldEur = gold > 0 ? gold * (await client.pair("PAXGEUR").then((p) => p.price).catch(() => 0)) : 0;
    return {
      accountId: "spot",
      label: "Kraken · cuenta normal",
      environment: session.environment,
      currency: "EUR",
      cashAvailable: eur,
      totalValue: eur + goldEur,
      investedValue: goldEur || null,
    };
  }
  return {
    info: KRAKEN_SPOT_INFO,
    connect: account,
    async getAccounts(session) {
      return [await account(session)];
    },
  };
}
