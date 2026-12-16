import { isOfficialDeployment } from "@/lib/app/official";
import { pnlView, setPnlSince } from "@/lib/trading/pnl";
import { after, NextResponse } from "next/server";
import { chartBars } from "@/lib/trading/kamikaze/market";
import { applyAiSettings } from "@/lib/ai/usage";
import { addMyAgent, getWallets, myAgents, removeMyAgent } from "@/lib/trading/wallets";
import { getMarketPhase } from "@/lib/trading/chip/phase-service";
import { listSignals } from "@/lib/trading/semaforo";
import { goldReserveView } from "@/lib/trading/gestor/reserva";
import { INTERVALS, velas, type Interval } from "@/lib/trading/velas";
import { listDetector, listVolatility } from "@/lib/trading/detectores/volatilidad";
import { BIG_COINS } from "@/lib/trading/kamikaze/roster";
import { RANGE_EXTRA } from "@/lib/trading/detectores/rango-core";
import { VOL_MARKETS, type VolMarket } from "@/lib/trading/detectores/volatilidad-core";
import { getPulse } from "@/lib/trading/pulse/service";
import { getSummary } from "@/lib/trading/summary";
import { listNotifications, markAllRead } from "@/lib/trading/notifications";
import { buyManual, manualView, sellManual, setManualTrail } from "@/lib/trading/manual/service";
import { tradingContext as connectorContext } from "@/lib/connectors/context";
import {
  accountDetail,
  closePosition,
  openAccount,
  parseOrder,
  placeOrder,
  updateSettings,
  updateStops,
} from "@/lib/trading/accounts";
import {
  addInstrument,
  getInstrument,
  getLibrary,
  getOverview,
  getStatus,
  listInstruments,
  runDaily,
  setInstrumentActive,
  simulate,
} from "@/lib/trading/service";
import { listNews, normalizeNewsFilters, syncNews } from "@/lib/trading/news/service";
import { decideProposal, executeProposalOnBroker, getCommittee, runCommittee } from "@/lib/trading/committee/service";
import { canDirectAgents, getAgents, maybeRunAgents, resetAgent, runAgent } from "@/lib/trading/agents/service";
import { getPortfolio, setCopy, stopCopy } from "@/lib/trading/agents/copy";
import { getOpportunities } from "@/lib/trading/agents/opportunities";
import { brokerLinks, brokerStatus, linkInstruments, listBrackets, runBrokerGuardian, setBrokerAutonomy } from "@/lib/trading/broker/service";
import { isBrokerError, type BrokerActor } from "@/lib/brokers/types";
import { refreshLive } from "@/lib/trading/live";
import { kamikazeTick } from "@/lib/trading/kamikaze/engine";
import { faroAnalysis, faroView } from "@/lib/trading/faro/engine";
import { closeMirrorPositions, mirrorView, pauseMirror, setMirror, setMirrorLeverage, stopMirror } from "@/lib/trading/mirror/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type RouteContext = { params: Promise<{ action: string[] }> };

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}
/** Prisma P2021: la tabla no existe (falta aplicar la migración). */
function missingTables(e: unknown) {
  return !!e && typeof e === "object" && (e as { code?: unknown }).code === "P2021";
}
const MIGRATION_HINT =
  "Faltan tablas de trading en la base de datos: ejecuta las migraciones de prisma/migrations que empiezan por 20261110 y 20261111 (trading, noticias, comité e integraciones de brókeres)";
const message = (e: unknown) => (e instanceof Error ? e.message.slice(0, 400) : "No se pudo completar la operación");

export async function GET(req: Request, route: RouteContext) {
  await applyAiSettings();
  const ctx = await connectorContext();
  if (!ctx) return fail("No autenticado", 401);
  const action = (await route.params).action.join("/");
  const url = new URL(req.url);
  try {
    if (action === "overview") return NextResponse.json({ ...(await getOverview(ctx.workspaceId)), canManage: ctx.canManage });
    if (action === "instrument") {
      const symbol = (url.searchParams.get("symbol") || "").trim().toUpperCase();
      if (!symbol) return fail("Falta el valor");
      return NextResponse.json(await getInstrument(ctx.workspaceId, symbol));
    }
    if (action === "manual") return NextResponse.json(await manualView(ctx.workspaceId));
    if (action === "pnl") return NextResponse.json(await pnlView(ctx.workspaceId));
    if (action === "trade-chart") {
      // Precio de una operación de Mi cartera (desde un poco antes de entrar hasta su salida o ahora).
      const symbol = (url.searchParams.get("symbol") || "").trim().toUpperCase();
      const from = Number(url.searchParams.get("from"));
      const to = Number(url.searchParams.get("to")) || Date.now();
      if (!symbol || !Number.isFinite(from) || from <= 0 || to <= from) return fail("Faltan el valor o las fechas");
      return NextResponse.json({ points: await chartBars(symbol, from, Math.min(to, Date.now())).catch(() => []) });
    }
    if (action === "phase") return NextResponse.json(await getMarketPhase());
    // GESTOR de cartera: reserva en oro de lo parado (simulada por ahora).
    if (action === "reserva") return NextResponse.json(await goldReserveView(ctx.workspaceId));
    // Detector de volatilidad de un mercado: decisiones guardadas y su nota.
    if (action === "detectores/volatilidad") {
      const m = url.searchParams.get("mercado") ?? "cripto";
      if (!VOL_MARKETS.some((x) => x.key === m)) return fail("Mercado desconocido");
      return NextResponse.json(await listVolatility(m as VolMarket));
    }
    // Detector de rango del día de una moneda de CENTINELA.
    if (action === "detectores/rango") {
      const raw = url.searchParams.get("moneda") ?? "BTC";
      const m = RANGE_EXTRA.some((x) => x.key === raw) ? raw : raw.toUpperCase();
      if (!BIG_COINS.includes(m) && !RANGE_EXTRA.some((x) => x.key === m)) return fail("Mercado desconocido");
      return NextResponse.json(await listDetector("rango", m));
    }
    // Velas de Bitcoin o del S&P 500 para Mercado: ?activo=btc|sp500&intervalo=1h|4h|1d|1w.
    if (action === "velas") {
      const activo = url.searchParams.get("activo") === "sp500" ? "sp500" : "btc";
      const iv = (INTERVALS as string[]).includes(url.searchParams.get("intervalo") ?? "") ? (url.searchParams.get("intervalo") as Interval) : "1h";
      return NextResponse.json(await velas(activo, iv));
    }
    // El SEMÁFORO de hoy para el panel izquierdo: estado, motivo, cuántos días lleva así y qué agente trabaja.
    // Previsión del semáforo frente a lo que pasó (Mercado · Resumen): los últimos 180 días, del más reciente al más antiguo.
    if (action === "semaforo/historial") {
      const rows = await listSignals(180);
      return NextResponse.json(rows.map((r) => ({ day: r.day, state: r.state, reason: r.reason, d1: r.fwd?.d1 ?? null, d3: r.fwd?.d3 ?? null, d7: r.fwd?.d7 ?? null, ret1: (r.inputs as { ret1?: number } | null)?.ret1 ?? null })));
    }
    if (action === "semaforo") {
      const rows = await listSignals(60);
      const today = rows[0];
      if (!today) return NextResponse.json(null);
      let days = 0;
      for (const r of rows) {
        if (r.state !== today.state) break;
        days++;
      }
      const btc = (today.inputs as { btcPhase?: string } | null)?.btcPhase ?? null;
      const agent = today.state === "flojo" && today.allow_shorts ? "CENTINELA" : today.state === "fuerte" && btc === "ataque" ? "TRAMOS" : null;
      return NextResponse.json({ day: today.day, state: today.state, reason: today.reason, days, agent });
    }
    // faroOn: con FARO apagado (Consumo de IA) la pantalla no enseña su estado de «publicando / en pausa».
    if (action === "pulse") {
      const pulse = await getPulse();
      const faroOn = process.env.TRADING_FARO_ENABLED !== "false";
      return NextResponse.json({ ...pulse, faroOn, reads: faroOn ? pulse.reads : pulse.reads.filter((r) => r.key !== "faro2") });
    }
    if (action === "summary") return NextResponse.json(await getSummary({ userId: ctx.userId, workspaceId: ctx.workspaceId }));
    if (action === "notifications") return NextResponse.json(await listNotifications());
    if (action === "mine") return NextResponse.json(await myAgents(ctx.workspaceId));
    if (action === "wallets") {
      return NextResponse.json(await getWallets({ kind: "user", userId: ctx.userId, workspaceId: ctx.workspaceId, canManage: ctx.canManage }, url.searchParams.get("history") === "1"));
    }
    if (action === "status") {
      // Con la bolsa abierta: precio en directo y órdenes pendientes ejecutadas en la apertura (si toca).
      const live = await refreshLive(6_000).catch((e) => {
        console.error("[trading] live", e);
        return null;
      });
      // Y, sin hacer esperar a la pantalla, la reunión del agente al que le toque (si le toca).
      if (isOfficialDeployment()) after(() => maybeRunAgents().catch((e) => console.error("[trading] reunión de agentes", e)));
      // Los kamikazes: vigilancia cada pocos minutos y su decisión con IA cuando les toca.
      if (isOfficialDeployment()) after(() => kamikazeTick().catch((e) => console.error("[trading] kamikazes", e)));
      return NextResponse.json({ ...(await getStatus(ctx.workspaceId)), canManage: ctx.canManage, live });
    }
    if (action === "news") return NextResponse.json({ ...(await listNews(normalizeNewsFilters(url.searchParams))), canManage: ctx.canManage });
    if (action === "committee") return NextResponse.json({ ...(await getCommittee(ctx.workspaceId)), canManage: ctx.canManage });
    if (action === "library") return NextResponse.json(await getLibrary(url.searchParams.get("market") === "crypto" ? "crypto" : "bolsa"));
    if (action === "broker") {
      const status = await brokerStatus(ctx.workspaceId);
      return NextResponse.json({
        ...status,
        brackets: status.available ? await listBrackets(ctx.workspaceId) : [],
        links: status.available ? await brokerLinks() : [],
        canManage: ctx.canManage,
      });
    }
    if (action === "account") return NextResponse.json(await accountDetail(ctx.workspaceId));
    if (action === "opportunities") return NextResponse.json(await getOpportunities(ctx.workspaceId));
    if (action === "faro") return NextResponse.json(await faroView(ctx.workspaceId));
    if (action === "faro/analysis") {
      const seg = url.searchParams.get("segmento");
      return NextResponse.json(await faroAnalysis(seg === "faro2" || seg === "descartadas" || seg === "azar" ? seg : "todas"));
    }
    if (action === "mirror") return NextResponse.json({ ...(await mirrorView(ctx.workspaceId)), canManage: ctx.canManage });
    if (action === "agents") return NextResponse.json({ ...(await getAgents(ctx.workspaceId)), canManage: canDirectAgents(ctx.workspaceId), canCopy: ctx.canManage });
    if (action === "portfolio") return NextResponse.json(await getPortfolio(ctx.workspaceId));
    if (action === "instruments") {
      const list = await listInstruments();
      return NextResponse.json({
        items: list.map((i) => ({
          symbol: i.symbol,
          name: i.name,
          sector: i.sector,
          isIndex: i.is_index,
          active: i.active,
          lastCandle: i.last_candle_at?.toISOString().slice(0, 10) ?? null,
          lastError: i.last_error,
        })),
        canManage: ctx.canManage,
      });
    }
    return fail("No encontrado", 404);
  } catch (e) {
    if (isBrokerError(e)) return NextResponse.json(e.toJSON(), { status: e.httpStatus });
    console.error("[trading] GET", action, e);
    if (missingTables(e)) return fail(MIGRATION_HINT, 500);
    return fail(message(e), 500);
  }
}

export async function POST(req: Request, route: RouteContext) {
  await applyAiSettings();
  const ctx = await connectorContext();
  if (!ctx) return fail("No autenticado", 401);
  if (req.headers.get("origin") !== new URL(req.url).origin) return fail("Origen no permitido", 403);
  const action = (await route.params).action.join("/");
  try {
    const raw = await req.text();
    if (raw.length > 16_384) return fail("Petición demasiado grande", 413);
    const body = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;

    if (action === "pnl/since") {
      if (!ctx.canManage) return fail("Solo el propietario o un administrador puede cambiarlo", 403);
      return NextResponse.json(await setPnlSince(ctx.workspaceId, body.since ?? null));
    }
    if (action === "notifications/read") {
      await markAllRead();
      return NextResponse.json({ ok: true });
    }
    if (action === "sync") {
      if (!ctx.canManage) return fail("Solo el propietario o un administrador puede actualizar las cotizaciones", 403);
      return NextResponse.json(await runDaily(45_000, ctx.workspaceId));
    }
    if (action === "news/sync") {
      if (!ctx.canManage) return fail("Solo el propietario o un administrador puede actualizar las noticias", 403);
      return NextResponse.json(await syncNews(45_000));
    }
    if (action === "agents/run" || action === "agents/reset") {
      if (!canDirectAgents(ctx.workspaceId)) return fail("Los agentes son de toda la plataforma: solo los dirige su administrador", 403);
      const agent = String(body.agent ?? "");
      if (action === "agents/run") return NextResponse.json(await runAgent(agent, ctx.userId));
      await resetAgent(agent);
      return NextResponse.json({ ok: true });
    }
    if (action === "manual/buy" || action === "manual/sell") {
      if (!ctx.canManage) return fail("Solo el propietario o un administrador puede operar con el dinero del exchange", 403);
      return NextResponse.json(action === "manual/buy" ? await buyManual(ctx.workspaceId, body) : await sellManual(ctx.workspaceId, body.id));
    }
    if (action === "manual/trail") {
      if (!ctx.canManage) return fail("Solo el propietario o un administrador puede operar con el dinero del exchange", 403);
      return NextResponse.json(await setManualTrail(ctx.workspaceId, body.id, body.trail));
    }
    if (action === "mine/add" || action === "mine/remove") {
      if (!ctx.canManage) return fail("Solo el propietario o un administrador puede cambiar sus agentes", 403);
      return NextResponse.json(action === "mine/add" ? await addMyAgent(ctx.workspaceId, body.agent) : await removeMyAgent(ctx.workspaceId, body.agent));
    }
    if (action === "account/open") {
      if (!ctx.canManage) return fail("Solo el propietario o un administrador puede abrir la cuenta del espacio", 403);
      await openAccount(ctx.workspaceId, body.capital);
      return NextResponse.json({ ok: true });
    }
    if (action === "copy/set") {
      if (!ctx.canManage) return fail("Solo el propietario o un administrador puede cambiar las copias", 403);
      return NextResponse.json(await setCopy(ctx.workspaceId, body.agent, body.weightPct, body.mirror === true));
    }
    if (action === "copy/stop") {
      if (!ctx.canManage) return fail("Solo el propietario o un administrador puede cambiar las copias", 403);
      await stopCopy(ctx.workspaceId, body.agent);
      return NextResponse.json({ ok: true });
    }
    if (action === "mirror/set" || action === "mirror/stop" || action === "mirror/close" || action === "mirror/pause" || action === "mirror/leverage") {
      if (!ctx.canManage) return fail("Solo el propietario o un administrador puede copiar agentes en el bróker", 403);
      if (action === "mirror/set") return NextResponse.json(await setMirror(ctx.workspaceId, body));
      if (action === "mirror/close") return NextResponse.json(await closeMirrorPositions(ctx.workspaceId, body.agent));
      if (action === "mirror/leverage") return NextResponse.json(await setMirrorLeverage(ctx.workspaceId, body.agent, body.leverage));
      if (action === "mirror/pause") return NextResponse.json(await pauseMirror(ctx.workspaceId, body.agent, body.paused === true));
      return NextResponse.json(await stopMirror(ctx.workspaceId, body.agent));
    }
    if (action === "committee/run") {
      if (!ctx.canManage) return fail("Solo el propietario o un administrador puede convocar al comité", 403);
      return NextResponse.json(await runCommittee(ctx.workspaceId, ctx.userId));
    }
    if (action === "committee/decide") {
      const decision = body.decision === "descartar" ? "descartar" : "ejecutar";
      const num = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : undefined);
      return NextResponse.json(
        await decideProposal(ctx.workspaceId, ctx.userId, String(body.proposalId ?? ""), decision, {
          quantity: num(body.quantity),
          stop: num(body.stop),
          target: num(body.target),
          execution: body.execution === "now" ? "now" : "next_open",
        }),
      );
    }
    if (action === "committee/execute-broker" || action === "broker/link" || action === "broker/guardian" || action === "broker/autonomy") {
      if (!ctx.canManage) return fail("Solo el propietario o un administrador puede operar con el bróker", 403);
      // Quien lo pide tiene que ser el dueño de la conexión del bróker (lo comprueba el gateway).
      const requester: BrokerActor = { kind: "user", userId: ctx.userId, workspaceId: ctx.workspaceId, canManage: ctx.canManage };
      if (action === "committee/execute-broker") {
        if (body.confirmDemo !== true) return fail("Falta la confirmación explícita de la operación");
        return NextResponse.json(await executeProposalOnBroker(ctx.workspaceId, String(body.proposalId ?? ""), "comite", requester));
      }
      if (action === "broker/link") return NextResponse.json(await linkInstruments(ctx.workspaceId, requester));
      if (action === "broker/guardian") return NextResponse.json(await runBrokerGuardian(ctx.workspaceId));
      return NextResponse.json(await setBrokerAutonomy(ctx.workspaceId, body.autonomy));
    }
    if (action === "simulate") return NextResponse.json(await simulate(ctx.workspaceId, body));
    if (action === "order") return NextResponse.json(await placeOrder(ctx.workspaceId, ctx.userId, parseOrder(body)));
    if (action === "close") return NextResponse.json(await closePosition(ctx.workspaceId, String(body.positionId ?? "")));
    if (action === "stops") return NextResponse.json(await updateStops(ctx.workspaceId, String(body.positionId ?? ""), body));
    if (action === "settings") {
      await updateSettings(ctx.workspaceId, body);
      return NextResponse.json({ ok: true });
    }
    if (action === "reset") {
      if (body.confirm !== true) return fail("Falta la confirmación");
      await openAccount(ctx.workspaceId, body.capital);
      return NextResponse.json({ ok: true });
    }
    if (action === "instruments") {
      if (!ctx.canManage) return fail("Solo el propietario o un administrador puede cambiar los valores seguidos", 403);
      if (body.op === "add") return NextResponse.json(await addInstrument(body.symbol, body.name));
      if (body.op === "toggle" && typeof body.symbol === "string") {
        await setInstrumentActive(body.symbol, body.active === true);
        return NextResponse.json({ ok: true });
      }
      return fail("Operación no válida");
    }
    return fail("No encontrado", 404);
  } catch (e) {
    if (isBrokerError(e)) return NextResponse.json(e.toJSON(), { status: e.httpStatus });
    console.error("[trading] POST", action, e);
    if (missingTables(e)) return fail(MIGRATION_HINT, 500);
    if (e instanceof SyntaxError) return fail("JSON no válido");
    return fail(message(e), 400);
  }
}
