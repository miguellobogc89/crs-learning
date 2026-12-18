// lib/finance/lists.ts
// CRS Finance · Listas (18/12/2026): cosas que quieres comprar. Pegas el enlace de un producto y la app lee la página:
// su foto, su precio, un nombre legible (no el título larguísimo de la tienda) y la tienda. Lo que la página no dé, se
// saca del propio enlace; si hay IA, ella deja el nombre limpio. Todo se puede corregir a mano.
import "server-only";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { prisma } from "@/lib/prisma";
import { decrypt, encrypt } from "@/lib/connectors/crypto";
import { aiAvailable, financeJson } from "./ai";

export type ListItem = { id: string; url: string; title: string; store: string | null; imageUrl: string | null; price: number | null; currency: string; createdAt: string;
  /** La última lectura del enlace: qué devolvió cada intento y cuándo. */
  readLog: { at: string; tries: ReadTry[] } | null };

type Read = { title: string | null; rawTitle: string | null; image: string | null; price: number | null; currency: string | null; store: string | null; text: string };

const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

// Tiendas conocidas: el nombre como lo escribe la propia tienda.
const STORES: Record<string, string> = {
  amazon: "Amazon", pccomponentes: "PcComponentes", elcorteingles: "El Corte Inglés", mediamarkt: "MediaMarkt", fnac: "Fnac",
  decathlon: "Decathlon", ikea: "IKEA", zara: "Zara", aliexpress: "AliExpress", carrefour: "Carrefour", leroymerlin: "Leroy Merlin",
  apple: "Apple", coolmod: "Coolmod", worten: "Worten", ebay: "eBay", zalando: "Zalando", primor: "Primor", druni: "Druni",
  sephora: "Sephora", nike: "Nike", adidas: "Adidas", game: "GAME", lidl: "Lidl", wallapop: "Wallapop", temu: "Temu", shein: "SHEIN",
  bershka: "Bershka", pullandbear: "Pull&Bear", mango: "Mango", hm: "H&M", xiaomi: "Xiaomi", samsung: "Samsung", miravia: "Miravia",
  backmarket: "Back Market", conforama: "Conforama", maisonsdumonde: "Maisons du Monde", sprinter: "Sprinter", nintendo: "Nintendo",
};

/** La tienda a partir del dominio (amazon.es → Amazon; tienda-ejemplo.com → Tienda Ejemplo). */
export function storeOf(url: string, siteName?: string | null) {
  let host = "";
  try { host = new URL(url).hostname.toLowerCase().replace(/^www\d?\.|^m\./, ""); } catch { /* nada */ }
  const parts = host.split(".");
  // El nombre de la tienda es la etiqueta antes del dominio (en amazon.co.uk, «amazon»).
  const label = parts.length >= 3 && ["co", "com", "org", "net"].includes(parts[parts.length - 2]) ? parts[parts.length - 3] : parts[parts.length - 2] ?? parts[0] ?? "";
  if (STORES[label]) return STORES[label];
  const site = siteName?.trim();
  if (site && site.length <= 40) return site;
  return label ? label.split(/[-_]/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ") : null;
}

/** Solo direcciones web públicas (nada de la red interna del servidor). */
async function assertPublic(url: URL) {
  if (!/^https?:$/.test(url.protocol)) throw new Error("El enlace tiene que empezar por http:// o https://");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (/^(localhost|.*\.local|.*\.internal)$/i.test(host)) throw new Error("Ese enlace no es de una tienda en internet");
  const ips = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => { throw new Error("No encuentro esa web; revisa el enlace"); })).map((a) => a.address);
  const priv = (ip: string) => /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip)
    || /^(::1$|::$|f[cd]|fe80|::ffff:(10|127|192\.168|169\.254)\.)/i.test(ip);
  if (ips.some(priv)) throw new Error("Ese enlace no es de una tienda en internet");
}

const decode = (s: string) => s
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
  .replace(/\s+/g, " ").trim();

/** «1.299,00 €», «1,299.00», «59.99» → número. */
export function parsePrice(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) && raw >= 0 ? Math.round(raw * 100) / 100 : null;
  if (typeof raw !== "string") return null;
  const m = raw.replace(/\s|\u00a0/g, "").match(/\d[\d.,]*/);
  if (!m) return null;
  let t = m[0];
  const lastComma = t.lastIndexOf(","), lastDot = t.lastIndexOf(".");
  if (lastComma > -1 && lastDot > -1) t = lastComma > lastDot ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  else if (lastComma > -1) t = /,\d{1,2}$/.test(t) ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  else if (lastDot > -1 && !/\.\d{1,2}$/.test(t)) t = t.replace(/\./g, "");
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n < 10_000_000 ? Math.round(n * 100) / 100 : null;
}

function metaOf(html: string) {
  const out = new Map<string, string>();
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = tag.match(/\b(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
    const content = tag.match(/\bcontent\s*=\s*"([^"]*)"/i)?.[1] ?? tag.match(/\bcontent\s*=\s*'([^']*)'/i)?.[1];
    if (key && content && !out.has(key)) out.set(key, decode(content));
  }
  return out;
}

/** El producto de los datos estructurados (JSON-LD) de la página, si los tiene. */
function jsonLdProduct(html: string) {
  const found: { name?: string; image?: string; price?: number | null; currency?: string } = {};
  const walk = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    const o = node as Record<string, unknown>;
    const type = ([] as unknown[]).concat(o["@type"] ?? []).map(String);
    if (type.some((t) => /^(Product|ProductGroup|IndividualProduct)$/i.test(t))) {
      if (!found.name && typeof o.name === "string") found.name = decode(o.name);
      const img = ([] as unknown[]).concat(o.image ?? [])[0];
      const imgUrl = typeof img === "string" ? img : img && typeof img === "object" ? (img as Record<string, unknown>).url ?? (img as Record<string, unknown>).contentUrl : null;
      if (!found.image && typeof imgUrl === "string") found.image = imgUrl;
      for (const offer of ([] as unknown[]).concat(o.offers ?? [])) {
        if (!offer || typeof offer !== "object") continue;
        const of = offer as Record<string, unknown>;
        const price = parsePrice(of.price ?? of.lowPrice ?? (of.priceSpecification as Record<string, unknown> | undefined)?.price);
        if (found.price == null && price != null) { found.price = price; if (typeof of.priceCurrency === "string") found.currency = of.priceCurrency; }
      }
    }
    if (o["@graph"]) walk(o["@graph"]);
    if (o.mainEntity) walk(o.mainEntity);
    if (o.hasVariant) walk(o.hasVariant);
  };
  for (const m of html.matchAll(/<script[^>]+type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walk(JSON.parse(m[1].trim())); } catch { /* JSON roto: se ignora */ }
  }
  return found;
}

/** Un nombre a partir del enlace (amazon.es/Apple-AirPods-Pro-segunda/dp/… → «Apple AirPods Pro segunda»). */
function nameFromUrl(url: string) {
  try {
    const segs = new URL(url).pathname.split("/").filter(Boolean).map((s) => decodeURIComponent(s));
    const words = segs.filter((s) => /[a-z]/i.test(s) && /[-_]/.test(s) && !/^(dp|gp|p|product|products|item|itm|es|es-es)$/i.test(s))
      .sort((a, b) => b.length - a.length)[0];
    return words ? words.replace(/\.(html?|php|aspx?)$/i, "").replace(/[-_]+/g, " ").replace(/\b[a-z0-9]{8,}\b$/i, "").trim().slice(0, 120) || null : null;
  } catch { return null; }
}

/** Quita lo que las tiendas añaden al título («Amazon.es: … : Electrónica», «… | PcComponentes»). */
function cleanTitle(raw: string | null, store: string | null) {
  if (!raw) return null;
  // Amazon: «Amazon.es: <producto> : <sección>» → solo el producto.
  const amazon = /^amazon\.[a-z.]+\s*:\s*/i.test(raw);
  let t = raw.replace(/^amazon\.[a-z.]+\s*:\s*/i, "").replace(/\s*:\s*amazon\.[a-z.]+.*$/i, "");
  if (amazon) t = t.replace(/\s+:\s+[^:]{2,40}$/, "");
  if (store) t = t.replace(new RegExp(`\\s*[|\\-–—:]\\s*${store.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}.*$`, "i"), "");
  t = t.replace(/\s*[|]\s*[^|]{2,40}$/, "").trim();
  return t.length > 90 ? `${t.slice(0, 87).replace(/\s+\S*$/, "")}…` : t || null;
}

/** Descarga la página (como mucho 2 MB: ahí están el título, la foto y el precio). Si no sirve, dice por qué. */
type Fetched = { html: string; finalUrl: string } | { fail: string };
async function fetchHtml(url: string, headers: Record<string, string>, timeoutMs: number, accept = /html|text\/plain/i): Promise<Fetched> {
  let res: Response;
  try { res = await fetch(url, { headers, redirect: "follow", signal: AbortSignal.timeout(timeoutMs) }); }
  catch (e) { return { fail: e instanceof Error && /timeout|abort/i.test(`${e.name} ${e.message}`) ? "no respondió a tiempo" : "no se pudo conectar" }; }
  if (!res.ok) { void res.body?.cancel().catch(() => {}); return { fail: `respondió ${res.status}` }; }
  if (!accept.test(res.headers.get("content-type") ?? "html")) { void res.body?.cancel().catch(() => {}); return { fail: `devolvió ${res.headers.get("content-type")}` }; }
  const reader = res.body?.getReader();
  let html = "";
  if (reader) {
    const dec = new TextDecoder();
    for (let total = 0; total < 2_000_000;) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      total += value.length;
      html += dec.decode(value, { stream: true });
    }
    void reader.cancel().catch(() => {});
  }
  // Página de «no eres humano» (Amazon, Akamai, DataDome…): no sirve.
  if (/captcha|robot check|access denied|are you a robot|datadome|perimeterx|px-captcha/i.test(html.slice(0, 20_000)) && !/og:title|application\/ld\+json/i.test(html)) return { fail: "página de bloqueo antibots" };
  return { html, finalUrl: res.url || url };
}

/** La foto de Amazon en su marcado (escritorio o móvil). */
function amazonImage(html: string) {
  const unesc = (u: string) => u.replace(/\\u002F/g, "/").replace(/\\\//g, "/");
  return html.match(/id=["']landingImage["'][^>]*data-old-hires=["']([^"']+)["']/i)?.[1]
    ?? html.match(/data-old-hires=["'](https:[^"']+)["']/i)?.[1]
    ?? html.match(/data-a-hires=["'](https:[^"']+)["']/i)?.[1]
    ?? html.match(/data-a-dynamic-image=["']\{&quot;(https:[^&]+)&quot;/i)?.[1]
    ?? (() => { const m = html.match(/"hiRes":"(https:[^"]+)"/) ?? html.match(/"large":"(https:[^"]+)"/); return m ? unesc(m[1]) : undefined; })()
    ?? html.match(/id=["'](?:landingImage|main-image)["'][^>]*src=["'](https:[^"']+)["']/i)?.[1]
    ?? html.match(/https:\/\/m\.media-amazon\.com\/images\/I\/[\w%+-]+\.(?:_[^"'\s]*_\.)?jpg/)?.[0]
    ?? null;
}

/** Lo que se saca de una página: título, foto, precio, moneda, tienda y algo de texto. */
function parseHtml(html: string, base: string): Read {
  const meta = metaOf(html);
  const ld = jsonLdProduct(html);
  const pageTitle = decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "") || null;
  // Amazon: título, foto y precio en su propio marcado.
  const amzTitle = decode(html.match(/id=["']productTitle["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? "") || null;
  const amzPrice = html.match(/class=["']a-offscreen["'][^>]*>([^<]+)</i)?.[1] ?? null;
  const rawTitle = ld.name ?? meta.get("og:title") ?? meta.get("twitter:title") ?? amzTitle ?? meta.get("name") ?? pageTitle;
  let image: string | null = ld.image ?? meta.get("og:image") ?? meta.get("og:image:secure_url") ?? meta.get("twitter:image") ?? meta.get("image") ?? amazonImage(html);
  if (image) { try { image = new URL(decode(image), base).toString(); } catch { image = null; } }
  const price = ld.price ?? parsePrice(meta.get("product:price:amount") ?? meta.get("og:price:amount") ?? meta.get("price") ?? meta.get("twitter:data1") ?? amzPrice ?? undefined);
  const currency = ld.currency ?? meta.get("product:price:currency") ?? meta.get("og:price:currency") ?? meta.get("pricecurrency") ?? (amzPrice?.includes("€") ? "EUR" : null);
  // Un poco del texto visible, por si la IA tiene que encontrar el precio o el nombre.
  const text = decode(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, " ").replace(/<[^>]+>/g, " ")).slice(0, 4000);
  return { title: rawTitle, rawTitle, image, price, currency: currency?.toUpperCase().slice(0, 3) ?? null, store: meta.get("og:site_name") ?? null, text };
}

const CHROME: Record<string, string> = {
  "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "accept-language": "es-ES,es;q=0.9,en;q=0.8",
  "cache-control": "no-cache",
  "sec-ch-ua": '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"macOS"',
  "sec-fetch-dest": "document",
  "sec-fetch-mode": "navigate",
  "sec-fetch-site": "none",
  "sec-fetch-user": "?1",
  "upgrade-insecure-requests": "1",
};

/** Lo que pasó en cada intento de lectura (para ver qué tienda bloquea y en qué paso). */
export type ReadTry = { via: string; result: string };

/**
 * Lee la página del producto. Primero directamente, como un navegador; si la tienda bloquea al servidor o falta la
 * foto o el precio (Leroy Merlin, Amazon a veces), otra vez como móvil, luego a través de dos lectores que abren la
 * página en un navegador de verdad (r.jina.ai y Microlink, gratis y sin clave). Se queda con lo mejor de cada intento.
 */
async function readPage(url: string, scraperKey: string | null = null): Promise<Read & { tries: ReadTry[] }> {
  const out: Read & { tries: ReadTry[] } = { title: null, rawTitle: null, image: null, price: null, currency: null, store: null, text: "", tries: [] };
  const merge = (r: Read) => {
    out.rawTitle ??= r.rawTitle; out.title ??= r.title; out.image ??= r.image; out.store ??= r.store;
    if (out.price == null && r.price != null) { out.price = r.price; out.currency = r.currency ?? out.currency; }
    out.currency ??= r.currency;
    if (r.text.length > out.text.length) out.text = r.text;
  };
  const done = () => !!(out.rawTitle && out.image && out.price != null);
  const found = (r: Read) => [r.rawTitle && "nombre", r.image && "foto", r.price != null && "precio"].filter(Boolean).join(", ") || "nada útil";
  const tries: { via: string; run: () => Promise<Fetched | { read: Read }> }[] = [
    { via: "directo", run: () => fetchHtml(url, CHROME, 8_000) },
    { via: "móvil", run: () => fetchHtml(url, { ...CHROME, "user-agent": UA, "sec-ch-ua-mobile": "?1", "sec-ch-ua-platform": '"iOS"' }, 8_000) },
    { via: "jina", run: async () => {
      const r = await fetchHtml(`https://r.jina.ai/${url}`, { "x-return-format": "html", "x-timeout": "15", accept: "text/html" }, 20_000);
      return "html" in r ? { html: r.html, finalUrl: url } : r;
    } },
    { via: "microlink", run: async () => {
      // Microlink: los metadatos (título y foto; el precio no lo da).
      const api = `https://api.microlink.io/?url=${encodeURIComponent(url)}`;
      let res: Response;
      try { res = await fetch(api, { signal: AbortSignal.timeout(25_000) }); } catch { return { fail: "no respondió a tiempo" }; }
      const j = await res.json().catch(() => null) as { status?: string; message?: string; data?: { title?: string; image?: { url?: string } | null; publisher?: string; html?: string } } | null;
      if (!res.ok || j?.status !== "success" || !j.data) return { fail: `respondió ${res.status}${j?.message ? ` (${j.message.slice(0, 80)})` : ""}` };
      const fromHtml = j.data.html ? parseHtml(j.data.html, url) : null;
      const read: Read = fromHtml ?? { title: null, rawTitle: null, image: null, price: null, currency: null, store: null, text: "" };
      read.rawTitle ??= j.data.title ?? null; read.title ??= read.rawTitle;
      read.image ??= j.data.image?.url ?? null;
      read.store ??= j.data.publisher ?? null;
      return { read };
    } },
  ];
  // Con clave de ScraperAPI (Conexiones), después del intento directo se va a ella: se conecta como un usuario de casa y
  // lee también las tiendas que bloquean a los servidores. Primero normal (1 crédito) y, si la tienda aún bloquea,
  // con conexión «premium» (10 créditos).
  if (scraperKey) {
    const scraper = (premium: boolean) => async (): Promise<Fetched> => {
      const api = `https://api.scraperapi.com/?api_key=${encodeURIComponent(scraperKey)}&url=${encodeURIComponent(url)}&country_code=es${premium ? "&premium=true" : ""}`;
      const r = await fetchHtml(api, { accept: "text/html" }, 55_000);
      return "html" in r ? { html: r.html, finalUrl: url } : r;
    };
    tries.splice(1, tries.length, { via: "scraperapi", run: scraper(false) }, { via: "scraperapi premium", run: scraper(true) });
  }
  for (const t of tries) {
    const got = await t.run();
    if ("fail" in got) out.tries.push({ via: t.via, result: got.fail });
    else {
      const r = "read" in got ? got.read : parseHtml(got.html, got.finalUrl);
      out.tries.push({ via: t.via, result: `leyó ${found(r)}` });
      merge(r);
    }
    if (done()) break;
  }
  return out;
}

/** Lo que se sabe de un producto a partir de su enlace. */
export async function readProduct(rawUrl: string, scraperKey: string | null = null) {
  let url: URL;
  try { url = new URL(rawUrl.trim().match(/https?:\/\/\S+/i)?.[0] ?? rawUrl.trim()); } catch { throw new Error("Eso no parece un enlace"); }
  await assertPublic(url);
  const page = await readPage(url.toString(), scraperKey);
  const store = storeOf(url.toString(), page.store);
  let title = cleanTitle(page.rawTitle, store) ?? nameFromUrl(url.toString());
  let price = page.price;
  // La IA deja un nombre legible (marca y modelo, sin el relleno de la tienda) y, si falta, busca el precio en el texto.
  if (aiAvailable() && (page.rawTitle || page.text || title)) {
    try {
      const ai = await financeJson<{ name: string; price: number | null }>({
        tier: "fast",
        schemaName: "producto",
        instructions: "Te paso los datos de la página de un producto de una tienda online. Devuelve un nombre corto y legible en español para una lista de la compra: marca y modelo o lo que es, sin el relleno de la tienda (sin «envío gratis», tallas, códigos, colores salvo que distingan el producto), con mayúsculas normales y como mucho 60 caracteres. Devuelve también el precio actual en número si aparece claramente (sin envío); si no estás seguro, null. No inventes.",
        input: JSON.stringify({ enlace: url.toString(), tienda: store, titulo: page.rawTitle, precio_leido: page.price, texto: page.text.slice(0, 2500) }),
        schema: { type: "object", additionalProperties: false, required: ["name", "price"], properties: { name: { type: "string" }, price: { type: ["number", "null"] } } },
        maxOutputTokens: 400,
        timeoutMs: 20_000,
      });
      if (ai.name?.trim()) title = ai.name.trim().slice(0, 90);
      if (price == null && ai.price != null) price = parsePrice(ai.price);
    } catch { /* sin IA: se queda el nombre limpiado */ }
  }
  return { url: url.toString(), title: title || store || "Producto", store, imageUrl: page.image, price, currency: page.currency ?? "EUR", read: !!(page.rawTitle || page.image || page.price != null), tries: page.tries };
}

// ── Clave de ScraperAPI (Conexiones) ──────────────────────────────────────────────────────────────

async function scraperKeyOf(userId: string) {
  const s = await prisma.finance_settings.findUnique({ where: { user_id: userId }, select: { scraper_key_enc: true } });
  if (!s?.scraper_key_enc) return null;
  try { return decrypt(s.scraper_key_enc); } catch { return null; }
}

/** Lo que queda de la cuenta de ScraperAPI (lecturas usadas y límite del mes). */
async function scraperAccount(key: string) {
  const res = await fetch(`https://api.scraperapi.com/account?api_key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!res) return { ok: false as const, error: "ScraperAPI no responde; prueba en un rato" };
  if (res.status === 401 || res.status === 403) return { ok: false as const, error: "ScraperAPI no reconoce esa clave" };
  const j = await res.json().catch(() => null) as { requestCount?: number; requestLimit?: number } | null;
  if (!res.ok || !j) return { ok: false as const, error: `ScraperAPI respondió ${res.status}` };
  return { ok: true as const, used: j.requestCount ?? null, limit: j.requestLimit ?? null };
}

export async function scraperView(userId: string) {
  const key = await scraperKeyOf(userId);
  if (!key) return { connected: false as const };
  const acc = await scraperAccount(key);
  return { connected: true as const, last4: key.slice(-4), ...(acc.ok ? { used: acc.used, limit: acc.limit } : { error: acc.error }) };
}

/** Guarda la clave (cifrada) después de comprobar con ScraperAPI que funciona. */
export async function saveScraperKey(userId: string, raw: string) {
  const key = raw.trim();
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(key)) throw new Error("Eso no parece una clave de ScraperAPI");
  const acc = await scraperAccount(key);
  if (!acc.ok) throw new Error(acc.error);
  await prisma.finance_settings.upsert({ where: { user_id: userId }, create: { user_id: userId, scraper_key_enc: encrypt(key) }, update: { scraper_key_enc: encrypt(key) } });
  return scraperView(userId);
}

export async function removeScraperKey(userId: string) {
  await prisma.finance_settings.updateMany({ where: { user_id: userId }, data: { scraper_key_enc: null } });
  return { connected: false as const };
}

const toItem = (r: { id: string; url: string; title: string; store: string | null; image_url: string | null; price: unknown; currency: string; created_at: Date; read_log?: unknown }): ListItem => ({
  id: r.id, url: r.url, title: r.title, store: r.store, imageUrl: r.image_url, price: r.price == null ? null : Number(r.price), currency: r.currency, createdAt: r.created_at.toISOString(),
  readLog: r.read_log && typeof r.read_log === "object" ? (r.read_log as ListItem["readLog"]) : null,
});
const logOf = (tries: ReadTry[]) => ({ at: new Date().toISOString(), tries });

export async function listView(userId: string) {
  const rows = await prisma.finance_list_items.findMany({ where: { user_id: userId }, orderBy: [{ position: "asc" }, { created_at: "desc" }] });
  const items = rows.map(toItem);
  return { items, total: Math.round(items.reduce((t, i) => t + (i.price ?? 0), 0) * 100) / 100 };
}

/** Añade un producto leyendo su enlace (los nuevos, arriba). */
export async function addListItem(userId: string, rawUrl: string) {
  const p = await readProduct(rawUrl, await scraperKeyOf(userId));
  const first = await prisma.finance_list_items.findFirst({ where: { user_id: userId }, orderBy: { position: "asc" }, select: { position: true } });
  const row = await prisma.finance_list_items.create({
    data: { user_id: userId, url: p.url, title: p.title, store: p.store, image_url: p.imageUrl, price: p.price, currency: p.currency, position: (first?.position ?? 0) - 1, read_log: logOf(p.tries) },
  });
  return { item: toItem(row), read: p.read };
}

/** Corregir a mano el nombre, la tienda, el precio o la foto; o volver a leer el enlace. */
export async function updateListItem(userId: string, id: string, patch: { title?: string; store?: string | null; price?: number | null; imageUrl?: string | null; reread?: boolean; fill?: boolean }) {
  const own = await prisma.finance_list_items.findFirst({ where: { id, user_id: userId } });
  if (!own) throw new Error("Producto no encontrado");
  const data: Record<string, unknown> = {};
  if (patch.reread) {
    const p = await readProduct(own.url, await scraperKeyOf(userId));
    Object.assign(data, { title: p.title, store: p.store, image_url: p.imageUrl ?? own.image_url, price: p.price ?? own.price, currency: p.currency, read_log: logOf(p.tries) });
  } else if (patch.fill) {
    // Al abrir Listas: completa solo lo que falta (la foto o el precio), sin tocar lo que hayas corregido.
    const p = await readProduct(own.url, await scraperKeyOf(userId));
    if (!own.image_url && p.imageUrl) data.image_url = p.imageUrl;
    if (own.price == null && p.price != null) Object.assign(data, { price: p.price, currency: p.currency });
    data.read_log = logOf(p.tries);
  }
  if (patch.title !== undefined) { const t = patch.title.trim().slice(0, 120); if (!t) throw new Error("Ponle un nombre"); data.title = t; }
  if (patch.store !== undefined) data.store = patch.store?.trim().slice(0, 60) || null;
  if (patch.price !== undefined) data.price = patch.price;
  if (patch.imageUrl !== undefined) data.image_url = patch.imageUrl?.trim() || null;
  const row = await prisma.finance_list_items.update({ where: { id }, data });
  return toItem(row);
}

export async function deleteListItem(userId: string, id: string) {
  const r = await prisma.finance_list_items.deleteMany({ where: { id, user_id: userId } });
  if (!r.count) throw new Error("Producto no encontrado");
}
