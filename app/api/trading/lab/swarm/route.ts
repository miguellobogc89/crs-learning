// Simulación histórica de los ENJAMBRES: descarga velas de 1 h de Binance (datos públicos), ejecuta las tres
// variantes con la regla del escáner de ruido y guarda el resultado en trading_lab_results. Solo con sesión.
import { isOfficialDeployment, notOfficial } from "@/lib/app/official";
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { tickers } from "@/lib/trading/kamikaze/market";
import { venueCoverage } from "@/lib/trading/agents/venues";
import { BIG_COINS } from "@/lib/trading/kamikaze/roster";
import regimeDaily from "@/lib/trading/lab/regime-daily.json";
import { attackDays, dailyCorrelation, phaseDays, simulateSwarm, type Funding, type HBar, type PhaseRule, type SwarmVariant } from "@/lib/trading/lab/swarm";
import mlProbs from "@/lib/trading/lab/semaforo-ml.json";
import posicion from "@/lib/trading/lab/posicion.json";
import tendencia from "@/lib/trading/lab/tendencia.json";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const HOUR = 3_600_000;

async function klines(pair: string, from: number, to: number, interval = "1h"): Promise<HBar[]> {
  const step = interval === "1d" ? 24 * HOUR : HOUR;
  const out: HBar[] = [];
  let start = from;
  while (start < to) {
    const q = new URLSearchParams({ symbol: pair, interval, startTime: String(start), limit: "1000" });
    const res = await fetch(`https://data-api.binance.vision/api/v3/klines?${q}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`Binance ${res.status} ${pair}`);
    const rows = (await res.json()) as unknown[][];
    if (!rows.length) break;
    for (const k of rows) out.push({ t: Number(k[0]), o: Number(k[1]), h: Number(k[2]), l: Number(k[3]), c: Number(k[4]) });
    start = Number(rows[rows.length - 1][0]) + step;
    if (rows.length < 1000) break;
  }
  return out.filter((b) => b.t < to);
}

export async function GET(req: Request) {
  // Con sesión, o desde el cron diario de Vercel (Authorization: Bearer CRON_SECRET).
  const cron = !!process.env.CRON_SECRET && req.headers.get("authorization") === `Bearer ${process.env.CRON_SECRET}`;
  if (!cron && !(await auth())?.user?.id) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (cron && !isOfficialDeployment()) return notOfficial();
  const q = new URL(req.url).searchParams;
  // «desde=AAAA-MM-DD»: prueba fuera de muestra desde esa fecha hasta hoy (la usa el cron diario).
  const since = q.get("desde") && /^\d{4}-\d{2}-\d{2}$/.test(q.get("desde")!) ? Date.parse(`${q.get("desde")}T00:00:00Z`) : null;
  const days = since ? Math.max(1, Math.ceil((Date.now() - since) / (24 * HOUR))) : Math.min(365, Math.max(14, Number(q.get("dias")) || 180));
  // «hasta=AAAA-MM-DD»: simula el periodo que termina ese día (para probar otros años, como 2022).
  const until = q.get("hasta") && /^\d{4}-\d{2}-\d{2}$/.test(q.get("hasta")!) ? Date.parse(`${q.get("hasta")}T00:00:00Z`) + 24 * HOUR : Date.now();
  const to = Math.floor(Math.min(until, Date.now()) / HOUR) * HOUR;
  const from = since ?? to - days * 24 * HOUR;
  // Mismo universo que el escáner de hoy: monedas de Revolut X con más de 200.000 € de volumen, las 40 mayores.
  const [market, cov] = await Promise.all([tickers(), venueCoverage()]);
  const revx = cov?.find((v) => v.id === "revolutx")?.has ?? null;
  const pool = market.filter((t) => (!revx || revx.has(t.base)) && t.volume24h >= 200_000 && t.price > 0).sort((a, b) => b.volume24h - a.volume24h)
    .filter((t, i, all) => all.findIndex((x) => x.base === t.base) === i)
    .slice(0, 40);
  // Fuente de velas: USDT por defecto (historial completo y lo que mejor reproduce lo real: contraste del 8/12/2026,
  // +5,7 % simulado frente a +5,8 % real); «fuente=usdc» para los pares del escáner en vivo (en Binance les falta
  // historial: en 2022-2023 solo había 8-9 de las 12 monedas grandes).
  const usdt = q.get("fuente") !== "usdc";
  const bases = [...new Set([...pool.map((t) => t.base), ...BIG_COINS])];
  const pairOf = (base: string) => (usdt ? `${base}USDT` : pool.find((t) => t.base === base)?.pair ?? null);
  const btcPair = usdt ? "BTCUSDT" : market.find((t) => t.base === "BTC" && t.pair.endsWith("EUR"))?.pair ?? "BTCEUR";
  // «regla=rebotes»: cortos en el rebote de una caída; necesitan 20 días de velas antes para su media.
  const rebotes = q.get("regla") === "rebotes";
  // «regla=mercados» (10/12/2026): cada agente en cada tipo de mercado; necesita 8 días antes para clasificar el primero.
  const marketsRule = q.get("regla") === "mercados";
  // «regla=detectores» (10/12/2026): reglas que, mirando solo el pasado, deciden cada día si se permiten cortos.
  const detRule = q.get("regla") === "detectores";
  // «regla=detectores2» (13/12/2026): el freno H con algo más, para no apostar a la baja cuando el mercado rebota
  // tras una caída fuerte (la media de 20 días sigue arriba unas semanas y H deja cortos en plena recuperación).
  const det2Rule = q.get("regla") === "detectores2";
  // «regla=barridos» (13/12/2026): CENTINELA sin entrar en barridos (rompe el mínimo y vuelve a cerrar encima).
  const sweepRule = q.get("regla") === "barridos";
  // «regla=semaforo2» (13/12/2026): el freno H con información nueva para distinguir caída de rebote: funding medio
  // (¿todo el mundo en corto?), amplitud (cuántas monedas recuperan su media o suben) y volatilidad tras un desplome.
  const sem2Rule = q.get("regla") === "semaforo2";
  // «regla=asegurar» (11/12/2026): CENTINELA (stop ×2 + freno H) asegurando beneficio al ir un % a favor.
  const lockRule = q.get("regla") === "asegurar";
  const warmup = (q.get("regla") === "apalancamiento" ? 31 * 24 : rebotes || q.get("regla") === "detector" ? 21 * 24 : detRule || lockRule || det2Rule || sweepRule || sem2Rule ? 62 * 24 : marketsRule ? 8 * 24 : 24) * HOUR;
  const series = new Map<string, HBar[]>();
  const failed: string[] = [];
  for (let i = 0; i < bases.length; i += 8) {
    await Promise.all(bases.slice(i, i + 8).map(async (base) => {
      const pair = pairOf(base);
      if (!pair) return;
      try {
        const bars = await klines(pair, from - warmup, to);
        if (bars.length > 48) series.set(base, bars);
      } catch {
        failed.push(base);
      }
    }));
  }
  const btc = series.get("BTC") ?? (await klines(btcPair, from - warmup, to));
  // Fase del mercado de cada día (Detector B con Bitcoin diario: hacen falta 200 días previos).
  const daily = await klines(btcPair, from - 250 * 24 * HOUR, to, "1d");
  const attack = attackDays(daily);
  // Funding histórico de Kraken (perpetuos PF_<moneda>USD; Bitcoin es XBT) de las monedas con datos.
  const funding: Funding = new Map();
  const noFunding: string[] = [];
  for (const base of series.keys()) {
    try {
      const sym = `PF_${base === "BTC" ? "XBT" : base}USD`;
      const res = await fetch(`https://futures.kraken.com/derivatives/api/v3/historical-funding-rates?symbol=${sym}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
      const j = (await res.json()) as { rates?: { timestamp: string; relativeFundingRate: number }[] };
      if (!j.rates?.length) { noFunding.push(base); continue; }
      funding.set(base, new Map(j.rates.map((r) => [Math.floor(Date.parse(r.timestamp) / HOUR) * HOUR, Number(r.relativeFundingRate) || 0])));
    } catch {
      noFunding.push(base);
    }
  }
  // «regla=caidas»: AVALANCHA (cortos en caídas bruscas, en cualquier fase) en vez de ENJAMBRE.
  const crash = q.get("regla") === "caidas";
  const reb = (name: string, o: Partial<SwarmVariant>): SwarmVariant => ({ key: name, name, side: "rebote", regime: "defensa", coins: BIG_COINS, kraken: true, leverage: 1, ...o });
  // «regla=filtros»: ENJAMBRE x5 con frenos para los rebotes (entradas por hora, racha de stops, confirmación de Bitcoin).
  const filtros = q.get("regla") === "filtros";
  const ej = (name: string, o: Partial<SwarmVariant>): SwarmVariant => ({ key: name, name, side: "short", regime: "defensa", coins: BIG_COINS, kraken: true, leverage: 5, ...o });
  // «regla=funding»: ENJAMBRE x5 sin abrir cortos cuando todo el mundo ya está en corto (funding negativo) o tras una capitulación.
  const fundingRule = q.get("regla") === "funding";
  // «regla=apalancamiento»: ENJAMBRE con apalancamiento según la volatilidad frente a x5 fijo.
  const levRule = q.get("regla") === "apalancamiento";
  // «regla=stops» (9/12/2026): ENJAMBRE x3 como ahora frente a gestionar el stop cuando ya se gana (R = riesgo
  // inicial). Para las operaciones que van ganando, se giran y acaban saltando el stop en pérdida.
  const stopsRule = q.get("regla") === "stops";
  const e3 = (name: string, stopRule?: SwarmVariant["stopRule"]) => ej(name, { leverage: 3, maxPerHour: 3, stopRule });
  // «regla=tirocorto» (9/12/2026): stop y objetivo fijos y pegados a la entrada, cada uno en versión prudente
  // (si en la misma hora se tocan los dos, cuenta el stop) y optimista (cuenta el objetivo).
  const scalpRule = q.get("regla") === "tirocorto";
  const sc = (stopR: number, targetR: number): SwarmVariant[] => [
    { ...e3(`Stop ${stopR} R · objetivo ${targetR} R (prudente)`), scalp: { stopR, targetR } },
    { ...e3(`Stop ${stopR} R · objetivo ${targetR} R (optimista)`), scalp: { stopR, targetR, optimistic: true } },
  ];
  // «regla=ideas» (9/12/2026): ideas para sacar más de las caídas buenas y entrar menos en las falsas.
  const ideasRule = q.get("regla") === "ideas";
  const x3 = (name: string, o: Partial<SwarmVariant> = {}) => ej(name, { leverage: 3, maxPerHour: 3, ...o });
  // «regla=anadir» (9/12/2026): «añadir a la que funciona» a igualdad de riesgo (menos apalancamiento) y sus ajustes.
  const addRule = q.get("regla") === "anadir";
  // «regla=mas» (9/12/2026): las ideas que quedaban (tamaño según la confianza y segunda oportunidad), sobre OLEADA.
  const masRule = q.get("regla") === "mas";
  const ol = (name: string, o: Partial<SwarmVariant> = {}) => x3(name, { leverage: 2, pyramid: { armR: 1 }, ...o });
  // «regla=tiempo» (9/12/2026): stop con espacio al principio que vuelve a lo normal si con el tiempo no pasa nada,
  // y stops por ATR; siempre arriesgando los mismos euros que la regla.
  const timeRule = q.get("regla") === "tiempo";
  const w = (mul: number, hours?: number, linear?: boolean): SwarmVariant["wideStop"] => ({ mul, decay: hours ? { hours, to: 1, linear } : undefined });
  // «regla=atr» (9/12/2026): stop por ATR a 1,5, 2 y 2,5 en ENJAMBRE x3 y en OLEADA (¿mejora sin depender del número?).
  const atrRule = q.get("regla") === "atr";
  // «regla=defensas» (9/12/2026): (1) usar el barrido de cortos en Bitcoin para salir o no entrar, y (2) cubrir cada
  // corto con un largo en la moneda más fuerte (o en Bitcoin). La señal se calculó con datos de Binance (interés
  // abierto y funding) y está guardada en trading_lab_results «btc-barrido-senal».
  const defRule = q.get("regla") === "defensas";
  let sqStrong = new Set<number>(), sqSoft = new Set<number>();
  if (defRule) {
    const row = await prisma.$queryRaw<{ result: { fuerte: number[]; suave: number[] } }[]>`SELECT result FROM trading_lab_results WHERE name = 'btc-barrido-senal' ORDER BY created_at DESC LIMIT 1`;
    sqStrong = new Set(row[0]?.result.fuerte ?? []);
    sqSoft = new Set(row[0]?.result.suave ?? []);
  }
  const sq = (mode: "close" | "losers" | "none", blockHours?: number, soft = false) => ({ squeeze: { hours: soft ? sqSoft : sqStrong, mode, blockHours } });
  // «regla=deslizamiento» (10/12/2026): ENJAMBRE x3 y OLEADA cobrando un deslizamiento en las salidas por stop y en el
  // corto añadido de OLEADA (0 %, 0,05 %, 0,1 %, 0,2 % y 0,3 %): ¿a partir de qué coste dejan de ganar?
  const slipRule = q.get("regla") === "deslizamiento";
  const SLIPS = [0, 0.0005, 0.001, 0.002, 0.003];
  const pctTxt = (x: number) => `${(x * 100).toLocaleString("es-ES", { maximumFractionDigits: 2 })} %`;
  // «regla=costes» (10/12/2026): formas de pagar menos deslizamiento, todas con el deslizamiento real medido (0,18 %).
  // Los peores cierres llegan cuando sube todo el mercado y saltan muchos stops a la vez.
  const costRule = q.get("regla") === "costes";
  const RS = 0.0018;
  // «regla=regimen» (10/12/2026): ENJAMBRE x3 operando siempre frente a solo cuando la nota del mercado cripto (skill
  // crypto-regime-analyzer) marca miedo (nota baja), con el deslizamiento real. Notas en lib/trading/lab/regime-daily.json.
  const regimeRule = q.get("regla") === "regimen";
  const regimeScores = new Map<string, number>();
  if (regimeRule) {
    const d0 = Date.parse(`${regimeDaily.start}T00:00:00Z`);
    regimeDaily.scores.forEach((v, i) => regimeScores.set(new Date(d0 + i * 86_400_000).toISOString().slice(0, 10), v));
  }
  // «regla=recompra» (10/12/2026): stop apretado que asegura ganancia y, si salta, «línea imaginaria» para volver a
  // entrar si la moneda vuelve a perderla (mínimo marcado, precio de salida o precio de entrada), con deslizamiento real.
  const rebuyRule = q.get("regla") === "recompra";
  // «regla=recoger» (10/12/2026): recoger beneficio con orden límite (maker, sin deslizamiento) a 0,5R, 0,75R, 1R o
  // +0,5 %/+1 %, sin tocar el stop; y cierre por tiempo si a las 4 h no ha ido +0,5R. Con velas de 1 h, prudente
  // (stop primero) y optimista (objetivo primero): la verdad queda entre las dos. Con deslizamiento real.
  const collectRule = q.get("regla") === "recoger";
  const tight = { breakeven: { armR: 0.5 }, tighten: { armR: 0.5, trailR: 0.5 } };
  const tightBe1 = { breakeven: { armR: 1 } };
  const gate = (max: number) => ({ scoreGate: { scores: regimeScores, max } });
  const tpPair = (label: string, tp: { atR?: number; pct?: number }, extra: Partial<SwarmVariant> = {}) => [
    x3(`${label} · prudente`, { slippage: RS, takeProfit: tp, ...extra }),
    x3(`${label} · optimista`, { slippage: RS, takeProfit: { ...tp, optimistic: true }, ...extra }),
  ];
  // «regla=parte» (10/12/2026): recoger solo una parte con orden límite y dejar correr el resto.
  const partRule = q.get("regla") === "parte";
  // Sin freno de fase (regime: undefined): operan todos los días, para ver en qué mercado gana y pierde cada uno.
  const all = (v: SwarmVariant): SwarmVariant => ({ ...v, regime: undefined });
  const variants: SwarmVariant[] = marketsRule
    ? [
        all(x3("ENJAMBRE x3 (cortos)", { slippage: RS })),
        all(x3("ENJAMBRE x3 stop ×2 (cortos)", { slippage: RS, wideStop: { mul: 2 } })),
        all(ol("OLEADA (cortos, añade)", { slippage: RS })),
        all(reb("REBOTE (cortos tras rebote)", { split: true, slippage: RS })),
        { key: "ruido-largo", name: "RUIDO (largos en el rango)", side: "long", coins: BIG_COINS },
        { key: "rupturas", name: "RUPTURAS (largos al romper)", side: "breakout", coins: BIG_COINS },
        x3("ENJAMBRE x3 con su freno de fase actual", { slippage: RS }),
      ]
    : partRule
    ? [
        x3("ENJAMBRE x3 · deslizamiento real (referencia)", { slippage: RS }),
        x3("ENJAMBRE x3 stop ×2 (referencia)", { slippage: RS, wideStop: { mul: 2 } }),
        x3("Mitad a 0,5R, resto igual", { slippage: RS, partialTp: { atR: 0.5, frac: 0.5 } }),
        x3("Mitad a 0,5R, resto a la entrada", { slippage: RS, partialTp: { atR: 0.5, frac: 0.5, beAfter: true } }),
        x3("Mitad a 1R, resto igual", { slippage: RS, partialTp: { atR: 1, frac: 0.5 } }),
        x3("Mitad a 1R, resto a la entrada", { slippage: RS, partialTp: { atR: 1, frac: 0.5, beAfter: true } }),
        x3("Un tercio a 0,5R, resto igual", { slippage: RS, partialTp: { atR: 0.5, frac: 1 / 3 } }),
        x3("Stop ×2 + mitad a 0,5R, resto igual", { slippage: RS, wideStop: { mul: 2 }, partialTp: { atR: 0.5, frac: 0.5 } }),
        x3("Stop ×2 + mitad a 0,5R, resto a la entrada", { slippage: RS, wideStop: { mul: 2 }, partialTp: { atR: 0.5, frac: 0.5, beAfter: true } }),
        x3("Stop ×2 + mitad a 1R, resto igual", { slippage: RS, wideStop: { mul: 2 }, partialTp: { atR: 1, frac: 0.5 } }),
        x3("Stop ×2 + mitad a 1R, resto a la entrada", { slippage: RS, wideStop: { mul: 2 }, partialTp: { atR: 1, frac: 0.5, beAfter: true } }),
        x3("Stop ×2 + un tercio a 1R, resto igual", { slippage: RS, wideStop: { mul: 2 }, partialTp: { atR: 1, frac: 1 / 3 } }),
      ]
    : collectRule
    ? [
        x3("ENJAMBRE x3 · deslizamiento real (referencia)", { slippage: RS }),
        x3("ENJAMBRE x3 stop ×2 (referencia)", { slippage: RS, wideStop: { mul: 2 } }),
        ...tpPair("Recoger a 0,5R", { atR: 0.5 }),
        ...tpPair("Recoger a 0,75R", { atR: 0.75 }),
        ...tpPair("Recoger a 1R", { atR: 1 }),
        ...tpPair("Recoger a +0,5 %", { pct: 0.5 }),
        ...tpPair("Recoger a +1 %", { pct: 1 }),
        x3("Cerrar a las 4 h si no ha ido +0,5R", { slippage: RS, timeExit: { hours: 4, needR: 0.5 } }),
        x3("Cerrar a las 8 h si no ha ido +0,5R", { slippage: RS, timeExit: { hours: 8, needR: 0.5 } }),
        ...tpPair("Stop ×2 + recoger a 0,5R", { atR: 0.5 }, { wideStop: { mul: 2 } }),
        ...tpPair("Stop ×2 + recoger a 1R", { atR: 1 }, { wideStop: { mul: 2 } }),
      ]
    : rebuyRule
    ? [
        x3("ENJAMBRE x3 · deslizamiento real (referencia)", { slippage: RS }),
        x3("ENJAMBRE x3 stop ×2 (referencia)", { slippage: RS, wideStop: { mul: 2 } }),
        x3("A · Stop a la entrada al ganar 1R", { slippage: RS, stopRule: tightBe1 }),
        x3("A · Stop apretado (asegura al ganar 0,5R, sigue a 0,5R)", { slippage: RS, stopRule: tight }),
        x3("B · Apretado + recompra si pierde el mínimo (6 h)", { slippage: RS, stopRule: tight, reentry: { hours: 6, line: "low" } }),
        x3("B · Apretado + recompra si pierde el mínimo (24 h)", { slippage: RS, stopRule: tight, reentry: { hours: 24, line: "low" } }),
        x3("B · Apretado + recompra si baja de donde salió (6 h)", { slippage: RS, stopRule: tight, reentry: { hours: 6, line: "exit" } }),
        x3("B · Apretado + recompra si baja de donde salió (24 h)", { slippage: RS, stopRule: tight, reentry: { hours: 24, line: "exit" } }),
        x3("B · Apretado + recompra si baja de la entrada (24 h)", { slippage: RS, stopRule: tight, reentry: { hours: 24, line: "entry" } }),
        x3("C · Entrada a 1R + recompra si pierde el mínimo (24 h)", { slippage: RS, stopRule: tightBe1, reentry: { hours: 24, line: "low" } }),
        x3("C · Entrada a 1R + recompra si baja de donde salió (24 h)", { slippage: RS, stopRule: tightBe1, reentry: { hours: 24, line: "exit" } }),
        x3("D · Normal + recompra si baja de donde salió (24 h)", { slippage: RS, reentry: { hours: 24, line: "exit" } }),
      ]
    : regimeRule
    ? [
        x3("ENJAMBRE x3 · siempre (deslizamiento real)", { slippage: 0.0018 }),
        ...[20, 25, 30, 35, 40, 50].map((m) => x3(`Solo con nota ≤ ${m}`, { slippage: 0.0018, ...gate(m) })),
      ]
    : costRule
    ? [
        x3("ENJAMBRE x3 · sin deslizamiento (referencia)"),
        x3("ENJAMBRE x3 · deslizamiento real", { slippage: RS }),
        x3("1 · Máx. 5 cortos abiertos a la vez", { slippage: RS, maxOpen: 5 }),
        x3("1 · Máx. 3 cortos abiertos a la vez", { slippage: RS, maxOpen: 3 }),
        x3("1 · Máx. 1 corto nuevo por hora", { slippage: RS, maxPerHour: 1 }),
        x3("2 · Stop ×1,5 más lejos (mismos euros en riesgo)", { slippage: RS, wideStop: { mul: 1.5 } }),
        x3("2 · Stop ×2 más lejos (mismos euros en riesgo)", { slippage: RS, wideStop: { mul: 2 } }),
        x3("2 · Stop ×3 más lejos (mismos euros en riesgo)", { slippage: RS, wideStop: { mul: 3 } }),
        x3("3 · Todos fuera si Bitcoin rebota +2 % del mínimo", { slippage: RS, groupExitPct: 2 }),
        x3("3 · Todos fuera si Bitcoin rebota +3 % del mínimo", { slippage: RS, groupExitPct: 3 }),
        x3("3 · Pausa 24 h tras 3 stops seguidos", { slippage: RS, streakPause: { stops: 3, hours: 24 } }),
        x3("2+1 · Stop ×2 + máx. 5 abiertos", { slippage: RS, wideStop: { mul: 2 }, maxOpen: 5 }),
        ol("OLEADA · sin deslizamiento (referencia)"),
        ol("OLEADA · deslizamiento real", { slippage: RS }),
        ol("OLEADA · stop ×1,5 más lejos", { slippage: RS, wideStop: { mul: 1.5 } }),
        ol("OLEADA · stop ×2 más lejos", { slippage: RS, wideStop: { mul: 2 } }),
        ol("OLEADA · máx. 5 abiertos", { slippage: RS, maxOpen: 5 }),
        ol("OLEADA · todos fuera si Bitcoin rebota +3 %", { slippage: RS, groupExitPct: 3 }),
      ]
    : slipRule
    ? [
        ...SLIPS.map((s) => x3(`ENJAMBRE x3 · deslizamiento ${pctTxt(s)}`, { slippage: s })),
        ...SLIPS.map((s) => ol(`OLEADA · deslizamiento ${pctTxt(s)}`, { slippage: s })),
      ]
    : defRule
    ? [
        x3("ENJAMBRE x3 · como ahora"),
        x3("1 · Barrido: cierra todos los cortos", sq("close")),
        x3("1 · Barrido: cierra los que no van ganando", sq("losers")),
        x3("1 · Barrido: sin cortos nuevos 12 h", sq("none", 12)),
        x3("1 · Barrido: cierra todos + sin nuevos 12 h", sq("close", 12)),
        x3("1 · Barrido (señal suave): cierra todos", sq("close", undefined, true)),
        x3("2 · Cobertura en la más fuerte", { hedge: "strongest" }),
        x3("2 · Cobertura en la más fuerte, mitad de tamaño", { hedge: "strongest", size: 0.05 }),
        x3("2 · Cobertura con Bitcoin, mitad de tamaño", { hedge: "btc", size: 0.05 }),
        x3("1+2 · Cobertura (mitad) + barrido cierra todos", { hedge: "strongest", size: 0.05, ...sq("close") }),
        ol("OLEADA · como ahora"),
        ol("OLEADA · barrido: cierra todos", sq("close")),
        ol("OLEADA · barrido: cierra los que no ganan + sin nuevos 12 h", sq("losers", 12)),
        ol("OLEADA · cobertura en la más fuerte, mitad de tamaño", { hedge: "strongest", size: 0.05 }),
      ]
    : atrRule
    ? [
        x3("ENJAMBRE x3 · como ahora"),
        x3("ENJAMBRE x3 · stop a 1,5 ATR", { wideStop: { mul: 1, atr: 1.5 } }),
        x3("ENJAMBRE x3 · stop a 2 ATR", { wideStop: { mul: 1, atr: 2 } }),
        x3("ENJAMBRE x3 · stop a 2,5 ATR", { wideStop: { mul: 1, atr: 2.5 } }),
        ol("OLEADA · como ahora"),
        ol("OLEADA · stop a 1,5 ATR", { wideStop: { mul: 1, atr: 1.5 } }),
        ol("OLEADA · stop a 2 ATR", { wideStop: { mul: 1, atr: 2 } }),
        ol("OLEADA · stop a 2,5 ATR", { wideStop: { mul: 1, atr: 2.5 } }),
      ]
    : timeRule
    ? [
        x3("x3 · como ahora"),
        x3("Stop ×1,5 siempre", { wideStop: w(1.5) }),
        x3("Stop ×2 siempre", { wideStop: w(2) }),
        x3("Stop ×1,5 → normal a las 12 h", { wideStop: w(1.5, 12) }),
        x3("Stop ×2 → normal a las 6 h", { wideStop: w(2, 6) }),
        x3("Stop ×2 → normal a las 12 h", { wideStop: w(2, 12) }),
        x3("Stop ×2 → normal a las 24 h", { wideStop: w(2, 24) }),
        x3("Stop ×2 → normal poco a poco en 24 h", { wideStop: w(2, 24, true) }),
        x3("Stop ×3 → normal a las 12 h", { wideStop: w(3, 12) }),
        x3("Stop a 2 ATR", { wideStop: { mul: 1, atr: 2 } }),
        x3("Stop a 3 ATR", { wideStop: { mul: 1, atr: 3 } }),
        x3("Stop a 3 ATR → 1,5 ATR a las 12 h", { wideStop: { mul: 1, atr: 3, decay: { hours: 12, to: 0.5 } } }),
        ol("OLEADA"),
        ol("OLEADA + stop ×2 → normal a las 12 h", { wideStop: w(2, 12) }),
        ol("OLEADA + stop a 3 ATR → 1,5 ATR a las 12 h", { wideStop: { mul: 1, atr: 3, decay: { hours: 12, to: 0.5 } } }),
      ]
    : masRule
    ? [
        x3("ENJAMBRE x3 · como ahora"),
        ol("OLEADA (x2 + añadir al ganar 1 R)"),
        ol("OLEADA · tamaño según la confianza (×1,5 / ×0,5)", { confidence: { boost: 1.5, cut: 0.5, btcDropPct: 2 } }),
        ol("OLEADA · tamaño según la confianza (×2 / ×0,5)", { confidence: { boost: 2, cut: 0.5, btcDropPct: 2 } }),
        ol("OLEADA · solo más grande con confianza (×1,5)", { confidence: { boost: 1.5, cut: 1, btcDropPct: 2 } }),
        ol("OLEADA · solo más pequeño sin confianza (×0,5)", { confidence: { boost: 1, cut: 0.5, btcDropPct: 2 } }),
        ol("OLEADA · segunda oportunidad (6 h)", { reentry: { hours: 6 } }),
        ol("OLEADA · segunda oportunidad (24 h)", { reentry: { hours: 24 } }),
        ol("OLEADA · confianza ×1,5/×0,5 + segunda oportunidad 24 h", { confidence: { boost: 1.5, cut: 0.5, btcDropPct: 2 }, reentry: { hours: 24 } }),
        x3("ENJAMBRE x3 · segunda oportunidad (24 h)", { reentry: { hours: 24 } }),
        x3("ENJAMBRE x3 · tamaño según la confianza (×1,5 / ×0,5)", { confidence: { boost: 1.5, cut: 0.5, btcDropPct: 2 } }),
      ]
    : addRule
    ? [
        x3("x3 · como ahora"),
        x3("x4 · como ahora (más apalancamiento, para comparar)", { leverage: 4 }),
        x3("x3 · añadir al ganar 1 R", { pyramid: { armR: 1 } }),
        x3("x2,5 · añadir al ganar 1 R", { leverage: 2.5, pyramid: { armR: 1 } }),
        x3("x2 · añadir al ganar 1 R", { leverage: 2, pyramid: { armR: 1 } }),
        x3("x3 · añadir la mitad al ganar 1 R", { pyramid: { armR: 1, sizeFactor: 0.5 } }),
        x3("x3 · añadir al ganar 0,75 R", { pyramid: { armR: 0.75 } }),
        x3("x3 · añadir al ganar 1,5 R", { pyramid: { armR: 1.5 } }),
        x3("x3 · añadir dos veces (1 R y 2 R)", { pyramid: { armR: 1, maxAdds: 2 } }),
        x3("x2 · añadir dos veces (1 R y 2 R)", { leverage: 2, pyramid: { armR: 1, maxAdds: 2 } }),
        x3("x3 · añadir dos veces, la mitad cada vez", { pyramid: { armR: 1, maxAdds: 2, sizeFactor: 0.5 } }),
      ]
    : ideasRule
    ? [
        x3("x3 · como ahora"),
        x3("1 · Añadir a la que funciona (al ganar 1 R)", { pyramid: { armR: 1 } }),
        x3("1 · Añadir a la que funciona (al ganar 2 R)", { pyramid: { armR: 2 } }),
        x3("2 · Dejar correr (desde 3 R, stop a 2 R del mínimo)", { letRun: { armR: 3, trailR: 2 } }),
        x3("2 · Dejar correr (desde 2 R, stop a 1,5 R del mínimo)", { letRun: { armR: 2, trailR: 1.5 } }),
        x3("3 · Salir en el pánico (moneda −12 % en 24 h)", { panicExitPct: 12 }),
        x3("3 · Salir en el pánico (moneda −18 % en 24 h)", { panicExitPct: 18 }),
        x3("4 · Las más débiles primero", { weakest: true }),
        x3("4 · Las 3 más débiles, 20 % cada una", { weakest: true, maxOpen: 3, size: 0.2 }),
        x3("4 · Las 2 más débiles, 30 % cada una", { weakest: true, maxOpen: 2, size: 0.3 }),
        x3("5 · Solo si 3+ monedas rompen a la vez", { breadth: 3 }),
        x3("5 · Solo si 4+ monedas rompen a la vez", { breadth: 4 }),
        x3("5 · Solo si 6+ monedas rompen a la vez", { breadth: 6 }),
        x3("8 · Todos fuera si Bitcoin rebota +3 % del mínimo", { groupExitPct: 3 }),
        x3("8 · Todos fuera si Bitcoin rebota +5 % del mínimo", { groupExitPct: 5 }),
        x3("9 · Solo de 13 a 21 h UTC, entre semana", { activeHours: { from: 13, to: 21, weekdays: true } }),
        x3("9 · Sin fines de semana", { activeHours: { from: 0, to: 24, weekdays: true } }),
        x3("1+5 · Añadir (1 R) + 4+ monedas", { pyramid: { armR: 1 }, breadth: 4 }),
        x3("1+4 · Añadir (1 R) + las más débiles", { pyramid: { armR: 1 }, weakest: true }),
        x3("4+5 · Las 3 más débiles (20 %) + 4+ monedas", { weakest: true, maxOpen: 3, size: 0.2, breadth: 4 }),
      ]
    : scalpRule
    ? [
        e3("x3 · como ahora"),
        e3("Stop a la entrada nada más ir ganando (0,25 R)", { breakeven: { armR: 0.25 } }),
        ...sc(0.25, 0.25),
        ...sc(0.25, 0.5),
        ...sc(0.5, 0.5),
        ...sc(0.5, 1),
        ...sc(1, 0.5),
        ...sc(1, 1),
      ]
    : stopsRule
    ? [
        e3("x3 · como ahora (stop a medio rango del mínimo)"),
        e3("Stop a la entrada al ganar 0,5 R", { breakeven: { armR: 0.5 } }),
        e3("Stop a la entrada al ganar 1 R", { breakeven: { armR: 1 } }),
        e3("Stop a la entrada al ganar 1,5 R", { breakeven: { armR: 1.5 } }),
        e3("Stop a la entrada al ganar 2 R", { breakeven: { armR: 2 } }),
        e3("Al ganar 1 R, stop a 0,5 R del mínimo", { tighten: { armR: 1, trailR: 0.5 } }),
        e3("Al ganar 2 R, stop a 0,5 R del mínimo", { tighten: { armR: 2, trailR: 0.5 } }),
        e3("Al ganar 2 R, stop a 1 R del mínimo", { tighten: { armR: 2, trailR: 1 } }),
        e3("Mitad cerrada al ganar 1 R", { partial: { atR: 1 } }),
        e3("Mitad cerrada al ganar 2 R", { partial: { atR: 2 } }),
        e3("Mitad al ganar 1 R + stop a la entrada", { partial: { atR: 1 }, breakeven: { armR: 1 } }),
      ]
    : levRule
    ? [
        ej("x5 fijo, máx. 3/h (como ahora)", { maxPerHour: 3 }),
        ej("x2-x5 según volatilidad de BTC (base x4)", { maxPerHour: 3, dynamicLeverage: { base: 4, min: 2, max: 5, basis: "btc" } }),
        ej("x2-x5 según volatilidad de cada moneda (base x4)", { maxPerHour: 3, dynamicLeverage: { base: 4, min: 2, max: 5, basis: "coin" } }),
        ej("x3-x7 según volatilidad de BTC (base x5)", { maxPerHour: 3, dynamicLeverage: { base: 5, min: 3, max: 7, basis: "btc" } }),
        ej("x3-x7 según volatilidad de cada moneda (base x5)", { maxPerHour: 3, dynamicLeverage: { base: 5, min: 3, max: 7, basis: "coin" } }),
        ej("x3 fijo, máx. 3/h (referencia)", { maxPerHour: 3, leverage: 3 }),
      ]
    : fundingRule
    ? [
        ej("ENJAMBRE 5x (sin límite por hora)", {}),
        ej("5x · máx. 3 por hora (como ahora)", { maxPerHour: 3 }),
        ej("máx. 3/h · sin cortos si el funding de BTC es negativo", { maxPerHour: 3, fundingFilter: "btc" }),
        ej("máx. 3/h · sin cortos si el funding de la moneda es negativo", { maxPerHour: 3, fundingFilter: "coin" }),
        ej("máx. 3/h · sin cortos tras caer BTC >15 % en 3 días", { maxPerHour: 3, capitulationPct: 15 }),
        ej("máx. 3/h · sin cortos tras caer BTC >10 % en 3 días", { maxPerHour: 3, capitulationPct: 10 }),
        ej("máx. 3/h · funding de BTC + caída >15 %", { maxPerHour: 3, fundingFilter: "btc", capitulationPct: 15 }),
        ej("sin límite · sin cortos si el funding de BTC es negativo", { fundingFilter: "btc" }),
      ]
    : filtros
    ? [
        ej("ENJAMBRE 5x (tal cual)", {}),
        ej("5x · máx. 3 por hora", { maxPerHour: 3 }),
        ej("5x · máx. 2 por hora", { maxPerHour: 2 }),
        ej("5x · pausa 24 h tras 3 stops", { streakPause: { stops: 3, hours: 24 } }),
        ej("5x · pausa 48 h tras 3 stops", { streakPause: { stops: 3, hours: 48 } }),
        ej("5x · solo si BTC está abajo", { btcConfirm: true }),
        ej("5x · máx. 3 por hora + pausa 24 h", { maxPerHour: 3, streakPause: { stops: 3, hours: 24 } }),
        ej("5x · los tres frenos", { maxPerHour: 3, streakPause: { stops: 3, hours: 24 }, btcConfirm: true }),
        ej("5x · máx. 3 abiertos a la vez", { maxOpen: 3 }),
        ej("5x · máx. 2 abiertos a la vez", { maxOpen: 2 }),
        ej("3x · máx. 3 abiertos a la vez", { leverage: 3, maxOpen: 3 }),
        ej("ENJAMBRE 1x (tal cual)", { leverage: 1 }),
        ej("1x · los tres frenos", { leverage: 1, maxPerHour: 3, streakPause: { stops: 3, hours: 24 }, btcConfirm: true }),
      ]
    : rebotes
    ? [
        reb("REBOTE 1x (rebote 5-10 %, mitad al mínimo)", { split: true }),
        reb("REBOTE 1x (rebote 5-10 %, todo con stop que baja)", { split: false }),
        reb("REBOTE 1x (rebote 3-12 %, mitad al mínimo)", { split: true, rebote: { minBouncePct: 3, maxBouncePct: 12 } }),
        reb("REBOTE 2x (rebote 5-10 %, mitad al mínimo)", { split: true, leverage: 2 }),
        { key: "enjambre-x1", name: "ENJAMBRE 1x (comparación)", side: "short", regime: "defensa", coins: BIG_COINS, kraken: true, leverage: 1 },
      ]
    : crash
    ? [1, 2, 3].map((leverage) => ({
        key: `avalancha-x${leverage}`,
        name: `AVALANCHA ${leverage}x (grandes, caídas bruscas, Kraken)`,
        side: "caida" as const,
        coins: BIG_COINS,
        kraken: true,
        leverage,
      }))
    : [1, 2, 3, 5, 10].map((leverage) => ({
    key: `enjambre-x${leverage}`,
    name: `ENJAMBRE ${leverage}x (grandes, defensa, Kraken)`,
    side: "short" as const,
    regime: "defensa" as const,
    coins: BIG_COINS,
    kraken: true,
    leverage,
  }));
  // «regla=detector»: ENJAMBRE x5 (como ahora) con cada detector de fase, y cuántos días marca defensa cada uno.
  const detector = q.get("regla") === "detector";
  const rules: PhaseRule[] = ["actual", "bajo200", "bajo200-bajando", "cruce"];
  const fromDay = new Date(from).toISOString().slice(0, 10);
  const phases = detector ? rules.map((rule) => ({ rule, map: phaseDays(daily, rule) })) : [];
  const detectorDays = phases.map(({ rule, map }) => ({ rule, defenseDays: [...map.entries()].filter(([d, on]) => d >= fromDay && on === false).length }));
  // Índice de las monedas a partes iguales (nivel a la apertura de cada día UTC) y tipo de mercado de cada día mirando
  // lo que pasó de verdad (del día −7 al +7): caída fuerte ≤ −15 %, caída ≤ −5 %, lateral, subida ≥ +5 %, subida fuerte ≥ +15 %.
  const marketIndex = () => {
    const DAY = 24 * HOUR;
    const dayIdx = new Map<number, number[]>();
    for (const bars of series.values()) {
      const first = new Map<number, number>();
      for (const b of bars) if (b.t % DAY === 0) first.set(b.t, b.o);
      for (const [d, o] of first) {
        const prev = first.get(d - DAY);
        if (prev && prev > 0) (dayIdx.get(d) ?? dayIdx.set(d, []).get(d)!).push(o / prev);
      }
    }
    const dayList = [...dayIdx.keys()].sort((a, b) => a - b);
    const idxv = new Map<number, number>();
    let lvl = 1;
    for (const d of dayList) {
      const xs = dayIdx.get(d)!;
      lvl *= xs.reduce((a, x) => a + x, 0) / xs.length;
      idxv.set(d, lvl);
    }
    const label = new Map<string, string>();
    for (const d of dayList) {
      const a = idxv.get(d - 7 * DAY), b = idxv.get(d + 7 * DAY);
      if (!a || !b) continue;
      const r = (b / a - 1) * 100;
      label.set(new Date(d).toISOString().slice(0, 10), r <= -15 ? "caída fuerte" : r <= -5 ? "caída" : r < 5 ? "lateral" : r < 15 ? "subida" : "subida fuerte");
    }
    return { DAY, dayList, idxv, label };
  };
  // Detectores: true = «ataque» (no se abren cortos), false = «defensa» (se permiten). Con datos hasta la apertura del día.
  const detMaps: { name: string; map: Map<string, boolean> }[] = [];
  // «alcistas» (13/12/2026): días en que se dejan abrir largos (true = sí) y el freno H v3 de los cortos.
  const longMaps: { name: string; map: Map<string, boolean> }[] = [];
  let hv3Map: Map<string, boolean> | undefined;
  // «tendencia» (14/12/2026): otros frenos de CENTINELA para comparar con H v3 (true = sin cortos).
  const cenMaps: { name: string; map: Map<string, boolean> }[] = [];
  // «largos» (15/12/2026): CENTINELA de largos (true = no opera ese día) y las series dadas la vuelta.
  const longCen: { name: string; map: Map<string, boolean> }[] = [];
  let invSeries: Map<string, HBar[]> | undefined;
  let invBtc: HBar[] | undefined;
  let invFunding: Funding | undefined;
  // «lateral» (15/12/2026): días en que el semáforo no ve ni cortos (H v3) ni tramo de subida (true = lateral).
  let latDays: Map<string, boolean> | undefined;
  // «alcistas»: TRAMOS (13/12/2026), largo de días/semanas: los días permitidos compra las monedas (todas, o solo las
  // que están sobre su media de 20 días) y las mantiene; paga 0,2 % por lado en lo que cambia la cartera.
  const tramos: { variant: string; returnPct: number; maxDrawdownPct: number; trades: number; winRatePct: number; final: number }[] = [];
  let detStats: unknown = null;
  if (detRule || lockRule || det2Rule || sweepRule || sem2Rule) {
    const { DAY, dayList, idxv, label } = marketIndex();
    const key = (d: number) => new Date(d).toISOString().slice(0, 10);
    const ret = (d: number, n: number) => {
      const a = idxv.get(d - n * DAY), b = idxv.get(d);
      return a && b ? b / a - 1 : null;
    };
    const ma = (d: number, n: number) => {
      let s = 0;
      for (let i = 1; i <= n; i++) {
        const v = idxv.get(d - i * DAY);
        if (!v) return null;
        s += v;
      }
      return s / n;
    };
    const mk = (name: string, allow: (d: number) => boolean | null) => {
      const map = new Map<string, boolean>();
      for (const d of dayList) {
        const a = allow(d);
        if (a !== null) map.set(key(d), !a);
      }
      detMaps.push({ name, map });
    };
    mk("A · índice cae en 7 días", (d) => { const r = ret(d, 7); return r === null ? null : r < 0; });
    mk("B · índice cae en 3 días", (d) => { const r = ret(d, 3); return r === null ? null : r < 0; });
    mk("C · índice bajo su media de 20 días", (d) => { const m = ma(d, 20); return m === null ? null : idxv.get(d)! < m; });
    mk("D · índice bajo su media de 10 días", (d) => { const m = ma(d, 10); return m === null ? null : idxv.get(d)! < m; });
    mk("E · no ha subido más de un 5 % en 7 días", (d) => { const r = ret(d, 7); return r === null ? null : r < 0.05; });
    mk("F · ayer no subió más de un 2 %", (d) => { const r = ret(d, 1); return r === null ? null : r < 0.02; });
    mk("G · bajo su media de 20 días y cae en 3", (d) => { const m = ma(d, 20), r = ret(d, 3); return m === null || r === null ? null : idxv.get(d)! < m && r < 0; });
    mk("H · bajo su media de 20 días y ayer no subió un 2 %", (d) => { const m = ma(d, 20), r = ret(d, 1); return m === null || r === null ? null : idxv.get(d)! < m && r < 0.02; });
    if (det2Rule) {
      const h = (d: number) => { const m = ma(d, 20), r = ret(d, 1); return m === null || r === null ? null : idxv.get(d)! < m && r < 0.02; };
      const low = (d: number, n: number) => {
        let m = Infinity;
        for (let i = 0; i <= n; i++) {
          const v = idxv.get(d - i * DAY);
          if (!v) return null;
          m = Math.min(m, v);
        }
        return m;
      };
      const both = (a: boolean | null, b: boolean | null) => (a === null || b === null ? null : a && b);
      mk("H+ · y cae en 7 días", (d) => { const r = ret(d, 7); return both(h(d), r === null ? null : r < 0); });
      mk("H+ · y cae en 3 días", (d) => { const r = ret(d, 3); return both(h(d), r === null ? null : r < 0); });
      mk("H+ · y bajo su media de 10 días", (d) => { const m = ma(d, 10); return both(h(d), m === null ? null : idxv.get(d)! < m); });
      mk("H+ · y no ha rebotado un 5 % desde su mínimo de 10 días", (d) => { const l = low(d, 10); return both(h(d), l === null ? null : idxv.get(d)! / l < 1.05); });
      mk("H+ · y no ha rebotado un 8 % desde su mínimo de 10 días", (d) => { const l = low(d, 10); return both(h(d), l === null ? null : idxv.get(d)! / l < 1.08); });
      mk("H+ · y no ha rebotado un 8 % desde su mínimo de 20 días", (d) => { const l = low(d, 20); return both(h(d), l === null ? null : idxv.get(d)! / l < 1.08); });
      mk("I · bajo su media de 10 días y ayer no subió un 2 %", (d) => { const m = ma(d, 10), r = ret(d, 1); return m === null || r === null ? null : idxv.get(d)! < m && r < 0.02; });
    }
    if (sem2Rule) {
      const h = (d: number) => { const m = ma(d, 20), r = ret(d, 1); return m === null || r === null ? null : idxv.get(d)! < m && r < 0.02; };
      // Cierre diario de cada moneda (la última vela de 1 h del día).
      const closes = new Map<string, Map<number, number>>();
      for (const [b, bars] of series) {
        const m = new Map<number, number>();
        for (const x of bars) if ((x.t + HOUR) % DAY === 0) m.set(x.t + HOUR - DAY, x.c);
        closes.set(b, m);
      }
      // Funding medio por moneda en los `days` días antes de d (suma de los tramos de cada moneda, media entre monedas).
      const fund = (d: number, days: number) => {
        const xs: number[] = [];
        for (const f of funding.values()) {
          let sum = 0, n = 0;
          for (let t = d - days * DAY; t < d; t += HOUR) {
            const v = f.get(t);
            if (v !== undefined) { sum += v; n++; }
          }
          if (n >= days * 2) xs.push(sum);
        }
        return xs.length >= 5 ? xs.reduce((a, v) => a + v, 0) / xs.length : null;
      };
      // Parte de las monedas por encima de su media de 20 días, y que suben en 3 días (con el cierre de ayer).
      const breadth = (d: number) => {
        let above = 0, up3 = 0, n = 0;
        for (const m of closes.values()) {
          const c = m.get(d - DAY), c3 = m.get(d - 4 * DAY);
          const prev = Array.from({ length: 20 }, (_, i) => m.get(d - (i + 2) * DAY));
          if (!c || !c3 || prev.some((v) => !v)) continue;
          n++;
          if (c > prev.reduce<number>((a, v) => a + (v ?? 0), 0) / 20) above++;
          if (c > c3) up3++;
        }
        return n >= 5 ? { above: above / n, up3: up3 / n } : null;
      };
      const volRatio = (d: number) => {
        const lr = (n: number) => {
          const xs: number[] = [];
          for (let i = 1; i <= n; i++) {
            const a = idxv.get(d - i * DAY), b = idxv.get(d - (i + 1) * DAY);
            if (!a || !b) return null;
            xs.push(Math.log(a / b));
          }
          const m = xs.reduce((s2, v) => s2 + v, 0) / xs.length;
          return Math.sqrt(xs.reduce((s2, v) => s2 + (v - m) ** 2, 0) / xs.length);
        };
        const a = lr(7), b = lr(60);
        return a === null || b === null || b === 0 ? null : a / b;
      };
      const both = (...xs: (boolean | null)[]) => (xs.some((x) => x === null) ? null : xs.every(Boolean));
      if (q.get("alcistas")) {
        // Largos en los tramos de subida (13/12/2026): ¿cuándo dejar abrir largos? CENTINELA (cortos con H v3) de referencia.
        const PS = posicion as Record<string, Record<string, number>>;
        const f = (d: number, k: string) => PS[key(d)]?.[k];
        const hv2 = (d: number) => { const v = volRatio(d); return both(h(d), v === null ? null : v < 1.5); };
        const hv3 = (d: number) => { const a = hv2(d); if (a === null) return null; const x = f(d, "fund3"); return a && !(x !== undefined && x < 0); };
        const fuerte = (d: number) => { const m = ma(d, 20), r7 = ret(d, 7); return m === null || r7 === null ? null : idxv.get(d)! > m && r7 > 0; };
        const lm = (name: string, allow: (d: number) => boolean | null) => {
          const map = new Map<string, boolean>();
          for (const d of dayList) { const a = allow(d); if (a !== null) map.set(key(d), a); }
          longMaps.push({ name, map });
        };
        lm("mercado fuerte (sobre su media de 20 d y sube en 7)", fuerte);
        lm("siempre que no haya cortos (todo menos H v3)", (d) => { const a = hv3(d); return a === null ? null : !a; });
        for (const p of [0.9, 0.8])
          lm(`mercado fuerte salvo funding en su ${Math.round((1 - p) * 100)} % más alto`, (d) => { const a = fuerte(d); if (a === null) return null; const x = f(d, "fund3_pct"); return a && !(x !== undefined && x > p); });
        lm("Perfecto (a toro pasado): hay subida", (d) => { const l = label.get(key(d)); return l === undefined ? null : l === "subida" || l === "subida fuerte"; });
        const allowStrong = new Map(longMaps.map(({ name, map }) => [name, map]));
        const strong = allowStrong.get("mercado fuerte (sobre su media de 20 d y sube en 7)")!;
        const perfect = allowStrong.get("Perfecto (a toro pasado): hay subida")!;
        const btcUp = (d: number) => attack.get(key(d)) === true;
        // Fuerte varios días seguidos (no a la primera, para no comprar rebotes).
        const strongFor = (d: number, n: number) => { for (let i = 0; i < n; i++) if (strong.get(key(d - i * DAY)) !== true) return false; return true; };
        // «tendencia» (14/12/2026, scripts/trading/miner/tendencia.py): la regla de Han, Kang y Ryu — comprado cuando la
        // subida de 28 días del mercado está en el tercio más alto de su historia, 5 días — y tamaño según volatilidad.
        const TD = tendencia as Record<string, Record<string, number>>;
        const tv = (d: number, k: string) => TD[key(d)]?.[k];
        const tsmom = (d: number, th: number, hold: number) => { for (let i = 0; i < hold; i++) { const x = tv(d - i * DAY, "r28_pct"); if (x !== undefined && x >= th) return true; } return false; };
        const fundHigh = (d: number, t: number) => { const x = f(d, "fund3"); return x !== undefined && x > t; };
        const volScale = (tgt: number) => (d: number) => { const v = tv(d, "vol20"); return v ? Math.min(1, tgt / (v * Math.sqrt(365))) : 1; };
        const scales = new Map<string, (d: number) => number>();
        const trendGates: [string, (d: number) => boolean][] = [
          ["siempre", () => true],
          ["mercado fuerte y Bitcoin en ataque (TRAMOS de ahora)", (d) => strong.get(key(d)) === true && btcUp(d)],
          ["tendencia 28 d en su 40 % alto · 5 días", (d) => tsmom(d, 0.6, 5)],
          ["tendencia 28 d en su tercio alto · 5 días", (d) => tsmom(d, 2 / 3, 5)],
          ["tendencia 28 d en su 25 % alto · 5 días", (d) => tsmom(d, 0.75, 5)],
          ["tendencia 28 d en su tercio alto · 10 días", (d) => tsmom(d, 2 / 3, 10)],
          ["tendencia tercio alto · 5 días, salvo funding > 0,02 %", (d) => tsmom(d, 2 / 3, 5) && !fundHigh(d, 0.0002)],
          ["tendencia tercio alto · 5 días, salvo funding > 0,03 %", (d) => tsmom(d, 2 / 3, 5) && !fundHigh(d, 0.0003)],
          ["tendencia tercio alto · 5 días, tamaño por volatilidad (60 %)", (d) => tsmom(d, 2 / 3, 5)],
          ["tendencia tercio alto · 5 días, tamaño por volatilidad (90 %)", (d) => tsmom(d, 2 / 3, 5)],
          ["TRAMOS de ahora, tamaño por volatilidad (60 %)", (d) => strong.get(key(d)) === true && btcUp(d)],
          ["Perfecto (a toro pasado)", (d) => perfect.get(key(d)) === true],
        ];
        scales.set("tendencia tercio alto · 5 días, tamaño por volatilidad (60 %)", volScale(0.6));
        scales.set("tendencia tercio alto · 5 días, tamaño por volatilidad (90 %)", volScale(0.9));
        scales.set("TRAMOS de ahora, tamaño por volatilidad (60 %)", volScale(0.6));
        if (q.get("tendencia")) {
          const cm = (name: string, allowShorts: (d: number) => boolean | null) => {
            const map = new Map<string, boolean>();
            for (const d of dayList) { const a = allowShorts(d); if (a !== null) map.set(key(d), !a); }
            cenMaps.push({ name, map });
          };
          for (const t of [0.0002, 0.0003])
            cm(`CENTINELA · H v3 o funding muy alto (> ${String(t * 100).replace(".", ",")} %)`, (d) => { const a = hv3(d); return a === null ? null : a || fundHigh(d, t); });
          cm("CENTINELA · H v3 salvo tendencia 28 d en su tercio alto", (d) => { const a = hv3(d); return a === null ? null : a && !tsmom(d, 2 / 3, 5); });
        }
        const gates: [string, (d: number) => boolean][] = q.get("tendencia") ? trendGates : [
          ["siempre", () => true],
          ["mercado fuerte", (d) => strong.get(key(d)) === true],
          ["Bitcoin en fase de ataque (Detector B)", btcUp],
          ["mercado fuerte y Bitcoin en ataque", (d) => strong.get(key(d)) === true && btcUp(d)],
          ["mercado fuerte 5 días seguidos", (d) => strongFor(d, 5)],
          ["mercado fuerte 10 días seguidos", (d) => strongFor(d, 10)],
          ["Perfecto (a toro pasado)", (d) => perfect.get(key(d)) === true],
        ];
        const coinsAll = [...closes.keys()];
        for (const lev of [1])
          for (const own of [false, true])
            for (const [gn, allow] of gates) {
              let eq = 1, peak = 1, dd = 0, daysIn = 0, up = 0;
              let w = new Map<string, number>();
              for (let d = Math.floor(from / DAY) * DAY; d + DAY <= to; d += DAY) {
                const pick: string[] = [];
                if (allow(d))
                  for (const b of coinsAll) {
                    const m = closes.get(b)!;
                    const c0 = m.get(d - DAY), c1 = m.get(d);
                    if (!c0 || !c1) continue;
                    if (own && !BIG_COINS.includes(b)) continue;
                    pick.push(b);
                  }
                const nw = new Map(pick.map((b) => [b, 1 / pick.length]));
                let turn = 0;
                for (const b of new Set([...w.keys(), ...nw.keys()])) turn += Math.abs((nw.get(b) ?? 0) - (w.get(b) ?? 0));
                let ret = 0;
                for (const [b, x] of nw) ret += x * (closes.get(b)!.get(d)! / closes.get(b)!.get(d - DAY)! - 1);
                const k = pick.length ? (scales.get(gn)?.(d) ?? 1) : 0;
                const nwK = new Map([...nw].map(([b, x]) => [b, x * k]));
                turn = 0;
                for (const b of new Set([...w.keys(), ...nwK.keys()])) turn += Math.abs((nwK.get(b) ?? 0) - (w.get(b) ?? 0));
                const day = lev * k * ret - turn * lev * 0.002;
                if (pick.length) { daysIn++; if (day > 0) up++; }
                eq *= Math.max(0, 1 + day);
                peak = Math.max(peak, eq);
                dd = Math.max(dd, 1 - eq / peak);
                w = nwK;
              }
              tramos.push({ variant: `TRAMOS x${lev} · ${own ? "solo las grandes" : "todas las monedas"} · ${gn}`, returnPct: Math.round((eq - 1) * 1000) / 10, maxDrawdownPct: Math.round(dd * 1000) / 10, trades: daysIn, winRatePct: daysIn ? Math.round((up / daysIn) * 100) : 0, final: Math.round(eq * 1000) });
            }
        if (q.get("fuerza")) {
          // Por fuerza (14/12/2026): TRAMOS compra solo las monedas que más han subido; de control, las que menos.
          const gateNow = (d: number) => strong.get(key(d)) === true && btcUp(d);
          const chg = (b: string, d: number, n: number) => { const m = closes.get(b)!; const a = m.get(d - DAY), z = m.get(d - (n + 1) * DAY); return a && z ? a / z - 1 : null; };
          const sels: [string, number, number, boolean][] = [
            ["las 3 que más suben en 28 días", 28, 3, true],
            ["las 5 que más suben en 28 días", 28, 5, true],
            ["las 8 que más suben en 28 días", 28, 8, true],
            ["las 5 que más suben en 14 días", 14, 5, true],
            ["las 5 que más suben en 56 días", 56, 5, true],
            ["las 5 que menos suben en 28 días (control)", 28, 5, false],
          ];
          for (const [sn, n, kk, top] of sels) {
            let eq = 1, peak = 1, dd = 0, daysIn = 0, up = 0;
            let w = new Map<string, number>();
            for (let d = Math.floor(from / DAY) * DAY; d + DAY <= to; d += DAY) {
              let pick: string[] = [];
              if (gateNow(d)) {
                const rk: [string, number][] = [];
                for (const b of closes.keys()) {
                  const m = closes.get(b)!;
                  if (!m.get(d - DAY) || !m.get(d)) continue;
                  const c = chg(b, d, n);
                  if (c !== null) rk.push([b, c]);
                }
                rk.sort((a, b) => (top ? b[1] - a[1] : a[1] - b[1]));
                pick = rk.slice(0, kk).map((x) => x[0]);
              }
              const nw = new Map(pick.map((b) => [b, 1 / pick.length]));
              let turn = 0;
              for (const b of new Set([...w.keys(), ...nw.keys()])) turn += Math.abs((nw.get(b) ?? 0) - (w.get(b) ?? 0));
              let ret = 0;
              for (const [b, x] of nw) ret += x * (closes.get(b)!.get(d)! / closes.get(b)!.get(d - DAY)! - 1);
              const day = ret - turn * 0.002;
              if (pick.length) { daysIn++; if (day > 0) up++; }
              eq *= Math.max(0, 1 + day);
              peak = Math.max(peak, eq);
              dd = Math.max(dd, 1 - eq / peak);
              w = nw;
            }
            tramos.push({ variant: `TRAMOS x1 · por fuerza · ${sn}`, returnPct: Math.round((eq - 1) * 1000) / 10, maxDrawdownPct: Math.round(dd * 1000) / 10, trades: daysIn, winRatePct: daysIn ? Math.round((up / daysIn) * 100) : 0, final: Math.round(eq * 1000) });
          }
        }
        // «rebotes» (15/12/2026): largos en las semanas de recuperación de un mercado bajista (índice bajo su media de
        // 50 días): tras un tirón al alza de 3 días, o cuando el funding de 3 días es negativo (mucha gente en corto:
        // es justo cuando H v3 frena a CENTINELA). Compra las 12 grandes y las aguanta N días; x1, x2 y x3, pagando
        // 0,2 % por lado y el funding (los largos pagan si es positivo, cobran si es negativo).
        if (q.get("rebotes")) {
          const bear = (d: number) => { const m = ma(d, 50); return m !== null && idxv.get(d)! < m; };
          const sigs: [string, (d: number) => boolean, number][] = [
            ["en mercado bajista, siempre (control)", (d) => bear(d), 1],
            ["bajista y el índice sube +3 % en 3 días · 7 días", (d) => { const r = ret(d, 3); return bear(d) && r !== null && r >= 0.03; }, 7],
            ["bajista y el índice sube +5 % en 3 días · 7 días", (d) => { const r = ret(d, 3); return bear(d) && r !== null && r >= 0.05; }, 7],
            ["bajista y el índice sube +3 % en 3 días · 4 días", (d) => { const r = ret(d, 3); return bear(d) && r !== null && r >= 0.03; }, 4],
            ["bajista y funding de 3 días negativo · 5 días", (d) => { const x = f(d, "fund3"); return bear(d) && x !== undefined && x < 0; }, 5],
            ["bajista y funding de 3 días negativo · 7 días", (d) => { const x = f(d, "fund3"); return bear(d) && x !== undefined && x < 0; }, 7],
          ];
          for (const lev of [1, 2, 3])
            for (const [sn, sig, hold] of sigs) {
              const on = (d: number) => { for (let i = 0; i < hold; i++) if (sig(d - i * DAY)) return true; return false; };
              let eq = 1, peak = 1, dd = 0, daysIn = 0, up = 0;
              let w = new Map<string, number>();
              for (let d = Math.floor(from / DAY) * DAY; d + DAY <= to; d += DAY) {
                const pick: string[] = [];
                if (on(d)) for (const b of BIG_COINS) { const m = closes.get(b); if (m?.get(d - DAY) && m.get(d)) pick.push(b); }
                const nw = new Map(pick.map((b) => [b, 1 / pick.length]));
                let turn = 0;
                for (const b of new Set([...w.keys(), ...nw.keys()])) turn += Math.abs((nw.get(b) ?? 0) - (w.get(b) ?? 0));
                let ret1 = 0;
                for (const [b, x] of nw) ret1 += x * (closes.get(b)!.get(d)! / closes.get(b)!.get(d - DAY)! - 1);
                const fr = pick.length ? (f(d, "fund3") ?? 0) * 3 : 0; // funding de un día (3 cobros de 8 h)
                const day = lev * ret1 - turn * lev * 0.002 - (pick.length ? lev * fr : 0);
                if (pick.length) { daysIn++; if (day > 0) up++; }
                eq *= Math.max(0, 1 + day);
                peak = Math.max(peak, eq);
                dd = Math.max(dd, 1 - eq / peak);
                w = nw;
              }
              tramos.push({ variant: `REBOTES x${lev} · ${sn}`, returnPct: Math.round((eq - 1) * 1000) / 10, maxDrawdownPct: Math.round(dd * 1000) / 10, trades: daysIn, winRatePct: daysIn ? Math.round((up / daysIn) * 100) : 0, final: Math.round(eq * 1000) });
            }
        }
        // «tramos2» (15/12/2026): mejorar TRAMOS (12 grandes, «mercado fuerte y Bitcoin en ataque»). Apalancamiento
        // (x1 al contado, x1 / x1,5 / x2 en perpetuo pagando el funding) y el GESTOR al revés: cuando el tramo ya gana
        // un X % desde que entró, duplica la exposición hasta que se acaba. Control: apostar más desde el principio.
        if (q.get("tramos2")) {
          const gateNow = (d: number) => strong.get(key(d)) === true && btcUp(d);
          const variants: [string, number, boolean, number | null][] = [
            ["x1 al contado (como ahora)", 1, false, null],
            ["x1 en perpetuo (paga funding)", 1, true, null],
            ["x1,5 en perpetuo", 1.5, true, null],
            ["x2 en perpetuo", 2, true, null],
            ["x1 y dobla cuando el tramo gana +5 %", 1, true, 0.05],
            ["x1 y dobla cuando el tramo gana +10 %", 1, true, 0.10],
            ["x1 y dobla cuando el tramo gana +20 %", 1, true, 0.20],
          ];
          for (const [vn, lev0, perp, addAt] of variants) {
            let eq = 1, peak = 1, dd = 0, daysIn = 0, up = 0;
            let w = new Map<string, number>();
            let tramoStart: number | null = null, tramoGain = 1, added = false;
            for (let d = Math.floor(from / DAY) * DAY; d + DAY <= to; d += DAY) {
              const on = gateNow(d);
              if (!on) { tramoStart = null; tramoGain = 1; added = false; }
              else if (tramoStart === null) { tramoStart = d; tramoGain = 1; added = false; }
              if (on && addAt !== null && !added && tramoGain - 1 >= addAt) added = true;
              const lev = lev0 * (added ? 2 : 1);
              const pick: string[] = [];
              if (on) for (const b of BIG_COINS) { const m = closes.get(b); if (m?.get(d - DAY) && m.get(d)) pick.push(b); }
              const nw = new Map(pick.map((b) => [b, lev / pick.length]));
              let turn = 0;
              for (const b of new Set([...w.keys(), ...nw.keys()])) turn += Math.abs((nw.get(b) ?? 0) - (w.get(b) ?? 0));
              let r1 = 0;
              for (const [b] of nw) r1 += (closes.get(b)!.get(d)! / closes.get(b)!.get(d - DAY)! - 1) / pick.length;
              const fr = perp && pick.length ? (f(d, "fund3") ?? 0) * 3 * lev : 0;
              const day = lev * (pick.length ? r1 : 0) - turn * 0.002 - fr;
              if (on) tramoGain *= 1 + (pick.length ? r1 : 0);
              if (pick.length) { daysIn++; if (day > 0) up++; }
              eq *= Math.max(0, 1 + day);
              peak = Math.max(peak, eq);
              dd = Math.max(dd, 1 - eq / peak);
              w = nw;
            }
            tramos.push({ variant: `TRAMOS+ · ${vn}`, returnPct: Math.round((eq - 1) * 1000) / 10, maxDrawdownPct: Math.round(dd * 1000) / 10, trades: daysIn, winRatePct: daysIn ? Math.round((up / daysIn) * 100) : 0, final: Math.round(eq * 1000) });
          }
        }
        // «lateral» (15/12/2026): ¿qué gana en los días «laterales»? Los agentes que ya tenemos limitados a esos días y
        // una idea de mercado neutral: comprar las 3 grandes que más cayeron ayer y vender en corto las 3 que más
        // subieron, un día (vuelta a la media), pagando 0,2 % por lado.
        if (q.get("lateral")) {
          latDays = new Map();
          for (const d of dayList) { const a = hv3(d); const s = strong.get(key(d)); if (a !== null && s !== undefined) latDays.set(key(d), !a && !s); }
          const isLat = (d: number) => latDays!.get(key(d)) === true;
          for (const [kk, hold] of [[3, 1], [3, 3], [2, 1], [4, 1]] as [number, number][])
            for (const gate of ["lateral", "siempre"]) {
              let eq = 1, peak = 1, dd = 0, daysIn = 0, up = 0;
              let w = new Map<string, number>();
              let held: Map<string, number> = new Map(), heldUntil = 0;
              for (let d = Math.floor(from / DAY) * DAY; d + DAY <= to; d += DAY) {
                let nw = held;
                if (d >= heldUntil) {
                  nw = new Map();
                  if (gate === "siempre" || isLat(d)) {
                    const rk: [string, number][] = [];
                    for (const b of BIG_COINS) { const m = closes.get(b); const a1 = m?.get(d - DAY), a2 = m?.get(d - 2 * DAY); if (a1 && a2 && m!.get(d)) rk.push([b, a1 / a2 - 1]); }
                    rk.sort((a, b) => a[1] - b[1]);
                    if (rk.length >= 2 * kk) {
                      for (const [b] of rk.slice(0, kk)) nw.set(b, 0.5 / kk);
                      for (const [b] of rk.slice(-kk)) nw.set(b, -0.5 / kk);
                    }
                  }
                  held = nw;
                  heldUntil = d + hold * DAY;
                }
                let turn = 0;
                for (const b of new Set([...w.keys(), ...nw.keys()])) turn += Math.abs((nw.get(b) ?? 0) - (w.get(b) ?? 0));
                let r1 = 0;
                for (const [b, x] of nw) { const m = closes.get(b)!; const c0 = m.get(d - DAY), c1 = m.get(d); if (c0 && c1) r1 += x * (c1 / c0 - 1); }
                const day = r1 - turn * 0.002;
                if (nw.size) { daysIn++; if (day > 0) up++; }
                eq *= Math.max(0, 1 + day);
                peak = Math.max(peak, eq);
                dd = Math.max(dd, 1 - eq / peak);
                w = nw;
              }
              tramos.push({ variant: `VUELTA A LA MEDIA · ${gate} · ${kk} que más caen / ${kk} que más suben · ${hold} d`, returnPct: Math.round((eq - 1) * 1000) / 10, maxDrawdownPct: Math.round(dd * 1000) / 10, trades: daysIn, winRatePct: daysIn ? Math.round((up / daysIn) * 100) : 0, final: Math.round(eq * 1000) });
            }
        }
        // «largos» (15/12/2026): CENTINELA de largos. Misma regla que el de cortos aplicada al precio dado la vuelta
        // (1/precio): un corto sobre 1/p es un largo sobre p (rompe el techo del rango, stop ×2 que sube detrás del
        // precio, x3). Aproximado: la ganancia de 1 − p0/p1 frente a p1/p0 − 1 y el funding con el signo cambiado.
        if (q.get("largos")) {
          const flipBars = (bs: HBar[]) => bs.map((b) => ({ t: b.t, o: 1 / b.o, h: 1 / b.l, l: 1 / b.h, c: 1 / b.c }));
          invSeries = new Map([...series].map(([b, bs]) => [b, flipBars(bs)]));
          invBtc = flipBars(btc);
          invFunding = new Map([...funding].map(([b, m]) => [b, new Map([...m].map(([t, r]) => [t, -r]))]));
          const allowMap = (name: string, allow: (d: number) => boolean | null) => {
            const map = new Map<string, boolean>();
            for (const d of dayList) { const a = allow(d); if (a !== null) map.set(key(d), !a); }
            longCen.push({ name, map });
          };
          allowMap("siempre", () => true);
          allowMap("mercado fuerte", (d) => (strong.has(key(d)) ? strong.get(key(d)) === true : null));
          allowMap("mercado fuerte y Bitcoin en ataque", (d) => (strong.has(key(d)) ? strong.get(key(d)) === true && btcUp(d) : null));
          allowMap("siempre que no haya cortos (todo menos H v3)", (d) => { const a = hv3(d); return a === null ? null : !a; });
          allowMap("Perfecto (a toro pasado): hay subida", (d) => (perfect.has(key(d)) ? perfect.get(key(d)) === true : null));
        }
        hv3Map = new Map();
        for (const d of dayList) { const a = hv3(d); if (a !== null) hv3Map.set(key(d), !a); }
      } else if (q.get("posicion")) {
        // Posicionamiento (13/12/2026, scripts/trading/miner/posicion.py): ¿frenar los cortos cuando la gente ya está
        // en corto (funding bajo, muchas cuentas en corto, ventas agresivas) evita los rebotes? Sin dato → como H v2.
        const PS = posicion as Record<string, Record<string, number>>;
        const hv2 = (d: number) => { const v = volRatio(d); return both(h(d), v === null ? null : v < 1.5); };
        const f = (d: number, k: string) => PS[key(d)]?.[k];
        const unless = (name: string, crowded: (d: number) => boolean) => mk(name, (d) => { const a = hv2(d); return a === null ? null : a && !crowded(d); });
        mk("H v2 (el de ahora)", hv2);
        for (const t of [0, -0.00005])
          unless(`H v2 salvo funding 3 d < ${t === 0 ? "0" : "−0,005 %"}`, (d) => { const x = f(d, "fund3"); return x !== undefined && x < t; });
        for (const p of [0.1, 0.2]) {
          const pc = `${Math.round(p * 100)} %`;
          unless(`H v2 salvo funding en su ${pc} más bajo de 90 d`, (d) => { const x = f(d, "fund3_pct"); return x !== undefined && x < p; });
          unless(`H v2 salvo cuentas en largo en su ${pc} más bajo`, (d) => { const x = f(d, "lsr_pct"); return x !== undefined && x < p; });
          unless(`H v2 salvo grandes traders en largo en su ${pc} más bajo`, (d) => { const x = f(d, "top_pct"); return x !== undefined && x < p; });
          unless(`H v2 salvo compras agresivas en su ${pc} más bajo`, (d) => { const x = f(d, "tk3_pct"); return x !== undefined && x < p; });
          unless(`H v2 salvo interés abierto subiendo en su ${pc} más alto`, (d) => { const x = f(d, "oi3_pct"); return x !== undefined && x > 1 - p; });
        }
      } else if (q.get("ml")) {
        // Semáforo con aprendizaje (13/12/2026): probabilidad de que el mercado suba en 7 días, de un modelo
        // entrenado cada año solo con los anteriores (scripts/trading/miner/semaforo_ml.py). ¿Mejora a H v2?
        const P = mlProbs as Record<string, number>;
        const hv2 = (d: number) => { const v = volRatio(d); return both(h(d), v === null ? null : v < 1.5); };
        const p = (d: number) => P[key(d)] ?? null;
        mk("H v2 (el de ahora)", hv2);
        mk("Solo el modelo: P(sube) < 0,5", (d) => { const x = p(d); return x === null ? null : x < 0.5; });
        for (const t of [0.4, 0.45, 0.5, 0.55, 0.6])
          mk(`H v2 y P(sube) < ${String(t).replace(".", ",")}`, (d) => { const x = p(d); return both(hv2(d), x === null ? null : x < t); });
      } else if (q.get("umbrales")) {
        // Robustez del filtro de volatilidad: ¿la mejora aguanta con otros umbrales o solo con 1,5?
        for (const t of [1.2, 1.3, 1.5, 1.75, 2, 2.5])
          mk(`H+ · volatilidad 7 d < ${String(t).replace(".", ",")}× 60 d`, (d) => { const v = volRatio(d); return both(h(d), v === null ? null : v < t); });
      } else {
      mk("H+ · y funding de 3 días no negativo", (d) => { const f = fund(d, 3); return both(h(d), f === null ? null : f >= 0); });
      mk("H+ · y funding de 7 días no negativo", (d) => { const f = fund(d, 7); return both(h(d), f === null ? null : f >= 0); });
      mk("H+ · y menos del 40 % de monedas sobre su media", (d) => { const b = breadth(d); return both(h(d), b === null ? null : b.above < 0.4); });
      mk("H+ · y menos del 25 % de monedas sobre su media", (d) => { const b = breadth(d); return both(h(d), b === null ? null : b.above < 0.25); });
      mk("H+ · y menos de la mitad suben en 3 días", (d) => { const b = breadth(d); return both(h(d), b === null ? null : b.up3 < 0.5); });
      mk("H+ · y volatilidad sin disparar (7 d < 1,5× 60 d)", (d) => { const v = volRatio(d); return both(h(d), v === null ? null : v < 1.5); });
      mk("H+ · funding 3 d no negativo y menos del 40 % sobre su media", (d) => { const f = fund(d, 3), b = breadth(d); return both(h(d), f === null ? null : f >= 0, b === null ? null : b.above < 0.4); });
      }
    }
    mk("Perfecto (a toro pasado): no hay subida", (d) => { const l = label.get(key(d)); return l === undefined ? null : l !== "subida" && l !== "subida fuerte"; });
    const fromDay = key(from);
    detStats = detMaps.map(({ name, map }) => {
      const inWin = [...map.entries()].filter(([d]) => d >= fromDay);
      const rising = inWin.filter(([d]) => /subida/.test(label.get(d) ?? ""));
      const falling = inWin.filter(([d]) => /caída/.test(label.get(d) ?? ""));
      return {
        name,
        allowedPct: Math.round((inWin.filter(([, on]) => !on).length / Math.max(1, inWin.length)) * 100),
        // Acierto: días de subida en que NO deja abrir cortos y días de caída en que SÍ deja.
        blocksRisingPct: Math.round((rising.filter(([, on]) => on).length / Math.max(1, rising.length)) * 100),
        allowsFallingPct: Math.round((falling.filter(([, on]) => !on).length / Math.max(1, falling.length)) * 100),
      };
    });
  }
  const hMap = detMaps.find((m) => m.name.startsWith("H ·"))?.map;
  const cen = (name: string, extra: Partial<SwarmVariant> = {}) =>
    simulateSwarm(series, btc, x3(name, { slippage: RS, wideStop: { mul: 2 }, ...extra }), from, 1000, hMap ?? attack, funding);
  const longDefs: SwarmVariant[] = [
    { key: "ruido-largo", name: "RUIDO (largos en el rango)", side: "long", coins: BIG_COINS },
    { key: "rupturas", name: "RUPTURAS (largos al romper)", side: "breakout", coins: BIG_COINS },
  ];
  const sims = sem2Rule && q.get("alcistas")
    ? [
        simulateSwarm(series, btc, x3("CENTINELA · cortos con H v3", { slippage: RS, wideStop: { mul: 2 } }), from, 1000, hv3Map ?? attack, funding),
        ...cenMaps.map(({ name, map }) => simulateSwarm(series, btc, x3(name, { slippage: RS, wideStop: { mul: 2 } }), from, 1000, map, funding)),
        ...(latDays
          ? (() => {
              const lat = latDays;
              const notLat = new Map([...lat].map(([k, v]) => [k, !v])); // cortos: true = no opera
              return [
                simulateSwarm(series, btc, x3("LATERAL · CENTINELA (cortos x3) solo en días laterales", { slippage: RS, wideStop: { mul: 2 } }), from, 1000, notLat, funding),
                simulateSwarm(series, btc, { key: "lat-ruido", name: "LATERAL · RUIDO (largos en el rango) solo en días laterales", side: "long", coins: BIG_COINS, regime: "ataque" }, from, 1000, lat, funding),
                simulateSwarm(series, btc, { key: "lat-ruido-libre", name: "LATERAL · RUIDO (largos en el rango) siempre", side: "long", coins: BIG_COINS }, from, 1000, lat, funding),
                simulateSwarm(series, btc, { key: "lat-reb", name: "LATERAL · REBOTE (corto en el rebote) solo en días laterales", side: "rebote", regime: "defensa", coins: BIG_COINS, kraken: true, leverage: 1, split: true }, from, 1000, notLat, funding),
                simulateSwarm(series, btc, { key: "lat-rupt", name: "LATERAL · RUPTURAS (largos al romper) solo en días laterales", side: "breakout", coins: BIG_COINS, regime: "ataque" }, from, 1000, lat, funding),
              ];
            })()
          : []),
        ...(invSeries && invBtc && invFunding
          ? longCen.map(({ name, map }) => simulateSwarm(invSeries!, invBtc!, x3(`CENTINELA LARGOS · ${name}`, { slippage: RS, wideStop: { mul: 2 } }), from, 1000, map, invFunding!))
          : []),
        // «costes» (14/12/2026): el stop real en Kraken sale de media un 0,24 % peor que su precio (mediana 0,07 %,
        // 47 cierres reales desde el 28/11). ¿Cuánto cambia CENTINELA con más o menos deslizamiento?
        ...(q.get("costes")
          ? [0, 0.0007, 0.0024, 0.004].map((sl) =>
              simulateSwarm(series, btc, x3(`CENTINELA · H v3 · deslizamiento en el stop ${pctTxt(sl)}`, { slippage: sl, wideStop: { mul: 2 } }), from, 1000, hv3Map ?? attack, funding),
            )
          : []),
        ...(q.get("fuerza")
          ? ([
              // De sus 12 monedas grandes.
              ["solo las 4 más débiles en 7 días", 7, 4, true],
              ["solo las 6 más débiles en 7 días", 7, 6, true],
              ["solo las 4 más débiles en 14 días", 14, 4, true],
              ["solo las 4 más débiles en 28 días", 28, 4, true],
              ["solo las 4 más fuertes en 7 días (control)", 7, 4, false],
            ] as [string, number, number, boolean][]).map(([n, days, keep, weakest]) =>
              simulateSwarm(series, btc, x3(`CENTINELA · H v3 · ${n}`, { slippage: RS, wideStop: { mul: 2 }, strength: { days, keep, weakest } }), from, 1000, hv3Map ?? attack, funding),
            )
          : []),
        ...(q.get("tendencia") || q.get("costes") || q.get("largos") || q.get("rebotes") || q.get("lateral") || q.get("tramos2") ? [] : longDefs).flatMap((v) => [
          simulateSwarm(series, btc, { ...v, key: `${v.key}-libre`, name: `${v.name} · sin freno`, regime: undefined }, from, 1000, attack, funding),
          ...longMaps.map(({ name, map }) => simulateSwarm(series, btc, { ...v, key: `${v.key}-${name}`, name: `${v.name} · ${name}`, regime: "ataque" }, from, 1000, map, funding)),
        ]),
      ]
    : sem2Rule
    ? [
        simulateSwarm(series, btc, all(x3("Stop ×2 sin freno", { slippage: RS, wideStop: { mul: 2 } })), from, 1000, attack, funding),
        ...detMaps
          .filter(({ name }) => /^(H|Perfecto)/.test(name))
          .map(({ name, map }) => simulateSwarm(series, btc, x3(`Stop ×2 · ${name}`, { slippage: RS, wideStop: { mul: 2 } }), from, 1000, map, funding)),
      ]
    : sweepRule
    ? [
        cen("CENTINELA como ahora"),
        cen("Sin barrido en las últimas 3 h", { sweep: { skipHours: 3 } }),
        cen("Sin barrido en las últimas 6 h", { sweep: { skipHours: 6 } }),
        cen("Sin barrido en las últimas 12 h", { sweep: { skipHours: 12 } }),
        cen("Confirma 1 h (sigue más abajo)", { sweep: { confirmHours: 1 } }),
        cen("Confirma 2 h (sigue más abajo)", { sweep: { confirmHours: 2 } }),
        cen("Sin barrido 6 h + confirma 1 h", { sweep: { skipHours: 6, confirmHours: 1 } }),
      ]
    : det2Rule
    ? [
        simulateSwarm(series, btc, all(x3("Stop ×2 sin freno", { slippage: RS, wideStop: { mul: 2 } })), from, 1000, attack, funding),
        ...detMaps
          .filter(({ name }) => /^(H|I|Perfecto)/.test(name))
          .map(({ name, map }) => simulateSwarm(series, btc, x3(`Stop ×2 · ${name}`, { slippage: RS, wideStop: { mul: 2 } }), from, 1000, map, funding)),
      ]
    : lockRule
    ? [
        cen("CENTINELA como ahora"),
        cen("Al +1 %: stop a la entrada", { lock: { armPct: 1, lockPct: 0 } }),
        cen("Al +2 %: stop a la entrada", { lock: { armPct: 2, lockPct: 0 } }),
        cen("Al +2 %: asegura +1 %", { lock: { armPct: 2, lockPct: 1 } }),
        cen("Al +3 %: asegura +2 %", { lock: { armPct: 3, lockPct: 2 } }),
        cen("Al +4 %: asegura +2 %", { lock: { armPct: 4, lockPct: 2 } }),
        cen("Al +2 %: persigue a 2 % del mínimo", { lock: { armPct: 2, lockPct: 0, trailPct: 2 } }),
        cen("Al +3 %: persigue a 1,5 % del mínimo", { lock: { armPct: 3, lockPct: 1, trailPct: 1.5 } }),
      ]
    : detRule
    ? [
        simulateSwarm(series, btc, all(x3("ENJAMBRE x3 sin freno", { slippage: RS })), from, 1000, attack, funding),
        simulateSwarm(series, btc, x3("ENJAMBRE x3 con el freno actual", { slippage: RS }), from, 1000, attack, funding),
        simulateSwarm(series, btc, all(x3("Stop ×2 sin freno", { slippage: RS, wideStop: { mul: 2 } })), from, 1000, attack, funding),
        simulateSwarm(series, btc, x3("Stop ×2 con el freno actual", { slippage: RS, wideStop: { mul: 2 } }), from, 1000, attack, funding),
        ...detMaps.flatMap(({ name, map }) => [
          simulateSwarm(series, btc, x3(`ENJAMBRE x3 · ${name}`, { slippage: RS }), from, 1000, map, funding),
          simulateSwarm(series, btc, x3(`Stop ×2 · ${name}`, { slippage: RS, wideStop: { mul: 2 } }), from, 1000, map, funding),
        ]),
      ]
    : detector
    ? phases.flatMap(({ rule, map }) => [
        simulateSwarm(series, btc, { ...ej(`Detector «${rule}» · ENJAMBRE 5x máx. 3/h`, { maxPerHour: 3 }), key: `det-${rule}` }, from, 1000, map, funding),
        simulateSwarm(series, btc, { key: `reb-${rule}`, name: `Detector «${rule}» · REBOTE 1x`, side: "rebote", regime: "defensa", coins: BIG_COINS, kraken: true, leverage: 1, split: true }, from, 1000, map, funding),
      ])
    : variants.map((v) => simulateSwarm(series, btc, v, from, 1000, attack, funding));
  // Tipo de mercado de cada día (mirando lo que pasó de verdad: índice de las monedas a partes iguales, del día −7 al
  // +7): caída fuerte ≤ −15 %, caída ≤ −5 %, lateral, subida ≥ +5 %, subida fuerte ≥ +15 %. Y cómo le fue a cada agente.
  let markets: unknown = null;
  if (marketsRule) {
    const { label } = marketIndex();
    const KINDS = ["caída fuerte", "caída", "lateral", "subida", "subida fuerte"];
    const fromDay = new Date(from).toISOString().slice(0, 10);
    const inWin = [...label.entries()].filter(([d]) => d >= fromDay);
    markets = {
      days: Object.fromEntries(KINDS.map((k) => [k, inWin.filter(([, l]) => l === k).length])),
      byAgent: sims.map((r) => ({
        variant: r.variant,
        kinds: KINDS.map((k) => {
          const ds = r.daily.filter((x) => label.get(x.d) === k);
          const tr = r.list.filter((x) => label.get(new Date(x.openedAt).toISOString().slice(0, 10)) === k);
          return {
            kind: k,
            days: ds.length,
            // Lo que ganó o perdió la cartera en esos días (encadenado) y por día de media.
            pct: Math.round((ds.reduce((m, x) => m * (1 + x.pct / 100), 1) - 1) * 10_000) / 100,
            perDay: ds.length ? Math.round((ds.reduce((a, x) => a + x.pct, 0) / ds.length) * 1000) / 1000 : 0,
            trades: tr.length,
            winRatePct: tr.length ? Math.round((tr.filter((x) => x.pct > 0).length / tr.length) * 100) : null,
          };
        }),
      })),
    };
  }
  // Con los rebotes: cuánto se parece cada variante a ENJAMBRE (si gana y pierde los mismos días, no aporta).
  const ref = rebotes ? sims[sims.length - 1] : null;
  const results = [...sims.map((r) => ({ ...r, daily: undefined, list: undefined, correlationWithEnjambre: ref && r !== ref ? dailyCorrelation(r.daily, ref.daily) : null })), ...tramos];
  const window = [...attack.entries()].filter(([d]) => d >= new Date(from).toISOString().slice(0, 10));
  const btcFrom = btc.find((b) => b.t >= from)?.o ?? null;
  const summary = {
    ...(detector ? { detectorDays } : {}),
    fuente: usdt ? "usdt" : "usdc",
    until: q.get("hasta"),
    days,
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    coins: [...series.keys()],
    failed,
    noFunding,
    attackDaysPct: window.length ? Math.round((window.filter(([, on]) => on).length / window.length) * 100) : null,
    ...(markets ? { markets } : {}),
    ...(detStats ? { detectors: detStats } : {}),
    btcHoldPct: btcFrom ? Math.round((btc[btc.length - 1].c / btcFrom - 1) * 10_000) / 100 : null,
    results,
  };
  await prisma.$executeRaw`INSERT INTO trading_lab_results (name, params, result) VALUES (${sem2Rule ? (q.get("alcistas") ? (q.get("tramos2") ? "tramos-mejoras" : q.get("lateral") ? "agente-lateral" : q.get("rebotes") ? "alcistas-rebotes" : q.get("largos") ? "centinela-largos" : q.get("costes") ? "centinela-costes" : q.get("fuerza") ? "semaforo-fuerza" : q.get("tendencia") ? "semaforo-tendencia" : "semaforo-alcistas-3") : q.get("posicion") ? "semaforo-posicion" : q.get("ml") ? "semaforo-ml" : q.get("umbrales") ? "semaforo-2-vol" : "semaforo-2") : sweepRule ? "centinela-barridos" : det2Rule ? "detectores-mercado-2" : lockRule ? "centinela-asegurar" : detRule ? "detectores-mercado" : marketsRule ? "agentes-mercados" : partRule ? "enjambre-parte" : collectRule ? "enjambre-recoger" : rebuyRule ? "enjambre-recompra" : regimeRule ? "enjambre-regimen" : costRule ? "enjambre-costes" : slipRule ? "enjambre-deslizamiento" : defRule ? "enjambre-defensas" : atrRule ? "enjambre-atr" : timeRule ? "enjambre-tiempo" : masRule ? "enjambre-mas" : addRule ? "enjambre-anadir" : ideasRule ? "enjambre-ideas" : scalpRule ? "enjambre-tirocorto" : stopsRule ? "enjambre-stops" : levRule ? "enjambre-apalancamiento" : detector ? "detector-fase" : fundingRule ? "enjambre-funding" : filtros ? "enjambre-filtros" : rebotes ? "rebotes" : crash ? "avalancha" : since ? "enjambres-vivo" : "enjambres"}, ${JSON.stringify({ days, desde: q.get("desde"), hasta: q.get("hasta"), regla: q.get("regla"), fuente: usdt ? "usdt" : "usdc" })}::jsonb, ${JSON.stringify(summary)}::jsonb)`;
  return NextResponse.json(summary);
}
