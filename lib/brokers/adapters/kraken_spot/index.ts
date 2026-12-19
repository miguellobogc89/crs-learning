// lib/brokers/adapters/kraken_spot/index.ts
// Kraken, cuenta normal (al contado), 17/12/2026. Para el GESTOR de cartera: guardar en oro tokenizado (PAXG/EUR) el
// dinero que tus copias de cortos no usan. Y como exchange de la cartera (17/12/2026): copia de los agentes de compra
// (TRAMOS) al contado, sin funding; si faltan euros, el gestor vende oro antes de comprar. La clave necesita: consultar fondos, consultar órdenes (abiertas y cerradas)
// y crear y cancelar órdenes. Ningún permiso de retiradas: el dinero se mueve entre la cuenta normal y la de futuros con
// la clave de Kraken Futures (que ya tiene el permiso de transferencias).
// Firma (API REST de Kraken): API-Sign = base64(HMAC-SHA512(base64decode(secret), ruta + SHA256(nonce + datos))).
// Sin reintentos automáticos en las órdenes: si no se sabe si llegó, «unknown_outcome».
import { createHash, createHmac } from "node:crypto";
import type { BrokerAdapter, BrokerSession } from "../../adapter";
import { BrokerError, type BrokerOrder, type BrokerPosition, type OrderStatus, type ProviderInfo, type SymbolResolution } from "../../types";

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
  capabilities: ["accounts", "positions", "instruments", "place_order", "order_status"],
  orderTypes: ["market"],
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
    "Puede ser el exchange de tu cartera: copia aquí a los agentes de compra (como TRAMOS), al contado y sin funding.",
    "No des permisos de depósitos ni retiradas a esta clave.",
  ],
  fees: { maker: 0.25, taker: 0.4, source: "kraken.com/features/fee-schedule" },
};

export type SpotDeps = { fetch: typeof fetch };
type Json = Record<string, unknown>;

/** Nombres de Kraken para las monedas clásicas (XXBT, XXDG…) → símbolo normal. */
const KRAKEN_ASSET: Record<string, string> = { XXBT: "BTC", XBT: "BTC", XXDG: "DOGE", XDG: "DOGE", XETH: "ETH", XXRP: "XRP", XLTC: "LTC", XXLM: "XLM", XETC: "ETC", XZEC: "ZEC", XXMR: "XMR", XREP: "REP", XMLN: "MLN", ZEUR: "EUR", ZUSD: "USD" };
export const assetName = (k: string) => KRAKEN_ASSET[k] ?? k;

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
  // «Invalid nonce» no es la clave: pasa cuando dos peticiones salen a la vez desde servidores distintos (19/12/2026).
  if (/EAPI:Invalid nonce/i.test(msg)) return new BrokerError("provider_unavailable", "Kraken rechazó una petición por llegar desordenada; se reintenta.", { provider: ID, retryable: true });
  if (/EAPI:Invalid key|EAPI:Invalid signature|EGeneral:Permission denied/i.test(msg)) {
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
    const path = `/0/private/${method}`;
    // Kraken exige que cada petición lleve un número mayor que la anterior. Si dos servidores piden a la vez, una puede
    // llegar «desordenada» y Kraken la rechaza sin hacer nada (tampoco en órdenes): se repite con un número nuevo.
    for (let attempt = 0; ; attempt++) {
      const n = nonce();
      const body = new URLSearchParams({ nonce: n, ...params }).toString();
      try {
        return await call(path, {
          method: "POST",
          headers: { "API-Key": apiKey, "API-Sign": sign(path, body, n, apiSecret), "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
          body,
        }, write);
      } catch (e) {
        if (attempt < 3 && e instanceof BrokerError && /desordenada/.test(e.message)) {
          await new Promise((r) => setTimeout(r, 300 + Math.random() * 700));
          continue;
        }
        throw e;
      }
    }
  }

  const pub = (method: string, q: string) => call(`/0/public/${method}?${q}`, { method: "GET", headers: { Accept: "application/json" } }, false);

  /** Saldos por activo (EUR, PAXG…), con los nombres de Kraken normalizados (ZEUR → EUR). */
  async function balances(session: BrokerSession): Promise<Record<string, number>> {
    const r = await priv(session, "Balance");
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(r)) {
      // Saldos en «earn» (.F, .S…): no se pueden vender directamente; no cuentan.
      if (k.includes(".")) continue;
      const name = assetName(k);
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
    const o = r[txid] as { status?: string; vol?: string; vol_exec?: string; cost?: string; fee?: string; price?: string; descr?: { type?: string; pair?: string } } | undefined;
    if (!o) return null;
    return {
      status: o.status ?? "",
      side: (o.descr?.type === "sell" ? "sell" : "buy") as "buy" | "sell",
      pair: o.descr?.pair ?? "",
      ordered: Number(o.vol) || 0,
      volume: Number(o.vol_exec) || 0,
      cost: Number(o.cost) || 0,
      fee: Number(o.fee) || 0,
      price: Number(o.price) || 0,
    };
  }

  /** Pares contra euros: moneda → par de Kraken (altname) y reglas de cantidad. Se guarda una hora. */
  let pairsCache: { at: number; map: Map<string, { pair: string; lotDecimals: number; ordermin: number }> } | null = null;
  async function eurPairs() {
    if (pairsCache && Date.now() - pairsCache.at < 3_600_000) return pairsCache.map;
    const a = await pub("AssetPairs", "");
    const map = new Map<string, { pair: string; lotDecimals: number; ordermin: number }>();
    for (const v of Object.values(a) as { altname?: string; base?: string; quote?: string; lot_decimals?: number; ordermin?: string; status?: string }[]) {
      if (v.quote !== "ZEUR" || !v.altname || !v.base || (v.status && v.status !== "online")) continue;
      map.set(assetName(v.base), { pair: v.altname, lotDecimals: v.lot_decimals ?? 8, ordermin: Number(v.ordermin) || 0 });
    }
    pairsCache = { at: Date.now(), map };
    return map;
  }

  return { balances, pair, marketOrder, order, eurPairs };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const statusOf = (s: string): OrderStatus =>
  s === "closed" ? "filled" : s === "canceled" ? "cancelled" : s === "expired" ? "expired" : s === "open" ? "open" : s === "pending" ? "open" : "unknown";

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
    async getPositions(session): Promise<BrokerPosition[]> {
      const [b, pairs] = await Promise.all([client.balances(session), client.eurPairs()]);
      return Object.entries(b)
        .filter(([k, q]) => k !== "EUR" && k !== "USD" && q > 0)
        .map(([k, q]) => ({
          symbol: `${k}-EUR`,
          providerSymbol: pairs.get(k)?.pair ?? `${k}EUR`,
          name: k,
          quantity: q,
          quantityAvailable: q,
          averagePrice: null,
          currentPrice: null,
          currency: "EUR",
        }));
    },
    async resolveSymbol(_session, ref): Promise<SymbolResolution> {
      if (ref.market !== "crypto") return { status: "unsupported", reason: "Kraken (cuenta normal) solo opera cripto" };
      const base = ref.symbol.toUpperCase().replace(/-EUR$/, "");
      const p = (await client.eurPairs()).get(base);
      if (!p) return { status: "not_found" };
      return {
        status: "ok",
        how: "par contra euros de Kraken",
        instrument: { symbol: `${base}-EUR`, providerSymbol: p.pair, name: base, market: "crypto", currency: "EUR", isin: null, quantityStep: 10 ** -p.lotDecimals },
      };
    },
    async placeOrder(session, order) {
      if (order.type !== "market") throw new BrokerError("unsupported", "Kraken (cuenta normal): solo órdenes a mercado.", { provider: ID });
      const lot = [...(await client.eurPairs()).values()].find((p) => p.pair === order.providerSymbol);
      const volume = lot ? (Math.floor(order.quantity * 10 ** lot.lotDecimals) / 10 ** lot.lotDecimals).toFixed(lot.lotDecimals) : String(order.quantity);
      const id = await client.marketOrder(session, order.providerSymbol, order.side, volume);
      return { orderId: id, status: "open", providerStatus: "pending" };
    },
    async getOrder(session, orderId): Promise<BrokerOrder | null> {
      // Las órdenes a mercado se ejecutan en un instante: se espera un poco a que Kraken las dé por cerradas.
      let o = await client.order(session, orderId);
      for (let i = 0; i < 5 && o && (o.status === "open" || o.status === "pending"); i++) {
        await sleep(600);
        o = await client.order(session, orderId);
      }
      if (!o) return null;
      return {
        orderId,
        symbol: null,
        providerSymbol: o.pair,
        side: o.side,
        type: "market",
        status: statusOf(o.status),
        providerStatus: o.status,
        quantity: o.ordered || o.volume,
        filledQuantity: o.volume,
        limitPrice: null,
        stopPrice: null,
        averageFillPrice: o.price || (o.volume > 0 ? o.cost / o.volume : null),
        createdByApi: true,
        createdAt: null,
      } as BrokerOrder;
    },
  };
}
