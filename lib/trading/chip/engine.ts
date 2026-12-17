// lib/trading/chip/engine.ts
// Agentes de dos modos en marcha. Una vez al día, con la vela de ayer ya cerrada:
//   1) pone al día su cartera (órdenes de la apertura, stops);
//   2) mira el detector (¿ataque o defensa?) y aplica la estrategia del laboratorio, la misma que se probó;
//   3) vende lo que sobra y compra lo nuevo al precio de ahora (crypto no cierra) y sube los stops;
//   4) deja escrito qué ha hecho y por qué (se ve en su página, en Inicio y en Oportunidades),
//      y las copias de los usuarios hacen lo mismo en proporción.
import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { accountState, closePosition, OPEN_STATUSES, placeOrder, processAccount, resetAccount } from "../accounts";
import { replicate } from "../agents/copy";
import { AGENTS_WORKSPACE } from "../agents/roster";
import { ensureFresh } from "../agents/restart";
import { runMirrors } from "../mirror/service";
import { breakoutOn, CHIP, contextAt, explainDetectorB, explainDetectorOn, type Coin } from "../lab/strategies";
import { marketOpenNow } from "../live-logic";
import { CRYPTO_MARKET, CRYPTO_BENCHMARK } from "../market-data";
import { dayDate, dayKey, loadSeries } from "../sync";
import { CHIP_AGENTS, chipByKey, type ChipDef } from "./roster";
import { yahooDaily } from "../detectores/volatilidad";

const WS = AGENTS_WORKSPACE;
const DAY = 86_400_000;
const dayOf = (t: number) => Math.floor(t / DAY) * DAY;

/** Fila de propuesta (lo que el agente ha hecho), como la guarda el comité. */
type ProposalRow = {
  workspace_id: string;
  agent: string;
  symbol: string;
  name: string;
  market: string;
  action: "comprar" | "vender";
  conviction: number;
  horizon_days: number;
  price: number;
  stop?: number | null;
  target?: number | null;
  quantity: number | null;
  rationale: string;
  evidence: never[];
  risks: string | null;
  status: "ejecutada";
  position_id: string | null;
  decided_at: Date;
};

export type ChipRunSummary = { agent: string; skipped?: string; mode?: "ataque" | "defensa"; actions: string[] };

/** Cuenta del agente; si cambió su capital, lo anterior se archiva y empieza de cero (agents/restart). */
async function ensureChip(def: ChipDef) {
  return ensureFresh(def.key, { name: def.name, capital: def.capital, settings: def.settings });
}

/** Velas diarias cerradas de su mercado (sin la de hoy, que aún se está formando). Crypto, salvo `universe`. */
async function closedCoins(def: ChipDef): Promise<{ coins: Coin[]; lastDay: number | null }> {
  const market = def.universe?.market ?? CRYPTO_MARKET;
  const bench = def.universe?.benchmark ?? CRYPTO_BENCHMARK;
  const inst = await prisma.market_instruments.findMany({ where: { market, active: true }, select: { id: true, symbol: true } });
  const series = await loadSeries(inst.map((i) => i.id), new Date(Date.now() - 330 * DAY));
  const today = dayOf(Date.now());
  const coins = inst.map((i) => ({ symbol: i.symbol, candles: (series.get(i.id) ?? []).filter((c) => dayOf(c.t) < today) }));
  const btc = coins.find((c) => c.symbol === bench)?.candles ?? [];
  return { coins, lastDay: btc.length ? dayOf(btc[btc.length - 1].t) : null };
}

/** Reunión diaria de todos los agentes de dos modos (si no se han reunido hoy). */
export async function chipTick(force = false): Promise<ChipRunSummary[]> {
  const out: ChipRunSummary[] = [];
  for (const def of CHIP_AGENTS) out.push(await runChip(def, force).catch((e) => ({ agent: def.key, skipped: e instanceof Error ? e.message : "error", actions: [] })));
  // Lo último que hizo o por qué no decidió cada agente (para revisarlo sin los registros del servidor).
  for (const r of out) {
    const status = (r.skipped ? `no decide: ${r.skipped}` : `ok: ${r.actions.join(", ") || "sin cambios"}`).slice(0, 300);
    await prisma.$executeRaw`INSERT INTO app_job_runs (name, last_status, last_at) VALUES (${"chip:" + r.agent}, ${status}, now())
      ON CONFLICT (name) DO UPDATE SET last_status = EXCLUDED.last_status, last_at = now()`.catch(() => undefined);
  }
  // Copia al instante de lo que haya comprado o vendido.
  const moved = out.filter((r) => !r.skipped && r.actions.length).map((r) => r.agent);
  if (moved.length) await runMirrors({ agents: moved }).catch((e) => console.error("[trading] copias de CAMALEÓN", e));
  return out;
}

export async function runChipNow(key: string) {
  const def = chipByKey(key);
  if (!def) throw new Error("Agente desconocido");
  const r = await runChip(def, true);
  return { id: null, auto: r.actions.map((a) => ({ symbol: "", ok: true, detail: a })), skipped: r.skipped ?? null };
}

export async function resetChip(key: string) {
  const def = chipByKey(key);
  if (!def) throw new Error("Agente desconocido");
  const account = await ensureChip(def);
  await resetAccount(WS, def.capital, def.key);
  await prisma.trading_committee_runs.deleteMany({ where: { workspace_id: WS, agent: def.key } });
  await prisma.trading_accounts.update({ where: { id: account.id }, data: { ...def.settings, name: def.name, created_at: new Date(), updated_at: new Date() } });
}

async function runChip(def: ChipDef, force: boolean): Promise<ChipRunSummary> {
  const actions: string[] = [];
  const account = await ensureChip(def);
  const today = dayOf(Date.now());
  const stocks = !!def.universe;
  const last = await prisma.trading_committee_runs.findFirst({ where: { workspace_id: WS, agent: def.key }, orderBy: { created_at: "desc" }, select: { created_at: true, as_of: true } });
  if (!force && !stocks && last && last.created_at.getTime() >= today) return { agent: def.key, skipped: "ya decidió hoy", actions };

  const { coins, lastDay } = await closedCoins(def);
  if (lastDay === null) return { agent: def.key, skipped: `sin datos de ${def.universe?.label ?? "Bitcoin"}`, actions };
  if (stocks) {
    // Bolsa: una decisión por cada sesión cerrada nueva (no hay velas en fin de semana ni festivos).
    if (!force && last?.as_of && dayOf(last.as_of.getTime()) >= lastDay) return { agent: def.key, skipped: "ya decidió con la última sesión", actions };
  } else if (!force && lastDay < today - DAY) {
    // Crypto: solo decide con la vela de ayer; si aún no ha llegado, espera a la próxima revisión.
    return { agent: def.key, skipped: "aún no está la vela de ayer", actions };
  }

  // Turno: evita que dos servidores muevan al agente a la vez.
  const got = await prisma.$executeRaw(Prisma.sql`UPDATE public.trading_accounts SET meeting_lease_until = now() + interval '3 minutes'
    WHERE id = ${account.id}::uuid AND (meeting_lease_until IS NULL OR meeting_lease_until < now())`);
  if (got !== 1) return { agent: def.key, skipped: "ocupado", actions };

  try {
    await processAccount(account.id);
    let state = await accountState(WS, def.key);
    const open = state.positions.filter((p) => (OPEN_STATUSES as readonly string[]).includes(p.status));
    const step = Math.floor((lastDay - dayOf(account.created_at.getTime())) / DAY);
    if (def.strategy === "resorte") return await resorteTurn(def, coins, lastDay, open, state.summary.equity, actions);
    const ctx = contextAt(coins, lastDay, step, (s) => open.some((p) => p.symbol === s));
    const why = def.universe ? explainDetectorOn(ctx, def.universe.benchmark, def.universe.label) : explainDetectorB(ctx);
    const mode = why.attack ? "ataque" : "defensa";
    const strategy = def.universe ? breakoutOn(def.universe.benchmark, def.universe.exclude) : CHIP.find((s) => s.key === def.strategy);
    if (!strategy) throw new Error(`Estrategia ${def.strategy} no encontrada`);
    const target = strategy.decide(ctx);
    const equityBefore = state.summary.equity;
    const proposals: ProposalRow[] = [];
    const nameOf = new Map<string, string>((await prisma.market_instruments.findMany({ where: { symbol: { in: coins.map((c) => c.symbol) } }, select: { symbol: true, name: true } })).map((i: { symbol: string; name: string }) => [i.symbol, i.name] as [string, string]));

    // 1) Ventas: lo que ya no está en el plan.
    if (target !== null) {
      for (const p of open) {
        if (p.symbol in target) continue;
        const reason = why.attack ? "pierde su mínimo de 10 días" : "el chip pasa a defensa";
        await closePosition(WS, p.id, def.key, reason);
        const price = ctx.close(p.symbol) ?? p.lastPrice ?? p.plannedEntry;
        proposals.push({
          workspace_id: WS,
          agent: def.key,
          symbol: p.symbol,
          name: p.name,
          market: stocks ? "bolsa" : "crypto",
          action: "vender",
          conviction: 4,
          horizon_days: 1,
          price,
          quantity: p.quantity,
          rationale: why.attack
            ? `**Vende ${p.name}**: ha perdido su mínimo de los últimos 10 días, señal de que la subida se ha agotado.`
            : `**Vende ${p.name} y pasa a efectivo**: el detector ha cambiado a **modo defensa** (${why.checks.filter((x) => !x.ok).map((x) => x.text.toLowerCase().replace("está por encima", "ya no está por encima").replace("vale más", "ya no vale más")).join("; ")}).`,
          evidence: [],
          risks: null,
          status: "ejecutada",
          position_id: p.id,
          decided_at: new Date(),
        });
        actions.push(`vende ${p.symbol}`);
      }
    }

    // 2) Compras: lo nuevo, a partes iguales del patrimonio.
    if (target !== null) {
      const fresh = Object.keys(target).filter((s) => !open.some((p) => p.symbol === s));
      if (fresh.length) {
        state = await accountState(WS, def.key);
        const per = state.summary.equity / Object.keys(target).length;
        let cash = state.summary.cash;
        for (const s of fresh) {
          const price = ctx.close(s);
          const stop = ctx.lowest(s, 10);
          const high = ctx.highest(s, 20);
          if (!price || !stop || stop >= price) continue;
          const amount = Math.min(per, cash * 0.99);
          if (amount < 10) break;
          const quantity = amount / price;
          const name = nameOf.get(s) ?? s;
          try {
            const r = await placeOrder(
              WS,
              null,
              {
                symbol: s,
                direction: "long",
                quantity,
                stop,
                target: price * 10, // sin objetivo: sale por el stop que sube o por el cambio de chip
                // Crypto cotiza siempre: el cierre de ayer es la apertura de hoy. Se compra ya (como en la simulación).
                // Bolsa: si está abierta, ya; si no, en la apertura de la próxima sesión.
                execution: !stocks || marketOpenNow("us") ? "now" : "next_open",
                fractional: stocks,
                signalKey: `chip:${def.key}:${s}:${dayKey(new Date(lastDay))}`,
                maxHoldDays: null,
                notes: `${def.name}: ruptura de máximos de 20 días en modo ataque`,
                source: "agente",
              },
              def.key,
            );
            cash -= amount;
            proposals.push({
              workspace_id: WS,
              agent: def.key,
              symbol: s,
              name,
              market: stocks ? "bolsa" : "crypto",
              action: "comprar",
              conviction: 4,
              horizon_days: 20,
              price,
              stop,
              target: null,
              quantity,
              rationale: `**Compra ${name}** en **modo ataque**: ha superado su máximo de los últimos 20 días${high ? ` (${high.toFixed(4)} €)` : ""} y ${def.universe ? def.universe.label.toLowerCase() : "Bitcoin"} acompaña. Se queda mientras no pierda su mínimo de 10 días (stop a ${stop.toFixed(4)} €, que irá subiendo).`,
              evidence: [],
              risks: "Las rupturas a veces fallan y el precio vuelve atrás: entonces salta el stop.",
              status: "ejecutada",
              position_id: r.id,
              decided_at: new Date(),
            });
            actions.push(`compra ${s}`);
          } catch (e) {
            actions.push(`${s}: ${e instanceof Error ? e.message : "no se pudo"}`);
          }
        }
      }
    }

    // 3) Stops que suben: el mínimo de 10 días de lo que sigue en cartera.
    for (const p of open.filter((x) => x.status === "abierta")) {
      if (target !== null && !(p.symbol in target)) continue;
      const low = ctx.lowest(p.symbol, 10);
      if (low && low > p.stop && low < (ctx.close(p.symbol) ?? Infinity)) {
        await prisma.trading_positions.update({ where: { id: p.id }, data: { stop: low, updated_at: new Date() } });
        // Las copias suben su stop igual (sin dejar una «decisión» por cada subida).
        await replicate(def.key, { id: p.id, action: "mantener", symbol: p.symbol, price: ctx.close(p.symbol) ?? p.stop, quantity: null, stop: low, target: null, horizon_days: 0 }, equityBefore).catch(() => undefined);
        actions.push(`sube el stop de ${p.symbol}`);
      }
    }

    // 4) Lo deja escrito.
    const holdings = (await accountState(WS, def.key)).positions.filter((p) => (OPEN_STATUSES as readonly string[]).includes(p.status)).map((p) => p.name);
    const view =
      mode === "ataque"
        ? `**Modo ataque.** ${why.checks.map((x) => x.text).join("; ")}. ${holdings.length ? `En cartera: ${holdings.join(", ")}.` : "Esperando una ruptura de máximos para entrar."}`
        : `**Modo defensa: en efectivo.** ${why.checks.filter((x) => !x.ok).map((x) => `No se cumple: ${x.text.toLowerCase()}`).join(". ")}. Vuelve a atacar cuando se cumplan las tres condiciones.`;
    const run = await prisma.trading_committee_runs.create({
      data: {
        workspace_id: WS,
        agent: def.key,
        as_of: dayDate(dayKey(new Date(lastDay))),
        market_view: view,
        context: JSON.parse(JSON.stringify({ chip: { mode, checks: why.checks, btc: why.btc, ma200: why.ma200, ma50: why.ma50, holdings } })),
        model: "reglas",
        proposals: { create: proposals },
      },
      include: { proposals: true },
    });
    // Las copias de los usuarios hacen lo mismo, en proporción.
    for (const p of run.proposals) await replicate(def.key, p, equityBefore, "now").catch(() => undefined);
    return { agent: def.key, mode, actions };
  } finally {
    await prisma.trading_accounts.update({ where: { id: account.id }, data: { meeting_lease_until: null } }).catch(() => undefined);
  }
}

/** Modo del agente según su última decisión (para la interfaz). */
/** RSI de 2 sesiones (media de Wilder), como en el laboratorio. */
function rsi2(closes: number[]): number | null {
  if (closes.length < 30) return null;
  let up = 0, dn = 0, wu = 0, wd = 0;
  const a = 1 / 2;
  // Media exponencial con ajuste (como pandas ewm(alpha=1/2)): pesos que decaen a la mitad.
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    up = (1 - a) * up + Math.max(d, 0);
    dn = (1 - a) * dn + Math.max(-d, 0);
    wu = (1 - a) * wu + 1;
    wd = wu;
  }
  const u = up / wu, w = dn / wd;
  return w === 0 ? 100 : 100 - 100 / (1 + u / w);
}

const RESORTE_RSI = 5;

/**
 * RESORTE (17/12/2026): una decisión por sesión cerrada. Base: el índice comprado con todo el dinero (sin stop de
 * verdad). Extra: otro tanto a crédito cuando el RSI de 2 sesiones baja de 5 y el índice sigue sobre su media de 200;
 * lo vende cuando el cierre vuelve sobre la media de 5 sesiones.
 */
async function resorteTurn(
  def: ChipDef,
  coins: Coin[],
  lastDay: number,
  open: Awaited<ReturnType<typeof accountState>>["positions"],
  equity: number,
  actions: string[],
): Promise<ChipRunSummary> {
  const sym = def.universe!.benchmark;
  // Señal en dólares, como en el laboratorio (en euros, el cambio euro-dólar movería la media de 200 por su cuenta).
  // Si Yahoo no responde, con las velas en euros de la app.
  const usd = await yahooDaily(sym).catch(() => [] as { day: string; c: number }[]);
  const closes = usd.length >= 200 ? usd.map((x) => x.c) : (coins.find((c) => c.symbol === sym)?.candles ?? []).map((c) => c.c);
  const cur = usd.length >= 200 ? "$" : "€";
  if (closes.length < 200) return { agent: def.key, skipped: `pocas sesiones de ${sym} (${closes.length})`, actions };
  const close = closes[closes.length - 1];
  const avg = (n: number) => closes.slice(-n).reduce((s, x) => s + x, 0) / n;
  const ma5 = avg(5), ma200 = avg(200), r = rsi2(closes)!;
  const name = (await prisma.market_instruments.findUnique({ where: { symbol: sym }, select: { name: true } }))?.name ?? sym;
  const mine = await prisma.trading_positions.findMany({ where: { id: { in: open.map((p) => p.id) } }, select: { id: true, signal_key: true } });
  const extraIds = new Set(mine.filter((m) => m.signal_key?.includes(":extra:")).map((m) => m.id));
  const base = open.filter((p) => p.symbol === sym && !extraIds.has(p.id));
  const extra = open.filter((p) => extraIds.has(p.id));
  const execution = marketOpenNow("us") ? "now" : "next_open";
  const proposals: ProposalRow[] = [];
  const row = (action: "comprar" | "vender", quantity: number, rationale: string, positionId: string | null): ProposalRow => ({
    workspace_id: WS, agent: def.key, symbol: sym, name, market: "bolsa", action, conviction: 4, horizon_days: action === "comprar" ? 5 : 1,
    price: eurClose, stop: null, target: null, quantity, rationale, evidence: [], risks: null, status: "ejecutada", position_id: positionId, decided_at: new Date(),
  });
  const key = (k: string) => `resorte:${def.key}:${k}:${dayKey(new Date(lastDay))}`;
  const nums = `RSI de 2 sesiones ${r.toFixed(1).replace(".", ",")}; cierre ${close.toFixed(2)} ${cur}, media de 5 ${ma5.toFixed(2)} ${cur}, media de 200 ${ma200.toFixed(2)} ${cur}`;
  // Para comprar: el último precio en euros de la app (las órdenes van en euros).
  // El precio en directo si lo hay (las velas en euros de la app pueden ir un día o dos por detrás).
  const live = await prisma.market_instruments.findUnique({ where: { symbol: sym }, select: { live_price: true } });
  const eurClose = live?.live_price ?? (coins.find((c) => c.symbol === sym)?.candles ?? []).at(-1)?.c ?? close;

  // 1) El extra: fuera si ya se ha recuperado.
  if (extra.length && close > ma5) {
    for (const p of extra) {
      await closePosition(WS, p.id, def.key, "el rebote ya se ha recuperado");
      proposals.push(row("vender", p.quantity, `**Vende el extra de ${name}**: el precio ya ha vuelto sobre su media de 5 sesiones; el rebote ha cumplido. Se queda con la base.`, p.id));
    }
    actions.push(`vende el extra de ${sym}`);
  }
  // 2) La base: siempre dentro.
  if (!base.length) {
    // Con margen: el precio de ahora puede estar por encima del último cierre (la sesión ya ha abierto).
    const quantity = (equity * 0.95) / eurClose;
    const pos = await placeOrder(WS, null, { symbol: sym, direction: "long", quantity, stop: eurClose * 0.3, target: eurClose * 10, execution, fractional: true, signalKey: key("base"), maxHoldDays: null, notes: `${def.name}: la base, el índice comprado siempre`, source: "agente" }, def.key);
    proposals.push(row("comprar", quantity, `**Compra ${name}** con todo el dinero: es la base, que se queda siempre.`, pos.id));
    actions.push(`compra la base de ${sym}`);
  }
  // 3) El extra: dentro si cae fuerte sin romper la tendencia de fondo.
  if (!extra.length && r < RESORTE_RSI && close > ma200) {
    const quantity = equity / eurClose;
    const pos = await placeOrder(WS, null, { symbol: sym, direction: "long", quantity, stop: eurClose * 0.3, target: eurClose * 10, execution, fractional: true, margin: true, signalKey: key("extra"), maxHoldDays: null, notes: `${def.name}: el extra del rebote (x2 hasta que se recupere)`, source: "agente" }, def.key);
    proposals.push(row("comprar", quantity, `**Compra otro tanto de ${name}** (pasa a x2): ha caído fuerte en pocas sesiones (RSI de 2 sesiones ${r.toFixed(1).replace(".", ",")}) pero sigue sobre su media de 200. Lo venderá cuando vuelva sobre su media de 5.`, pos.id));
    actions.push(`compra el extra de ${sym}`);
  }
  const now = (await accountState(WS, def.key)).positions.filter((p) => (OPEN_STATUSES as readonly string[]).includes(p.status));
  const doubled = now.length > 1;
  const view = doubled
    ? `**x2 en el rebote.** ${nums}. Vende el extra al volver sobre la media de 5.`
    : r < RESORTE_RSI && close <= ma200
      ? `**x1.** Ha caído fuerte, pero está por debajo de su media de 200: no dobla. ${nums}.`
      : `**x1, esperando un rebote.** ${nums}. Dobla si el RSI baja de ${RESORTE_RSI} sin perder la media de 200.`;
  const run = await prisma.trading_committee_runs.create({
    data: {
      workspace_id: WS, agent: def.key, as_of: dayDate(dayKey(new Date(lastDay))), market_view: view,
      context: JSON.parse(JSON.stringify({ resorte: { rsi2: r, close, ma5, ma200, doubled } })), model: "reglas",
      proposals: { create: proposals },
    },
    include: { proposals: true },
  });
  for (const p of run.proposals) await replicate(def.key, p, equity, "now").catch(() => undefined);
  return { agent: def.key, mode: "ataque", actions };
}

export function chipModeOf(context: unknown): { mode: "ataque" | "defensa"; checks: { ok: boolean; text: string }[] } | null {
  const c = (context as { chip?: { mode?: string; checks?: { ok: boolean; text: string }[] } } | null)?.chip;
  if (!c || (c.mode !== "ataque" && c.mode !== "defensa")) return null;
  return { mode: c.mode, checks: Array.isArray(c.checks) ? c.checks : [] };
}
