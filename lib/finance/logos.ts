import "server-only";
// Logos de comercios (25/11/2026; 02/12/2026 con la búsqueda de Brandfetch). Cada comercio (su clave, como «netflix»
// o «endesa energia») se traduce una vez a la web de su marca: la IA dice qué marca es y Brandfetch confirma la web;
// el logo lo sirve un servicio de logos por dominio. Lo que no es una marca (personas, bares de barrio, sociedades genéricas, traspasos) se queda con el icono de su categoría.
import { prisma } from "@/lib/prisma";
import { aiAvailable, financeJson } from "./ai";
import { merchantKey, type Tx } from "./logic";
import { loadTxs } from "./store";

const DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/** Web de cada comercio ya resuelto (solo los que tienen una). */
export async function domainsFor(keys: string[]): Promise<Map<string, string>> {
  const uniq = [...new Set(keys.filter(Boolean))];
  if (!uniq.length) return new Map();
  const rows = await prisma.finance_merchant_logos.findMany({ where: { merchant_key: { in: uniq }, domain: { not: null } }, select: { merchant_key: true, domain: true } });
  return new Map(rows.map((r) => [r.merchant_key, r.domain as string]));
}

export const txMerchant = (t: Pick<Tx, "description" | "counterparty">) => merchantKey(t.description, t.counterparty);

/** Comercios revisados antes de esta fecha se vuelven a mirar (cambio de método: búsqueda de Brandfetch, 02/12/2026). */
const RECHECK_BEFORE = new Date("2026-12-02T08:56:00Z");
const BRANDFETCH = process.env.NEXT_PUBLIC_BRANDFETCH_CLIENT_ID;
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
type Hit = { name?: string | null; domain?: string | null; qualityScore?: number | null };

/** Busca la marca en Brandfetch (por nombre). Lista vacía si no hay clave o falla. */
async function brandSearch(name: string): Promise<Hit[]> {
  if (!BRANDFETCH) return [];
  try {
    const r = await fetch(`https://api.brandfetch.io/v2/search/${encodeURIComponent(name)}?c=${BRANDFETCH}`, { signal: AbortSignal.timeout(6000) });
    if (!r.ok) return [];
    const j = await r.json();
    return Array.isArray(j) ? j : [];
  } catch { return []; }
}

// Palabras que no cambian la marca («Tripo AI» es Tripo; «Mercadona Online», Mercadona).
const GENERIC = new Set(["ai", "app", "online", "shop", "store", "tienda", "sl", "sa", "slu", "es", "spain", "espana"]);
const core = (s: string) => plain(s).split(" ").filter((w) => !GENERIC.has(w)).join("");
// Dominios que valen sin más: genéricos y los de España. Uno de otro país (.mx, .se…) solo si la IA lo dijo.
const OK_TLD = /\.(es|com|net|org|eu|io|ai|app|co)$/;
const label = (d: string) => d.split(".")[0];

/**
 * Elige la web de una marca entre los resultados de Brandfetch. Por orden: la que dijo la IA si aparece o es la misma
 * marca (mercadona.es frente a mercadona.com: se queda la de la IA); si no, un resultado con el mismo nombre exacto
 * (sin palabras genéricas), con datos fiables y dominio español o genérico, mejor .es; si no, la de la IA si estaba
 * segura; si no, ninguna. Mejor sin logo que con el de otra empresa.
 */
function pickDomain(name: string, hits: Hit[], aiDomain: string | null): string | null {
  const q = core(name);
  const clean = (d?: string | null) => (d ?? "").trim().toLowerCase().replace(/^www\./, "");
  if (aiDomain && hits.some((h) => clean(h.domain) === aiDomain || label(clean(h.domain)) === label(aiDomain))) return aiDomain;
  const fits = hits.filter((h) => {
    const d = clean(h.domain);
    return q.length >= 3 && core(h.name ?? "") === q && DOMAIN.test(d) && OK_TLD.test(d) && (h.qualityScore ?? 0) >= 0.5;
  });
  const best = fits.find((h) => clean(h.domain).endsWith(".es")) ?? fits[0];
  return best ? clean(best.domain) : aiDomain;
}

/**
 * Logos de los comercios de esta persona aún no mirados (los más frecuentes primero). La IA dice qué marca es cada
 * comercio (nombre limpio, o nada si es una persona, un cajero, un traspaso…) y su web si la sabe; la búsqueda de
 * Brandfetch confirma la web de verdad. Se guarda para todos.
 */
export async function resolveLogos(userId: string, limit = 25) {
  try { return await resolveBatch(userId, limit); } catch (e) {
    // Provisional (02/12/2026): deja el último error a la vista para poder diagnosticarlo.
    const msg = String((e as Error)?.stack ?? e).slice(0, 900);
    await prisma.finance_merchant_logos.upsert({ where: { merchant_key: "__error__" }, create: { merchant_key: "__error__", domain: msg }, update: { domain: msg, checked_at: new Date() } }).catch(() => null);
    throw e;
  }
}

async function resolveBatch(userId: string, limit: number) {
  if (!aiAvailable()) return { resolved: 0, pending: 0 };
  const txs = await loadTxs(userId);
  const seen = new Map<string, { n: number; sample: string; category: string }>();
  for (const t of txs) {
    const declined = Math.abs(t.amount) < 0.005;
    if (!declined && (t.kind === "interna" || t.kind === "prestamo")) continue;
    const k = declined ? merchantKey(t.description, null) : txMerchant(t);
    if (!k || k.length < 3) continue;
    const x = seen.get(k) ?? { n: 0, sample: `${t.description}${t.counterparty ? ` | ${t.counterparty}` : ""}`, category: t.category };
    x.n += 1;
    seen.set(k, x);
    // Tu subcategoría también puede ser una marca («Cash Fresh» para cargos que el banco llama «Tomares»).
    const sk = t.subcategory ? merchantKey(t.subcategory, null) : "";
    if (sk.length >= 3) { const y = seen.get(sk) ?? { n: 0, sample: t.subcategory!, category: t.category }; y.n += 1; seen.set(sk, y); }
  }
  const done = new Set((await prisma.finance_merchant_logos.findMany({ where: { merchant_key: { in: [...seen.keys()] }, checked_at: { gte: RECHECK_BEFORE } }, select: { merchant_key: true } })).map((r) => r.merchant_key));
  const todo = [...seen.entries()].filter(([k]) => !done.has(k)).sort((a, b) => b[1].n - a[1].n);
  const batch = todo.slice(0, limit);
  if (!batch.length) return { resolved: 0, pending: 0 };
  const out = await financeJson<{ items: { i: number; brand: string; domain: string; sure: boolean }[] }>({
    tier: "fast",
    schemaName: "marcas_de_comercios",
    instructions: [
      "Te paso comercios de movimientos bancarios de una persona en España. Para cada uno di:",
      "- brand: el nombre comercial limpio de la empresa o tienda, como se buscaría (Mercadona, Cash Fresh, Tripo AI, Endesa, Desavío), sin ciudad, número de tienda, «S.L.», «pedido…» ni «Bizum purchase at». Vale también para tiendas pequeñas si tienen nombre propio.",
      "- domain: su web principal si la sabes con seguridad (para España, el .es si es el principal allí), sin https ni rutas; vacío si no.",
      "- sure: true si estás seguro de la web.",
      "Pon brand vacío si no es un comercio: personas (Bizums, transferencias a alguien), cajeros y retiradas, comisiones, traspasos entre cuentas, comunidades de vecinos, nombres genéricos («Tomares», «Bar»), conceptos ilegibles.",
      "Responde con un elemento por cada línea de entrada (campo i = índice).",
    ].join("\n"),
    input: `índice\tcomercio\tejemplo de concepto\tcategoría\n${batch.map(([k, x], i) => `${i}\t${k}\t${x.sample.slice(0, 120)}\t${x.category}`).join("\n")}`,
    schema: {
      type: "object", additionalProperties: false, required: ["items"],
      properties: { items: { type: "array", items: { type: "object", additionalProperties: false, required: ["i", "brand", "domain", "sure"], properties: { i: { type: "integer" }, brand: { type: "string" }, domain: { type: "string" }, sure: { type: "boolean" } } } } },
    },
    maxOutputTokens: 6000,
  });
  const byI = new Map((out.items ?? []).map((r) => [r.i, r]));
  // Una búsqueda por marca distinta (varias claves de Mercadona, una sola búsqueda), de 6 en 6.
  const brands = [...new Set(batch.map((_, i) => (byI.get(i)?.brand ?? "").trim()).filter((b) => b.length >= 2))];
  const hits = new Map<string, Hit[]>();
  for (let j = 0; j < brands.length; j += 6) {
    const part = brands.slice(j, j + 6);
    const res = await Promise.all(part.map(brandSearch));
    part.forEach((b, x) => hits.set(b, res[x]));
  }
  const data = batch.map(([k], i) => {
    const r = byI.get(i);
    const brand = (r?.brand ?? "").trim();
    const d = (r?.domain ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
    const ai = r?.sure && DOMAIN.test(d) ? d : null;
    return { merchant_key: k, domain: brand.length >= 2 ? pickDomain(brand, hits.get(brand) ?? [], ai) : null };
  });
  const now = new Date();
  await prisma.$transaction(data.map((x) => prisma.finance_merchant_logos.upsert({
    where: { merchant_key: x.merchant_key },
    create: { merchant_key: x.merchant_key, domain: x.domain, checked_at: now },
    update: { domain: x.domain, checked_at: now },
  })));
  return { resolved: data.filter((d) => d.domain).length, pending: Math.max(0, todo.length - batch.length) };
}
