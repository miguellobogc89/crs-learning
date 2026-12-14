// lib/trading/lab/swarm.ts
// Simulación histórica de los ENJAMBRES (ideas de «ruido» del escáner, sin IA) con velas de 1 h. Puro:
// recibe las velas y devuelve lo que habría pasado. Supuestos prudentes:
//  - Escaneo cada hora (en vivo es cada 5 min), con la misma regla `noiseIdea` del escáner.
//  - Compra limitada que espera 2 h; si ya está en la parte baja, entra al momento (con comisión taker).
//  - En una misma vela, si toca stop y objetivo, cuenta el stop. Salida a las 8 h al cierre.
//  - Comisiones de Revolut X: 0 % maker (entrada limitada y venta en el objetivo), 0,09 % taker (stop, tiempo).
//  - Freno: no abre nada si Bitcoin cae más de un 3 % en 24 h. 10 % del dinero por operación, 10 huecos.
import { noiseIdea } from "../carta";
import { AVALANCHA, crashIdea } from "../kamikaze/avalancha";
import { REBOTE, bounceShortIdea, type ReboteParams } from "../kamikaze/rebote";

export type HBar = { t: number; o: number; h: number; l: number; c: number };
export type SwarmVariant = {
  key: string;
  name: string;
  coins?: string[];
  targetFraction?: number;
  /** «short»: enjambre inverso. Al tocar la parte baja del rango, venta en corto (orden limitada al precio de
   * cierre: 0 % si se llena en la hora siguiente), stop a mitad del rango que luego baja detrás del precio a
   * medio rango de distancia, sin objetivo ni límite de tiempo.
   * «caida»: AVALANCHA (lib/trading/kamikaze/avalancha.ts). Corto a mercado al cierre de la hora en una caída brusca
   * que sigue (comisión de Kraken a mercado), stop que baja detrás del precio, sin objetivo ni límite de tiempo. */
  side?: "long" | "short" | "breakout" | "caida" | "rebote";
  /** «rebote»: corto en el rebote de una caída (lib/trading/kamikaze/rebote.ts), con estos ajustes de la regla. */
  rebote?: Partial<ReboteParams>;
  /** «rebote»: la mitad sale en el mínimo de antes del rebote y la otra mitad con el stop que baja. */
  split?: boolean;
  /** Solo abre en esa fase del mercado (Detector B sobre Bitcoin diario). */
  regime?: "ataque" | "defensa";
  /** Costes de Kraken en los cortos: 0,02 % al entrar y 0,05 % al salir, y su funding histórico. */
  kraken?: boolean;
  /** Apalancamiento de los cortos (margen aislado: si llega a liquidación se pierde solo el margen de esa posición). */
  leverage?: number;
  /** Cortos de ENJAMBRE: como mucho tantas entradas nuevas por hora (las monedas se mueven juntas). */
  maxPerHour?: number;
  /** Cortos de ENJAMBRE: tras `stops` cierres seguidos en pérdida, no abre nada durante `hours` horas. */
  streakPause?: { stops: number; hours: number };
  /** Cortos de ENJAMBRE: solo abre si Bitcoin también está en el tercio bajo de su rango de 24 h. */
  btcConfirm?: boolean;
  /** Cortos de ENJAMBRE: no abre si el funding de las últimas 24 h es negativo (todo el mundo en corto): de Bitcoin o de la moneda. */
  fundingFilter?: "btc" | "coin";
  /** Cortos de ENJAMBRE: no abre si Bitcoin ha caído más de este % en las últimas 72 h (capitulación: suele venir rebote). */
  capitulationPct?: number;
  /** Como mucho tantas posiciones abiertas (o pendientes) a la vez, en vez de 10. */
  maxOpen?: number;
  /**
   * Cortos de ENJAMBRE: apalancamiento según la volatilidad (objetivo de volatilidad). En cada entrada:
   * x = base · (volatilidad de 30 días / volatilidad de las últimas 24 h), entre min y max. Mercado nervioso →
   * menos apalancamiento; tranquilo → más. «btc»: volatilidad de Bitcoin; «coin»: la de cada moneda.
   */
  dynamicLeverage?: { base: number; min: number; max: number; basis: "btc" | "coin" };
  /**
   * Cortos de ENJAMBRE: gestión del stop cuando ya se gana (R = riesgo inicial: distancia de la entrada al stop).
   *  - «breakeven»: al ganar armR·R, el stop baja a la entrada (con las comisiones cubiertas).
   *  - «tighten»: al ganar armR·R, el stop pasa a seguir el mínimo a trailR·R (más pegado que a medio rango).
   *  - «partial»: la mitad se cierra al ganar atR·R; la otra mitad sigue con el stop de siempre.
   * Se pueden combinar (breakeven + partial).
   */
  stopRule?: { breakeven?: { armR: number }; tighten?: { armR: number; trailR: number }; partial?: { atR: number } };
  /**
   * Asegurar en % (11/12/2026): cuando el corto llega a ir armPct % a favor, el stop baja como poco a entrada − lockPct %
   * (0 = a la entrada); con trailPct, además, desde ahí persigue a trailPct % del mínimo.
   */
  lock?: { armPct: number; lockPct: number; trailPct?: number };
  /**
   * Barridos (13/12/2026, idea del modelo «barrido + cambio de estructura»): cortos de ENJAMBRE.
   * «skip»: no entra en una moneda que en las últimas `hours` horas ha hecho un barrido (una vela que perfora el
   * mínimo de las 24 h anteriores y cierra otra vez por encima). «confirm»: no entra a la primera; espera `hours`
   * horas y solo entra si la moneda sigue más abajo que cuando dio la señal (no ha recuperado).
   */
  sweep?: { skipHours?: number; confirmHours?: number };
  /**
   * Cortos de ENJAMBRE «a tiro corto»: stop fijo a stopR·R por encima de la entrada y objetivo fijo a targetR·R por
   * debajo (R = riesgo de la regla normal), sin stop que baja. Con velas de 1 h no se sabe qué tocó antes si en la
   * misma hora se tocan los dos: «optimistic» cuenta el objetivo; si no, el stop (lo prudente).
   */
  scalp?: { stopR: number; targetR: number; optimistic?: boolean };
  /**
   * Recoger beneficio (10/12/2026) en los cortos de ENJAMBRE, sin tocar su stop: orden límite de recompra a atR·R
   * (o pct %) por debajo de la entrada. Comisión de maker (0,02 %) y sin deslizamiento; solo cuenta si el precio la
   * supera en un 0,05 %. Con velas de 1 h no se sabe qué tocó antes si en la misma hora se tocan stop y objetivo:
   * «optimistic» cuenta el objetivo; si no, el stop (lo prudente). La verdad queda entre los dos.
   */
  takeProfit?: { atR?: number; pct?: number; optimistic?: boolean };
  /** Cierre por tiempo (10/12/2026): si a las N horas no ha llegado a ir needR·R a favor, cierra a mercado. */
  timeExit?: { hours: number; needR: number };
  /**
   * Recoger una parte (10/12/2026): al abrir, una fracción «frac» del corto lleva orden límite de recompra a atR·R
   * (maker, sin deslizamiento); el resto sigue con su stop de siempre. «beAfter»: cuando se recoge esa parte, el stop
   * del resto pasa a la entrada.
   */
  partialTp?: { atR: number; frac: number; beAfter?: boolean };
  // --- Ideas del 9/12/2026 para sacar más de las caídas buenas y entrar menos en las falsas (cortos de ENJAMBRE) ---
  /** Añadir a la que funciona: al ganar armR·R abre otro corto igual en la misma moneda y el stop de los dos pasa a
   * la entrada del primero (el riesgo total no crece). Una sola vez por operación. */
  pyramid?: { armR: number; /** Cuántas veces (a armR, 2·armR…). Por defecto 1. */ maxAdds?: number; /** Tamaño de cada añadido frente al normal (por defecto 1). */ sizeFactor?: number };
  /** Dejar correr: al ganar armR·R, el stop sigue al mínimo a trailR·R (más lejos que a medio rango). */
  letRun?: { armR: number; trailR: number };
  /** Salir en el pánico: cierra si la moneda cae más de este % en 24 h. */
  panicExitPct?: number;
  /** Stop de grupo: cierra todos los cortos si Bitcoin sube más de este % desde su mínimo de las últimas 24 h. */
  groupExitPct?: number;
  /** Solo abre si al menos tantas monedas dan señal de corto en la misma hora (caída de todo el mercado). */
  breadth?: number;
  /** Primero las más débiles: las señales se atienden de la que más cae en 24 h a la que menos. */
  weakest?: boolean;
  /** Por fuerza (14/12/2026): solo abre en las `keep` monedas más débiles (`weakest`) o más fuertes por su cambio en
   * `days` días (CTREND, Fieberg y otros, JFQA 2025: las débiles siguen peor que las fuertes). */
  strength?: { days: number; keep: number; weakest: boolean };
  /** % del dinero por operación (por defecto 10 %). */
  size?: number;
  /** Solo abre en esas horas (UTC, desde-hasta) y, si weekdays, de lunes a viernes. */
  activeHours?: { from: number; to: number; weekdays?: boolean };
  /** Tamaño según la confianza: ×boost si 3+ monedas dan señal y Bitcoin cae más de btcDropPct en 24 h; ×cut si solo
   * da señal una moneda y Bitcoin no cae. */
  confidence?: { boost: number; cut: number; btcDropPct: number };
  /** Segunda oportunidad: si un corto sale por el stop y en las `hours` horas siguientes la moneda cierra por debajo
   * del mínimo que llegó a marcar, vuelve a entrar (a mercado, con el mismo riesgo y el mismo stop que baja).
   * `line` (10/12/2026, «línea imaginaria»): el nivel que tiene que volver a perder para recomprar: «low» el mínimo que
   * marcó (por defecto), «exit» el precio al que salió, «entry» el precio al que había entrado. */
  reentry?: { hours: number; line?: "low" | "exit" | "entry" };
  /**
   * Stop con espacio al principio (9/12/2026). La distancia base del stop (y la de su «stop que baja») es la de la
   * regla o, con `atr`, atr·ATR de 1 h (14 velas). Arranca a `mul` veces esa distancia y, si se da `decay`, a las
   * `hours` horas pasa a `to` veces (de golpe o, con `linear`, poco a poco). El tamaño de la posición se reduce en la
   * misma proporción que se ensancha el stop inicial frente a la regla: se arriesgan los mismos euros.
   */
  wideStop?: { mul: number; atr?: number; decay?: { hours: number; to: number; linear?: boolean } };
  /**
   * Barrido de cortos en Bitcoin (9/12/2026): horas (inicio de vela, ms) en que se dio la señal (interés abierto
   * cayendo con funding negativo y precio aguantando), que suele traer un rebote. Se actúa en la vela siguiente:
   * «close» cierra todos los cortos; «losers» solo los que no van ganando. `blockHours`: sin cortos nuevos ese tiempo.
   */
  squeeze?: { hours: Set<number>; mode: "close" | "losers" | "none"; blockHours?: number };
  /**
   * Cobertura (9/12/2026): cada corto se abre junto a un largo del mismo tamaño en la moneda más fuerte de las últimas
   * 24 h («strongest») o en Bitcoin («btc»), y los dos se cierran a la vez. Se gana con la diferencia entre monedas.
   */
  hedge?: "strongest" | "btc";
  /**
   * Deslizamiento (10/12/2026), en tanto por uno: los cortos que salen por stop (o a mercado con salida «stop») recompran
   * ese % más caro, y el corto añadido de «añadir a la que funciona» se vende ese % más barato que el nivel de 1 R.
   * Medido en real con stop en Kraken: media 0,18 %, mediana 0,03 %, p90 0,51 %.
   */
  slippage?: number;
  /**
   * Nota del mercado cripto (10/12/2026, skill crypto-regime-analyzer, 0-100: 100 = apetito de riesgo, 0 = miedo):
   * solo abre cortos los días en que la nota es como mucho `max` (día AAAA-MM-DD → nota, calculada con el cierre del
   * día anterior). Los días sin nota no abre.
   */
  scoreGate?: { scores: Map<string, number>; max: number };
};
type Pos = { tpAt?: number; buddy?: Pos; base: string; qty: number; entry: number; stop: number; target: number; openedAt: number; cost: number; short?: boolean; trail?: number; low?: number; high?: number; lev?: number; risk?: number; added?: boolean; adds?: number; trailBase?: number; id?: number; hedgeFor?: number };
type Order = { base: string; entry: number; stop: number; target: number; until: number; budget: number; trail?: number; lev?: number };

/** Desviación típica de las rentabilidades horarias (log) de las n velas que acaban en i. */
function hourlyVol(bars: HBar[], i: number, n: number) {
  if (i - n < 0) return null;
  const r: number[] = [];
  for (let k = i - n + 1; k <= i; k++) if (bars[k - 1].c > 0 && bars[k].c > 0) r.push(Math.log(bars[k].c / bars[k - 1].c));
  if (r.length < n / 2) return null;
  const m = r.reduce((a, x) => a + x, 0) / r.length;
  return Math.sqrt(r.reduce((a, x) => a + (x - m) ** 2, 0) / r.length);
}

const HOUR = 3_600_000;
const TAKER = 0.0009;
const SLOTS = 10;
const SIZE = 0.1;
const MAX_HOLD = 8;
const ENTRY_WAIT = 2;

/** Detector B: ataque si Bitcoin (cierres diarios) está sobre su media de 200 y de 50 días y sobre el precio de hace 10 días. */
export function attackDays(daily: { t: number; c: number }[]) {
  const out = new Map<string, boolean>();
  for (let i = 200; i < daily.length; i++) {
    const avg = (n: number) => daily.slice(i - n + 1, i + 1).reduce((s, d) => s + d.c, 0) / n;
    const p = daily[i].c;
    // Vale para el día siguiente (se decide con el cierre de ayer: sin mirar el futuro).
    out.set(new Date(daily[i].t + 86_400_000).toISOString().slice(0, 10), p > avg(200) && p > avg(50) && p > daily[i - 10].c);
  }
  return out;
}

/**
 * Detectores de fase alternativos (para el laboratorio): true = ataque, false = defensa, con el cierre de ayer.
 *  - "actual": el de hoy (Detector B: ataque si BTC > media 200, > media 50 y > hace 10 días).
 *  - "bajo200": defensa solo si BTC está por debajo de su media de 200 días.
 *  - "bajo200-bajando": defensa si BTC está bajo su media de 200 días y esa media baja (vs hace 20 días).
 *  - "cruce": defensa si BTC está bajo su media de 200 días y la media de 50 está bajo la de 200 (cruce de la muerte).
 */
export type PhaseRule = "actual" | "bajo200" | "bajo200-bajando" | "cruce";
export function phaseDays(daily: { t: number; c: number }[], rule: PhaseRule) {
  if (rule === "actual") return attackDays(daily);
  const out = new Map<string, boolean>();
  const avgAt = (i: number, n: number) => daily.slice(i - n + 1, i + 1).reduce((s, d) => s + d.c, 0) / n;
  for (let i = 220; i < daily.length; i++) {
    const p = daily[i].c;
    const ma200 = avgAt(i, 200);
    let defense = p < ma200;
    if (rule === "bajo200-bajando") defense = defense && ma200 < avgAt(i - 20, 200);
    if (rule === "cruce") defense = defense && avgAt(i, 50) < ma200;
    out.set(new Date(daily[i].t + 86_400_000).toISOString().slice(0, 10), !defense);
  }
  return out;
}

/** Funding por moneda: hora (ms) → tasa relativa del periodo (positiva: los largos pagan a los cortos). */
export type Funding = Map<string, Map<number, number>>;

export function simulateSwarm(series: Map<string, HBar[]>, btc: HBar[], variant: SwarmVariant, from: number, startCash = 1000, attack?: Map<string, boolean>, funding?: Funding) {
  const crash = variant.side === "caida";
  // Barridos (variant.sweep.confirmHours): señales a la espera de confirmar, por moneda.
  const sweepWait = new Map<string, { t: number; c: number }>();
  const rebound = variant.side === "rebote";
  const rp: ReboteParams = { ...REBOTE, ...(variant.rebote ?? {}) };
  const short = variant.side === "short" || crash || rebound;
  // AVALANCHA: última salida de cada moneda (para no volver a entrar enseguida).
  const lastExit = new Map<string, number>();
  const kraken = !!variant.kraken && short;
  const exitFee = kraken ? 0.0005 : TAKER;
  const entryFee = kraken ? 0.0002 : 0;
  let fundingTotal = 0;
  // Freno por racha: cierres seguidos en pérdida y hasta cuándo no abre nada.
  let lossStreak = 0;
  let pausedUntil = 0;
  const lev = short ? Math.max(1, variant.leverage ?? 1) : 1;
  let liquidations = 0;
  const levUsed: number[] = [];
  const breakout = variant.side === "breakout";
  const slip = short ? Math.max(0, variant.slippage ?? 0) : 0;
  // Índice por hora de cada moneda.
  const idx = new Map<string, Map<number, number>>();
  for (const [b, bars] of series) idx.set(b, new Map(bars.map((x, i) => [x.t, i])));
  const btcIdx = new Map(btc.map((x, i) => [x.t, i]));
  const hours = btc.filter((x) => x.t >= from).map((x) => x.t);
  const coins = [...series.keys()].filter((b) => !variant.coins || variant.coins.includes(b));
  let cash = startCash;
  // Segunda oportunidad: monedas que acaban de salir por el stop (mínimo marcado, riesgo, distancia del stop y plazo).
  const reStop = new Map<string, { low: number; risk: number; trail: number; until: number }>();
  // Valor de la cartera de la hora anterior (para el tamaño de lo que se añade a mitad de hora).
  let lastEquity = startCash;
  // Cobertura: cada corto lleva un número; su largo de cobertura se cierra cuando se cierra él.
  let nextId = 1;
  const closedIds = new Set<number>();
  let lastSqueeze = -Infinity;
  let pos: Pos[] = [];
  let orders: Order[] = [];
  const trades: { base: string; pct: number; exit: "objetivo" | "stop" | "tiempo"; at: number; phase: "ataque" | "defensa"; openedAt: number; entry: number; exitPrice: number }[] = [];
  let peak = startCash, maxDd = 0;
  const monthly = new Map<string, { start: number; end: number }>();
  const daily = new Map<string, { start: number; end: number }>();
  // Recoger beneficio: nivel de la orden límite de recompra y si la vela la supera (con un 0,05 % de margen).
  const TP_FEE = 0.0002;
  const tpLevel = (p: Pos) => {
    const tp = variant.takeProfit;
    if (p.tpAt !== undefined) return p.tpAt;
    if (!tp || !p.short || p.hedgeFor !== undefined) return 0;
    if (tp.atR && p.risk && p.risk > 0) return p.entry - tp.atR * p.risk;
    return tp.pct ? p.entry * (1 - tp.pct / 100) : 0;
  };
  const tpHit = (p: Pos, bar: { l: number }) => {
    const lvl = tpLevel(p);
    return lvl > 0 && bar.l <= lvl * (1 - 0.0005);
  };
  const close = (p: Pos, price: number, fee: number, exit: "objetivo" | "stop" | "tiempo", at: number) => {
    if (exit === "objetivo" && p.buddy && variant.partialTp?.beAfter)
      p.buddy.stop = Math.min(p.buddy.stop, p.buddy.entry * (1 - entryFee - exitFee));
    // Deslizamiento en las salidas por stop de los cortos (recompra más cara).
    if (p.short && exit === "stop" && slip > 0) price *= 1 + slip;
    // Corto: se recupera la garantía más (venta − recompra) menos la comisión de recompra.
    const got = p.short
      ? Math.max(0, p.cost + p.qty * (p.entry - price) - p.qty * price * fee)
      : p.hedgeFor !== undefined
        ? Math.max(0, p.cost + p.qty * (price - p.entry) - p.qty * price * fee)
        : p.qty * price * (1 - fee);
    if (p.id !== undefined) closedIds.add(p.id);
    cash += got;
    if (crash || rebound) lastExit.set(p.base, at);
    if (variant.reentry && p.short && exit === "stop" && !p.added && p.risk && p.trail && Number.isFinite(p.trail))
      reStop.set(p.base, {
        low: variant.reentry.line === "exit" ? price : variant.reentry.line === "entry" ? p.entry : p.low ?? p.entry,
        risk: p.risk,
        trail: p.trail,
        until: at + variant.reentry.hours * HOUR,
      });
    if (variant.streakPause) {
      if (got > p.cost) lossStreak = 0;
      else if (++lossStreak >= variant.streakPause.stops) {
        pausedUntil = at + variant.streakPause.hours * HOUR;
        lossStreak = 0;
      }
    }
    trades.push({ base: p.base, pct: (got / p.cost - 1) * 100, exit, at, phase: attack?.get(new Date(p.openedAt).toISOString().slice(0, 10)) ? "ataque" : "defensa", openedAt: p.openedAt, entry: p.entry, exitPrice: price });
  };
  const barAt = (b: string, t: number) => {
    const i = idx.get(b)?.get(t);
    return i === undefined ? null : series.get(b)![i];
  };

  for (const t of hours) {
    // Stop de grupo: ¿Bitcoin ha rebotado con fuerza desde su mínimo de 24 h?
    let groupOut = false;
    if (variant.groupExitPct) {
      const gi = btcIdx.get(t);
      if (gi !== undefined && gi >= 24) {
        const low24 = Math.min(...btc.slice(gi - 23, gi + 1).map((x) => x.l));
        groupOut = (btc[gi].c / low24 - 1) * 100 >= variant.groupExitPct;
      }
    }
    // Barrido de cortos: la señal de la vela anterior (ya cerrada) se aplica a esta.
    const squeezeNow = !!variant.squeeze?.hours.has(t - HOUR);
    if (squeezeNow) lastSqueeze = t;
    // 1) Posiciones abiertas con la vela de esta hora.
    const keep: Pos[] = [];
    for (const p of pos) {
      const pt = variant.partialTp;
      if (pt && p.short && !p.added && p.hedgeFor === undefined && p.tpAt === undefined && p.risk && p.risk > 0) {
        // Se parte en dos al empezar a vigilarlo: la parte que recoge va al final de la lista y se mira en esta hora.
        const part: Pos = { ...p, qty: p.qty * pt.frac, cost: p.cost * pt.frac, tpAt: p.entry - pt.atR * p.risk };
        p.qty *= 1 - pt.frac;
        p.cost *= 1 - pt.frac;
        p.tpAt = 0;
        part.buddy = p;
        pos.push(part);
      }
      const bar = barAt(p.base, t);
      if (!bar) { keep.push(p); continue; }
      if (p.hedgeFor !== undefined) {
        // Largo de cobertura: paga funding si es positivo; se cierra al cerrarse su corto (abajo).
        const fr = kraken ? funding?.get(p.base)?.get(t) : undefined;
        if (fr !== undefined) {
          const f = p.qty * bar.o * fr;
          cash -= f;
          fundingTotal -= f;
        }
        keep.push(p);
        continue;
      }
      if (p.short && squeezeNow && variant.squeeze!.mode !== "none" && (variant.squeeze!.mode === "close" || bar.o >= p.entry)) {
        close(p, bar.o, exitFee, "stop", t);
        continue;
      }
      if (p.short) {
        // Stop por encima; primero se mira si saltó con el máximo de la vela, luego se baja con el mínimo.
        // Funding de la hora: un corto cobra si la tasa es positiva y paga si es negativa.
        const fr = kraken ? funding?.get(p.base)?.get(t) : undefined;
        if (fr !== undefined) {
          const f = p.qty * bar.o * fr;
          cash += f;
          fundingTotal += f;
        }
        // Liquidación (margen aislado): subida de ~1/apalancamiento menos el margen de mantenimiento (0,5 %).
        const pl = p.lev ?? lev;
        const liq = pl > 1 ? p.entry * (1 + 1 / pl - 0.005) : Infinity;
        if (liq < p.stop && bar.h >= liq) {
          liquidations++;
          close(p, liq, exitFee, "stop", t);
        } else if (variant.scalp?.optimistic && p.target > 0 && bar.l <= p.target) close(p, Math.min(p.target, bar.o), exitFee, "objetivo", t);
        else if (tpHit(p, bar) && variant.takeProfit?.optimistic) close(p, Math.min(tpLevel(p), bar.o), TP_FEE, "objetivo", t);
        else if (bar.h >= p.stop) close(p, Math.max(p.stop, bar.o), exitFee, "stop", t);
        else if (p.target > 0 && bar.l <= p.target) close(p, Math.min(p.target, bar.o), exitFee, "objetivo", t);
        else if (tpHit(p, bar)) close(p, Math.min(tpLevel(p), bar.o), TP_FEE, "objetivo", t);
        else if (
          variant.timeExit && !p.added && p.risk && (t + HOUR - p.openedAt) / HOUR >= variant.timeExit.hours &&
          (p.entry - Math.min(p.low ?? p.entry, bar.l)) / p.risk < variant.timeExit.needR
        ) close(p, bar.c * (1 + slip), exitFee, "tiempo", t);
        else {
          p.low = Math.min(p.low ?? p.entry, bar.l);
          // Stop con espacio al principio: con el paso de las horas, la distancia vuelve a la normal.
          const ws = variant.wideStop;
          if (ws?.decay && p.trailBase) {
            const hrs = (t + HOUR - p.openedAt) / HOUR;
            const f = ws.decay.linear ? Math.min(1, hrs / ws.decay.hours) : hrs >= ws.decay.hours ? 1 : 0;
            p.trail = p.trailBase * (ws.mul + (ws.decay.to - ws.mul) * f);
          }
          p.stop = Math.min(p.stop, p.low + p.trail!);
          // Gestión del stop con ganancia (se aplica desde la vela siguiente: sin mirar dentro de la vela).
          const sr = variant.stopRule;
          if (sr && p.risk && p.risk > 0) {
            const gainR = (p.entry - p.low) / p.risk;
            if (sr.breakeven && gainR >= sr.breakeven.armR) p.stop = Math.min(p.stop, p.entry * (1 - entryFee - exitFee));
            if (sr.tighten && gainR >= sr.tighten.armR) p.stop = Math.min(p.stop, p.low + sr.tighten.trailR * p.risk);
          }
          const lk = variant.lock;
          if (lk && p.short && p.hedgeFor === undefined && p.low !== undefined && (p.entry - p.low) / p.entry >= lk.armPct / 100) {
            p.stop = Math.min(p.stop, p.entry * (1 - lk.lockPct / 100));
            if (lk.trailPct) p.stop = Math.min(p.stop, p.low * (1 + lk.trailPct / 100));
          }
          const gR = p.risk && p.risk > 0 ? (p.entry - p.low) / p.risk : 0;
          // Dejar correr: a partir de armR·R el stop baja más despacio (a trailR·R del mínimo).
          if (variant.letRun && p.risk && gR >= variant.letRun.armR) p.trail = Math.max(p.trail ?? 0, variant.letRun.trailR * p.risk);
          // Salir en el pánico: la moneda cae más del % en 24 h → se cierra al cierre de la hora.
          if (variant.panicExitPct) {
            const ci = idx.get(p.base)?.get(t);
            const ago = ci !== undefined && ci >= 24 ? series.get(p.base)![ci - 24].c : null;
            if (ago && (bar.c / ago - 1) * 100 <= -variant.panicExitPct) {
              close(p, bar.c, exitFee, "objetivo", t);
              continue;
            }
          }
          // Stop de grupo: Bitcoin rebota con fuerza → fuera todos los cortos.
          if (groupOut) {
            close(p, bar.c, exitFee, "stop", t);
            continue;
          }
          // Añadir a la que funciona: otro corto igual al nivel de armR·R; el stop de los dos, a la entrada del primero.
          const py = variant.pyramid;
          const nextAdd = (p.adds ?? 0) + 1;
          if (py && !p.added && p.risk && nextAdd <= (py.maxAdds ?? 1) && gR >= py.armR * nextAdd) {
            p.adds = nextAdd;
            const addAt = p.entry - py.armR * nextAdd * p.risk;
            const budget = Math.min(cash, lastEquity * (variant.size ?? SIZE) * (py.sizeFactor ?? 1));
            if (budget >= 10) {
              cash -= budget;
              const pl2 = p.lev ?? lev;
              p.stop = Math.min(p.stop, p.entry * (1 - entryFee - exitFee));
              // Con deslizamiento, el añadido se vende más abajo que el nivel de 1 R.
              const fill = addAt * (1 - slip);
              keep.push({ base: p.base, qty: (budget * pl2 * (1 - entryFee)) / fill, entry: fill, stop: Math.min(p.stop, p.entry), target: 0, openedAt: t, cost: budget, short: true, trail: p.trail, low: p.low, lev: pl2, risk: p.entry - addAt, added: true });
            }
          }
          keep.push(p);
        }
        continue;
      }
      if (p.trail) {
        // Rupturas: stop que sube detrás del máximo alcanzado; sin objetivo ni límite de tiempo.
        if (bar.l <= p.stop) close(p, Math.min(p.stop, bar.o), TAKER, "stop", t);
        else {
          p.high = Math.max(p.high ?? p.entry, bar.h);
          p.stop = Math.max(p.stop, p.high - p.trail);
          keep.push(p);
        }
        continue;
      }
      if (bar.l <= p.stop) close(p, Math.min(p.stop, bar.o), TAKER, "stop", t);
      else if (bar.h >= p.target) close(p, Math.max(p.target, bar.o), 0, "objetivo", t);
      else if ((t + HOUR - p.openedAt) / HOUR >= MAX_HOLD) close(p, bar.c, TAKER, "tiempo", t);
      else keep.push(p);
    }
    // Coberturas cuyo corto se ha cerrado: fuera al cierre de la hora.
    pos = keep.filter((p) => {
      if (p.hedgeFor === undefined || !closedIds.has(p.hedgeFor)) return true;
      const b = barAt(p.base, t);
      close(p, b?.c ?? p.entry, exitFee, "tiempo", t);
      return false;
    });
    // 2) Órdenes que esperan: se llenan si la vela baja a su precio (si también rompe el stop, fallo).
    const waiting: Order[] = [];
    for (const o of orders) {
      const bar = barAt(o.base, t);
      if (short) {
        if (bar && bar.h >= o.entry) {
          const ol = o.lev ?? lev;
          const p: Pos = { base: o.base, qty: (o.budget * ol * (1 - entryFee)) / o.entry, entry: o.entry, stop: o.stop, target: 0, openedAt: t, cost: o.budget, short: true, trail: o.target, low: o.entry, lev: ol, risk: o.stop - o.entry };
          const ws = variant.wideStop;
          if (ws && p.risk! > 0) {
            // Distancia base: la de la regla o la del ATR; arranca a ws.mul veces. Mismo riesgo en euros que la regla.
            let base = p.risk!;
            let trailBase = p.trail!;
            if (ws.atr) {
              const ai = idx.get(o.base)?.get(t);
              const sb = series.get(o.base)!;
              if (ai !== undefined && ai >= 15) {
                let tr = 0;
                for (let j = ai - 13; j <= ai; j++) tr += Math.max(sb[j].h - sb[j].l, Math.abs(sb[j].h - sb[j - 1].c), Math.abs(sb[j].l - sb[j - 1].c));
                const d = (ws.atr * tr) / 14;
                trailBase = trailBase * (d / base);
                base = d;
              }
            }
            const dist = base * ws.mul;
            p.qty = p.qty * Math.min(1, p.risk! / dist);
            p.stop = p.entry + dist;
            p.trailBase = trailBase;
            p.trail = trailBase * ws.mul;
            p.risk = base;
            if (bar.h >= p.stop) close(p, p.stop, exitFee, "stop", t);
            else pos.push(p);
            continue;
          }
          const sc = variant.scalp;
          if (sc && p.risk! > 0) {
            // Tiro corto: stop y objetivo fijos, sin stop que baja.
            p.stop = p.entry + sc.stopR * p.risk!;
            p.target = p.entry - sc.targetR * p.risk!;
            p.trail = Infinity;
            if (sc.optimistic && bar.l <= p.target) close(p, p.target, exitFee, "objetivo", t);
            else if (bar.h >= p.stop) close(p, p.stop, exitFee, "stop", t);
            else pos.push(p);
          } else if (bar.h >= o.stop) close(p, o.stop, exitFee, "stop", t);
          else if (variant.hedge) {
            // Cobertura: largo del mismo tamaño en la más fuerte (o Bitcoin) al cierre de la hora.
            p.id = nextId++;
            pos.push(p);
            const ch = (b: string) => {
              const i = idx.get(b)?.get(t);
              return i === undefined || i < 24 ? -Infinity : series.get(b)![i].c / series.get(b)![i - 24].c - 1;
            };
            const pick = variant.hedge === "btc" ? (o.base === "BTC" ? "ETH" : "BTC") : coins.filter((b) => b !== o.base).sort((a, b) => ch(b) - ch(a))[0];
            const hb = pick ? barAt(pick, t) : null;
            if (hb && cash >= o.budget) {
              cash -= o.budget;
              pos.push({ base: pick!, qty: (o.budget * ol * (1 - exitFee)) / hb.c, entry: hb.c, stop: 0, target: 0, openedAt: t, cost: o.budget, short: false, lev: ol, hedgeFor: p.id });
            }
          } else if (variant.stopRule?.partial && p.risk! > 0) {
            // Dos mitades: una con objetivo a atR·R; la otra, con el stop de siempre.
            const half = (target: number): Pos => ({ ...p, qty: p.qty / 2, cost: p.cost / 2, target });
            pos.push(half(p.entry - variant.stopRule.partial.atR * p.risk!), half(0));
          } else pos.push(p);
        } else cash += o.budget; // no se llenó en su hora: se cancela
        continue;
      }
      if (bar && bar.l <= o.entry) {
        const qty = o.budget / o.entry;
        const p: Pos = { base: o.base, qty, entry: o.entry, stop: o.stop, target: o.trail ? Infinity : o.target, openedAt: t, cost: o.budget, trail: o.trail, high: o.entry };
        if (bar.l <= o.stop) close(p, o.stop, TAKER, "stop", t);
        else pos.push(p);
      } else if (t + HOUR < o.until) waiting.push(o);
      else cash += o.budget; // caduca: se libera el dinero reservado
    }
    orders = waiting;
    // Valor de la cartera al cierre de la hora.
    let equity = cash + orders.reduce((s, o) => s + o.budget, 0);
    for (const p of pos) {
      const c = barAt(p.base, t)?.c ?? p.entry;
      equity += p.short ? Math.max(0, p.cost + p.qty * (p.entry - c)) : p.hedgeFor !== undefined ? Math.max(0, p.cost + p.qty * (c - p.entry)) : p.qty * c;
    }
    lastEquity = equity;
    peak = Math.max(peak, equity);
    maxDd = Math.max(maxDd, (peak - equity) / peak);
    const dkey = new Date(t).toISOString().slice(0, 10);
    const dd = daily.get(dkey);
    if (!dd) daily.set(dkey, { start: equity, end: equity });
    else dd.end = equity;
    const m = new Date(t).toISOString().slice(0, 7);
    const mm = monthly.get(m);
    if (!mm) monthly.set(m, { start: equity, end: equity });
    else mm.end = equity;
    // 3) Escáner al cierre de la hora.
    const bi = btcIdx.get(t);
    if (bi === undefined || bi < 24) continue;
    if (!short && (btc[bi].c / btc[bi - 24].c - 1) * 100 < -3) continue;
    if (variant.regime && attack) {
      const on = attack.get(new Date(t).toISOString().slice(0, 10));
      if (on === undefined || (variant.regime === "ataque") !== on) continue;
    }
    if (t < pausedUntil) continue;
    if (variant.scoreGate) {
      const sc = variant.scoreGate.scores.get(new Date(t).toISOString().slice(0, 10));
      if (sc === undefined || sc > variant.scoreGate.max) continue;
    }
    if (variant.btcConfirm) {
      const win = btc.slice(bi - 23, bi + 1);
      const lo = Math.min(...win.map((x) => x.l)), hi = Math.max(...win.map((x) => x.h));
      if (!(hi > lo) || (btc[bi].c - lo) / (hi - lo) > 1 / 3) continue;
    }
    if (variant.capitulationPct && bi >= 72 && (btc[bi].c / btc[bi - 72].c - 1) * 100 < -variant.capitulationPct) continue;
    const funding24 = (base: string) => {
      const m = funding?.get(base);
      if (!m) return undefined;
      let sum = 0, n = 0;
      for (let k = 0; k < 24; k++) {
        const f = m.get(t - k * HOUR);
        if (f !== undefined) { sum += f; n++; }
      }
      return n ? sum : undefined;
    };
    if (variant.fundingFilter === "btc" && (funding24("BTC") ?? 0) < 0) continue;
    // Horas en que se abre (la decisión es al cierre de la vela).
    if (variant.activeHours) {
      const d = new Date(t + HOUR);
      const h = d.getUTCHours();
      const ah = variant.activeHours;
      if (h < ah.from || h >= ah.to || (ah.weekdays && (d.getUTCDay() === 0 || d.getUTCDay() === 6))) continue;
    }
    let scanCoins = coins;
    let sizeMul = 1;
    if (variant.side === "short" && (variant.breadth || variant.weakest || variant.confidence)) {
      // Cuántas monedas dan señal de corto ahora (misma regla que abajo) y quién cae más en 24 h.
      const change24 = (b: string) => {
        const i = idx.get(b)?.get(t);
        return i === undefined || i < 24 ? Infinity : series.get(b)![i].c / series.get(b)![i - 24].c - 1;
      };
      if (variant.breadth || variant.confidence) {
        const signals = coins.filter((b) => {
          const i = idx.get(b)?.get(t);
          if (i === undefined || i < 24) return false;
          const bars = series.get(b)!.slice(i - 23, i + 1);
          const price = bars[bars.length - 1].c;
          const r = noiseIdea(bars, price);
          return !!r && r.entry >= price;
        }).length;
        if (variant.breadth && signals < variant.breadth) continue;
        if (variant.confidence) {
          const btc24 = (btc[bi].c / btc[bi - 24].c - 1) * 100;
          const cf = variant.confidence;
          sizeMul = signals >= 3 && btc24 <= -cf.btcDropPct ? cf.boost : signals <= 1 && btc24 >= 0 ? cf.cut : 1;
        }
      }
      if (variant.weakest) scanCoins = [...coins].sort((a, b) => change24(a) - change24(b));
    }
    let allowedCoins: Set<string> | null = null;
    if (variant.strength) {
      const st = variant.strength;
      const ranked: [string, number][] = [];
      for (const b of coins) {
        const i = idx.get(b)?.get(t);
        if (i === undefined || i < st.days * 24) continue;
        const sr = series.get(b)!;
        ranked.push([b, sr[i].c / sr[i - st.days * 24].c - 1]);
      }
      ranked.sort((a, b) => a[1] - b[1]);
      allowedCoins = new Set((st.weakest ? ranked.slice(0, st.keep) : ranked.slice(-st.keep)).map((x) => x[0]));
    }
    // Barrido de cortos reciente: sin cortos nuevos durante blockHours.
    if (variant.squeeze?.blockHours && t - lastSqueeze < variant.squeeze.blockHours * HOUR) continue;
    let openedNow = 0;
    const busy = new Set([...pos.map((p) => p.base), ...orders.map((o) => o.base)]);
    for (const b of scanCoins) {
      if (pos.filter((x) => x.hedgeFor === undefined).length + orders.length >= (variant.maxOpen ?? SLOTS)) break;
      if (variant.maxPerHour && openedNow >= variant.maxPerHour) break;
      if (busy.has(b)) continue;
      if (allowedCoins && !allowedCoins.has(b)) continue;
      // Segunda oportunidad: la moneda que acaba de sacarnos por el stop vuelve a perder su mínimo → otra vez dentro.
      const re = variant.reentry ? reStop.get(b) : undefined;
      if (re) {
        const ri = idx.get(b)?.get(t);
        if (t > re.until) reStop.delete(b);
        else if (ri !== undefined && series.get(b)![ri].c < re.low) {
          const c = series.get(b)![ri].c;
          const budget = Math.min(cash, equity * (variant.size ?? SIZE));
          if (budget >= 10) {
            cash -= budget;
            openedNow++;
            busy.add(b);
            reStop.delete(b);
            pos.push({ base: b, qty: (budget * lev * (1 - exitFee)) / c, entry: c, stop: c + re.risk, target: 0, openedAt: t + HOUR, cost: budget, short: true, trail: re.trail, low: c, lev, risk: re.risk });
            continue;
          }
        }
      }
      if (variant.fundingFilter === "coin" && (funding24(b) ?? 0) < 0) continue;
      const i = idx.get(b)?.get(t);
      if (i === undefined || i < 24) continue;
      if (rebound) {
        const left = lastExit.get(b);
        if (left !== undefined && t - left < rp.cooldownHours * HOUR) continue;
        if (i < rp.maPeriod) continue;
        const r = bounceShortIdea(series.get(b)!.slice(i - rp.maPeriod + 1, i + 1), rp);
        if (!r) continue;
        const budget = Math.min(cash, equity * (variant.size ?? SIZE));
        if (budget < 10) break;
        cash -= budget;
        const leg = (cost: number, target: number): Pos => ({ base: b, qty: (cost * lev * (1 - exitFee)) / r.entry, entry: r.entry, stop: r.stop, target, openedAt: t + HOUR, cost, short: true, trail: r.risk, low: r.entry });
        // A mercado al cierre de la hora; el stop baja detrás del precio a la distancia del riesgo inicial.
        if (variant.split) pos.push(leg(budget / 2, r.target), leg(budget / 2, 0));
        else pos.push(leg(budget, 0));
        continue;
      }
      if (crash) {
        const left = lastExit.get(b);
        if (left !== undefined && t - left < AVALANCHA.cooldownHours * HOUR) continue;
        const r = crashIdea(series.get(b)!.slice(i - 24, i + 1), (btc[bi].c / btc[bi - 24].c - 1) * 100);
        if (!r) continue;
        const budget = Math.min(cash, equity * (variant.size ?? SIZE));
        if (budget < 10) break;
        cash -= budget;
        // A mercado al cierre de la hora (comisión de taker); se vigila desde la hora siguiente.
        pos.push({ base: b, qty: (budget * lev * (1 - exitFee)) / r.entry, entry: r.entry, stop: r.stop, target: 0, openedAt: t + HOUR, cost: budget, short: true, trail: r.trail, low: r.entry });
        continue;
      }
      if (breakout) {
        // Rango de las 24 h anteriores (sin la vela de ahora) y cierre por encima de su techo.
        if (i < 25) continue;
        const prev = series.get(b)!.slice(i - 24, i);
        const rp = noiseIdea(prev, prev[prev.length - 1].c, 0);
        if (!rp) continue;
        const w = (rp.target - rp.invalidation) / 1.1;
        const hi = rp.invalidation + 0.3 * w + w;
        if (!(series.get(b)![i].c > hi)) continue;
        const budget = Math.min(cash, equity * (variant.size ?? SIZE));
        if (budget < 10) break;
        cash -= budget;
        orders.push({ base: b, entry: hi, stop: hi - 0.25 * w, target: Infinity, until: t + HOUR + ENTRY_WAIT * HOUR, budget, trail: 0.5 * w });
        continue;
      }
      const bars = series.get(b)!.slice(i - 23, i + 1);
      const price = bars[bars.length - 1].c;
      const r = noiseIdea(bars, price);
      if (!r) continue;
      if (short && variant.sweep?.skipHours && i >= 24 + variant.sweep.skipHours) {
        const all = series.get(b)!;
        let swept = false;
        for (let k = i - variant.sweep.skipHours + 1; k <= i && !swept; k++) {
          let prevLow = Infinity;
          for (let j = k - 24; j < k; j++) prevLow = Math.min(prevLow, all[j].l);
          if (all[k].l < prevLow && all[k].c > prevLow) swept = true;
        }
        if (swept) continue;
      }
      if (short && variant.sweep?.confirmHours) {
        let pend = sweepWait.get(b);
        // Una señal vieja (sin confirmar a tiempo) no vale: se empieza de nuevo.
        if (pend && t - pend.t > (variant.sweep.confirmHours + 2) * HOUR) {
          sweepWait.delete(b);
          pend = undefined;
        }
        if (!pend) {
          if (r.entry >= price) sweepWait.set(b, { t, c: price });
          continue;
        }
        if (t - pend.t < variant.sweep.confirmHours * HOUR) continue;
        sweepWait.delete(b);
        if (!(price < pend.c)) continue;
      }
      const budget = Math.min(cash, equity * (variant.size ?? SIZE) * sizeMul);
      if (budget < 10) break;
      if (short) {
        // Solo cuando ya está en la parte baja del rango: corto con orden limitada al cierre (maker).
        if (r.entry < price) continue;
        const w = (r.target - r.invalidation) / 1.1; // ancho del rango (objetivo − stop = 1,1 rangos)
        const lo = r.invalidation + 0.3 * w;
        let orderLev: number | undefined;
        if (variant.dynamicLeverage) {
          const dl = variant.dynamicLeverage;
          const ref = dl.basis === "btc" ? btc : series.get(b)!;
          const ri = dl.basis === "btc" ? bi : i;
          const now = hourlyVol(ref, ri, 24), month = hourlyVol(ref, ri, 720);
          orderLev = now && month ? Math.min(dl.max, Math.max(dl.min, dl.base * (month / now))) : dl.base;
          levUsed.push(orderLev);
        }
        cash -= budget;
        openedNow++;
        orders.push({ base: b, entry: price, stop: lo + 0.5 * w, target: 0.5 * w, until: t + 2 * HOUR, budget, lev: orderLev });
        continue;
      }
      const target = variant.targetFraction ? r.entry + (r.target - r.entry) * variant.targetFraction : r.target;
      cash -= budget;
      if (r.entry >= price) {
        // Ya en la parte baja: compra al momento (taker).
        pos.push({ base: b, qty: (budget * (1 - TAKER)) / price, entry: price, stop: r.invalidation, target, openedAt: t + HOUR, cost: budget });
      } else orders.push({ base: b, entry: r.entry, stop: r.invalidation, target, until: t + HOUR + ENTRY_WAIT * HOUR, budget });
    }
  }
  // Cierre final al último precio.
  const last = hours[hours.length - 1];
  for (const p of pos) close(p, barAt(p.base, last)?.c ?? p.entry, TAKER, "tiempo", last);
  for (const o of orders) cash += o.budget;
  const wins = trades.filter((x) => x.pct > 0);
  const losses = trades.filter((x) => x.pct <= 0);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return {
    variant: variant.name,
    final: r2(cash),
    returnPct: r2((cash / startCash - 1) * 100),
    maxDrawdownPct: r2(maxDd * 100),
    trades: trades.length,
    winRatePct: r2((wins.length / Math.max(1, trades.length)) * 100),
    avgWinPct: r2(avg(wins.map((x) => x.pct))),
    avgLossPct: r2(avg(losses.map((x) => x.pct))),
    fundingEur: r2(fundingTotal),
    leverage: lev,
    avgLeverage: levUsed.length ? r2(levUsed.reduce((a, x) => a + x, 0) / levUsed.length) : lev,
    liquidations,
    byPhase: (["ataque", "defensa"] as const).map((ph) => {
      const xs = trades.filter((x) => x.phase === ph);
      return { phase: ph, trades: xs.length, winRatePct: r2((xs.filter((x) => x.pct > 0).length / Math.max(1, xs.length)) * 100), avgPct: r2(avg(xs.map((x) => x.pct))) };
    }),
    exits: { objetivo: trades.filter((x) => x.exit === "objetivo").length, stop: trades.filter((x) => x.exit === "stop").length, tiempo: trades.filter((x) => x.exit === "tiempo").length },
    monthly: [...monthly.entries()].map(([m, v]) => ({ m, pct: r2((v.end / v.start - 1) * 100) })),
    daily: [...daily.entries()].map(([d, v]) => ({ d, pct: Math.round((v.end / v.start - 1) * 1e5) / 1e3 })),
    /** Operaciones una a una (para contrastar con las reales); las rutas que guardan resultados la quitan. */
    list: trades,
  };
}

/** Correlación de los resultados diarios de dos simulaciones (1: ganan y pierden los mismos días; 0: nada que ver). */
export function dailyCorrelation(a: { d: string; pct: number }[], b: { d: string; pct: number }[]) {
  const mb = new Map(b.map((x) => [x.d, x.pct]));
  const pairs = a.filter((x) => mb.has(x.d)).map((x) => [x.pct, mb.get(x.d)!] as const).filter(([x, y]) => x !== 0 || y !== 0);
  if (pairs.length < 10) return null;
  const n = pairs.length;
  const ma = pairs.reduce((s, [x]) => s + x, 0) / n;
  const mbv = pairs.reduce((s, [, y]) => s + y, 0) / n;
  let cov = 0, va = 0, vb = 0;
  for (const [x, y] of pairs) {
    cov += (x - ma) * (y - mbv);
    va += (x - ma) ** 2;
    vb += (y - mbv) ** 2;
  }
  return va > 0 && vb > 0 ? Math.round((cov / Math.sqrt(va * vb)) * 100) / 100 : null;
}
