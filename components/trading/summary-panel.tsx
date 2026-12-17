"use client";
import { kamikazeByKey } from "@/lib/trading/kamikaze/roster";
// Resumen (primera pestaña de Inicio): ¿cómo va mi dinero? Con dinero real, las mismas cifras que Mi cartera,
// la rentabilidad sin contar ingresos (día, semana, mes, todo), lo que hay abierto y las últimas operaciones.
// Los indicadores detallados del mercado quedan en un desplegable al final.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Activity, AlertTriangle, ChevronDown, Gauge, History, Layers, TrendingUp, Wallet } from "lucide-react";
import type { getSummary } from "@/lib/trading/summary";
import type { getPortfolio } from "@/lib/trading/agents/copy";
import type { manualView } from "@/lib/trading/manual/service";
import type { mirrorView } from "@/lib/trading/mirror/service";
import type { myAgents } from "@/lib/trading/wallets";
import Link from "next/link";
import { api, eur, errorText, block as panel, blockFlush as panelFlush } from "./format";
import { useTradingRefresh, useWarmStart } from "./navigation";
import { ErrorNote, ReturnPill, Section, Segmented, Stat } from "./ui";
import { PulsePanel } from "./pulse-panel";
import { Bone, HomeSkeleton } from "./skeletons";
import { AssetIcon } from "./asset-icon";
import { EquityChart, PERIODS, PeriodPicker, realBalancePoints, virtualBalancePoints, type PeriodKey } from "./equity-chart";
import { pnlSeries, realFigures, type PnlView, type Wallets } from "./real-figures";
import { OperationList, isOpen, opsFromManual, opsFromMirror, opsFromPositions, opsFromReserve, sortOps, useGoldReserve } from "./operation";
import type { PositionView } from "@/lib/trading/accounts";

type Summary = Awaited<ReturnType<typeof getSummary>>;
type Virtual = Awaited<ReturnType<typeof getPortfolio>>;
type Mine = Awaited<ReturnType<typeof myAgents>>;
type Manual = Awaited<ReturnType<typeof manualView>>;
type Mirrors = Awaited<ReturnType<typeof mirrorView>>;
type Mode = "real" | "virtual";
type Recent = { id: string; symbol: string; source: string; at: string; status: string; result: number | null };
const displayDate = (at: string) => new Intl.DateTimeFormat("es-ES", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" }).format(new Date(at));

/** Abre el panel de notificaciones (lo escucha la estructura de Trading). */
export const openNotifications = () => window.dispatchEvent(new Event("trading:notifications"));

const nf = (v: number, d = 0) => v.toLocaleString("es-ES", { maximumFractionDigits: d, minimumFractionDigits: d });
const signedEur = (v: number) => `${v >= 0 ? "+" : ""}${eur(v, 2)}`;
const tone = (v: number) => (v > 0.005 ? "text-emerald-600" : v < -0.005 ? "text-red-600" : "text-slate-500");
const STATUS: Record<string, string> = { abierta: "abierta", cerrada: "cerrada", abriendo: "abriendo", vendiendo: "cerrando" };


function RecentList({ items, bare = false }: { items: Recent[]; bare?: boolean }) {
  const list = items.slice(0, bare ? 6 : 3);
  return (
    <div className={bare ? "" : "mt-5 border-t border-slate-100 pt-3"}>
      {!bare && (
        <div className="mb-2 flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-900">Actividad reciente</h3>
          <Link href="/trading/cartera" className="text-xs font-semibold text-blue-600 hover:underline">Ver mi cartera</Link>
        </div>
      )}
      {list.length ? (
        <ul className="divide-y divide-slate-100">
          {list.map(item => (
            <li key={item.id} className="flex items-center gap-3 py-2.5 text-sm">
              <AssetIcon symbol={item.symbol} size="md" />
              <span className="min-w-0 flex-1">
                <b className="block truncate font-semibold text-slate-900">{item.symbol.replace(/-EUR$/, "")}</b>
                <span className="block truncate text-xs text-slate-500">{item.source} · {STATUS[item.status] ?? item.status}</span>
              </span>
              <span className="shrink-0 text-right">
                <span className={`block text-sm font-semibold tabular-nums ${item.result === null ? "text-slate-400" : tone(item.result)}`}>
                  {item.result === null ? "—" : signedEur(item.result)}
                </span>
                <span className="block text-[11px] text-slate-400">{item.at ? displayDate(item.at) : "—"}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="text-xs text-slate-500">No hay operaciones registradas en esta cartera.</p>}
    </div>
  );
}

export function SummaryPanel({ tabs }: { tabs: ReactNode }) {
  const [data, setData] = useState<Summary | null>(null);
  useWarmStart<Summary>("summary", setData);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [mode, setMode] = useState<Mode>("real");
  const [virtual, setVirtual] = useState<Virtual | null>(null);
  const [manual, setManual] = useState<Manual | null>(null);
  const [mirrors, setMirrors] = useState<Mirrors | null>(null);
  const [wallets, setWallets] = useState<Wallets | null>(null);
  const [pnl, setPnl] = useState<PnlView | null>(null);
  const [mine, setMine] = useState<Mine | null>(null);
  // Arranque en caliente: lo último leído (precargado al abrir la app) se pinta al momento y se actualiza después.
  useWarmStart<Virtual>("portfolio", setVirtual);
  useWarmStart<Manual>("manual", setManual);
  useWarmStart<Mirrors>("mirror", setMirrors);
  useWarmStart<Wallets>("wallets", setWallets);
  useWarmStart<Wallets>("wallets?history=1", setWallets);
  useWarmStart<PnlView>("pnl", setPnl);
  useWarmStart<Mine>("mine", setMine);
  // Ya se intentó leer cada modo (aunque fallara): deja de enseñarse el esqueleto.
  const [fetched, setFetched] = useState<Record<Mode, boolean>>({ real: false, virtual: false });
  const [period, setPeriod] = useState<PeriodKey>("1s");
  const [opsView, setOpsView] = useState<"abiertas" | "recientes">("recientes");
  const gold = useGoldReserve();
  const load = useCallback(async () => {
    try {
      setData(await api<Summary>("summary"));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useTradingRefresh(load);
  useEffect(() => {
    let live = true;
    const fetchMode = async () => {
      if (mode === "virtual") {
        const result = await api<Virtual>("portfolio").catch(() => null);
        if (live) {
          if (result) setVirtual(result);
          setFetched((f) => ({ ...f, virtual: true }));
        }
      } else {
        // El mismo saldo con historial que Mi cartera: la gráfica de Inicio es la de Mi cartera.
        const [m, r, w, p, o] = await Promise.all([
          api<Manual>("manual").catch(() => null),
          api<Mirrors>("mirror").catch(() => null),
          api<Wallets>("wallets?history=1").catch(() => null),
          api<PnlView>("pnl").catch(() => null),
          api<Mine>("mine").catch(() => null),
        ]);
        if (live) {
          // Si una lectura falla, se queda lo último que había (mejor eso que un hueco).
          if (m) setManual(m);
          if (r) setMirrors(r);
          if (w) setWallets(w);
          if (p) setPnl(p);
          if (o) setMine(o);
          setFetched((f) => ({ ...f, real: true }));
        }
      }
    };
    void fetchMode();
    return () => { live = false; };
  }, [mode]);

  const recent: Recent[] = mode === "virtual"
    ? [
        ...(virtual?.main.positions ?? []).map(p => ({ id: `main:${p.id}`, symbol: p.symbol, source: "Manual virtual", at: p.createdAt, status: p.status, result: p.status === "cerrada" ? p.pnl : p.unrealized })),
        ...(virtual?.copies ?? []).flatMap(copy => [...copy.positions, ...copy.closed].map(p => ({ id: `copy:${copy.agent}:${p.id}`, symbol: p.symbol, source: copy.name, at: p.createdAt, status: p.status, result: p.status === "cerrada" ? p.pnl : p.unrealized }))),
      ]
    : [
        ...(manual?.trades ?? []).filter(t => STATUS[t.status]).map(t => ({ id: `manual:${t.id}`, symbol: t.symbol, source: "Manual", at: t.closedAt ?? t.openedAt ?? "", status: t.status, result: t.result })),
        ...(mirrors?.mirrors ?? []).flatMap(m => m.legs.filter(l => l.mode === "real" && STATUS[l.status]).map(l => ({ id: `mirror:${l.id}`, symbol: l.symbol, source: m.name, at: l.closedAt ?? l.openedAt ?? "", status: l.status, result: l.result }))),
      ];
  recent.sort((a, b) => b.at.localeCompare(a.at));

  // Dinero real: las mismas cifras que Mi cartera y la rentabilidad sin ingresos del periodo elegido.
  const fig = realFigures({ wallets, mirrors, manual, pnl });
  const since = pnl?.since ? new Date(pnl.since).getTime() : 0;
  const firstEvent = pnl?.events[0] ? new Date(pnl.events[0].at).getTime() : Date.now() - 86_400_000;
  const per = PERIODS.find((p) => p.key === period)!;
  const from = per.ms ? Math.max(Date.now() - per.ms, since) : since || firstEvent;
  const series = pnlSeries(pnl?.events ?? [], fig.open, from);
  const periodPct = pnl && pnl.base > 0 ? (series.total / pnl.base) * 100 : null;
  // Las mismas operaciones y el mismo detalle que en Mi cartera.
  const realOps = sortOps([
    ...opsFromReserve(gold),
    ...opsFromManual(manual?.trades ?? []),
    ...(mirrors?.mirrors ?? []).filter((m) => m.mode === "real").flatMap((m) => opsFromMirror(m)),
  ]);
  const openOps = realOps.filter(isOpen);
  const closedOps = realOps.filter((o) => !isOpen(o));
  const waiting = (mirrors?.mirrors ?? []).filter(m => m.active && m.mode === "real");
  // Virtual se ve exactamente igual que real: mismo saldo con su %, misma gráfica de rentabilidad y mismas listas.
  const virtualOps = sortOps((virtual?.copies ?? []).flatMap((c) => opsFromPositions([...c.positions, ...c.closed] as PositionView[], c.name, 0, kamikazeByKey(c.agent)?.leverage ?? null)));
  const virtualEvents = (virtual?.copies ?? [])
    .flatMap((c) => c.closed.map((p) => ({ at: new Date(p.exitDay ?? p.createdAt).toISOString(), result: p.pnl ?? 0, kind: "agente" as const, agent: c.agent, symbol: p.symbol })))
    .sort((a, b) => a.at.localeCompare(b.at));
  const view =
    mode === "real"
      ? { ready: !!wallets || fetched.real, total: fig.total, pct: fig.pct, ops: realOps, events: pnl?.events ?? [], open: fig.open, base: pnl?.base ?? 0, since }
      : {
          ready: !!virtual || fetched.virtual,
          total: virtual?.total.equity ?? 0,
          pct: virtual ? virtual.total.returnPct : null,
          ops: virtualOps,
          events: virtualEvents,
          open: (virtual?.copies ?? []).reduce((s, c) => s + c.positions.reduce((a, p) => a + (p.unrealized ?? 0), 0), 0),
          base: virtual?.total.initialCapital ?? 0,
          since: 0,
        };
  const vFirst = view.events[0] ? new Date(view.events[0].at).getTime() : Date.now() - 86_400_000;
  const vFrom = per.ms ? Math.max(Date.now() - per.ms, view.since) : view.since || vFirst;
  const vSeries = pnlSeries(view.events, view.open, vFrom);
  const vPct = view.base > 0 ? (vSeries.total / view.base) * 100 : null;
  const vOpen = view.ops.filter(isOpen);
  const vClosed = view.ops.filter((o) => !isOpen(o));
  const changeSince = async (value: string) => {
    const next = await api<PnlView>("pnl/since", { since: value ? new Date(`${value}T00:00:00`).toISOString() : null }).catch((e) => { setError(errorText(e)); return null; });
    if (next) setPnl(next);
  };

  return (
    <div className="space-y-4 pb-6 lg:h-full lg:overflow-y-auto lg:pr-1">
      <div className="flex flex-wrap items-center justify-between gap-3">{tabs}</div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data ? (
        !error && <HomeSkeleton />
      ) : (
        <>
          {data.health?.problems ? (
            <button type="button" onClick={openNotifications} className="flex w-full items-center gap-3 rounded-2xl bg-red-50 px-4 py-3 text-left text-red-800">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <span className="min-w-0 flex-1">
                <b className="block text-sm font-semibold">{data.health.problems} {data.health.problems === 1 ? "problema" : "problemas"}</b>
                <span className="block truncate text-xs opacity-80">{data.health.latest.join(" · ")}</span>
              </span>
            </button>
          ) : null}

          {/* Sin tarjetas en el móvil (en web, sí): saldo, gráfica y operaciones, iguales en real y en virtual. */}
          <section className={panel}>
            <div className="flex items-end justify-between gap-3">
              {view.ready ? <span className="text-4xl font-bold tracking-tight tabular-nums text-slate-900">{eur(view.total, 2)}</span> : <Bone className="h-10 w-48" />}
              <span className="mb-1">
                <Segmented label="Tipo de cartera" value={mode} onChange={setMode} options={[{ value: "real", label: "Real" }, { value: "virtual", label: "Virtual" }]} />
              </span>
            </div>
            {!view.ready ? (
              // Misma forma que lo que va a llegar: gráfica, periodo y las dos cifras.
              <div aria-busy="true">
                <Bone className="mt-4 h-[170px] w-full !rounded-xl" />
                <Bone className="mt-3 h-8 w-full !rounded-lg" />
                <div className="mt-3 grid grid-cols-2 gap-3 sm:gap-2">
                  <Bone className="h-10" />
                  <Bone className="h-10" />
                </div>
              </div>
            ) : mode === "real" && fig.total <= 0 && !wallets?.items.length ? (
              <p className="mt-2 text-sm text-slate-500">Conecta un exchange en Conexiones para verlo aquí.</p>
            ) : (
              <>
                <div className="mt-4">
                  {/* La misma gráfica y los mismos datos que Mi cartera y Cartera virtual. */}
                  {mode === "real" ? (
                    (() => {
                      const g = realBalancePoints(wallets?.history ?? [], mine?.history ?? [], fig.total, period);
                      return <EquityChart points={g.points} initial={g.points[0]?.equity ?? fig.total} intraday={g.intraday} balanceOnly empty="La gráfica se completará cuando haya dos lecturas del saldo." />;
                    })()
                  ) : (
                    <EquityChart points={virtualBalancePoints(virtual?.equity ?? [], virtual?.total.equity ?? 0, period)} initial={virtual?.total.initialCapital ?? 0} balanceOnly empty="La gráfica se completará cuando haya dos lecturas de patrimonio." />
                  )}
                </div>
                <PeriodPicker value={period} onChange={setPeriod} />
                {/* Lo ganado en el periodo elegido (sin contar ingresos) y su rentabilidad sobre el dinero que ha trabajado. */}
                <div className="mt-3 grid grid-cols-2 gap-3 sm:gap-2">
                  <Stat label="Ganancia" value={signedEur(vSeries.total)} valueClass={tone(vSeries.total)} />
                  <Stat label="Rentabilidad" value={vPct === null ? "—" : `${vPct >= 0 ? "+" : ""}${vPct.toFixed(2).replace(".", ",")} %`} valueClass={vPct === null ? "text-slate-400" : tone(vPct)} />
                </div>
              </>
            )}
          </section>

          {view.ready && (
            <section className={panel}>
              <Segmented
                full
                label="Operaciones"
                value={opsView}
                onChange={setOpsView}
                options={[
                  { value: "recientes", label: "Recientes" },
                  { value: "abiertas", label: `Abiertas · ${vOpen.length}` },
                ]}
              />
              <div className="mt-2">
                {opsView === "abiertas" ? (
                  <OperationList
                    ops={vOpen}
                    empty={
                      <p className="py-6 text-center text-sm text-slate-500">
                        Nada abierto.
                        {mode === "real" && waiting.length ? ` ${waiting.map((m) => m.name).join(", ")} ${waiting.length === 1 ? "espera" : "esperan"} ${waiting.some((m) => m.paused) ? "(alguno en pausa)" : "su próxima señal"}.` : ""}
                      </p>
                    }
                  />
                ) : (
                  <OperationList ops={vClosed} limit={10} empty={<p className="py-6 text-center text-sm text-slate-500">Todavía no hay operaciones cerradas.</p>} />
                )}
              </div>
            </section>
          )}

          {/* Lo que antes era Panorama */}
          <section className={panelFlush}>
            <button type="button" onClick={() => setMore(!more)} aria-expanded={more} className="flex w-full items-center gap-2 px-4 py-3.5 text-left text-sm font-semibold text-slate-700 sm:px-5">
              Más indicadores del mercado
              <ChevronDown className={`ml-auto h-4 w-4 text-slate-400 transition-transform duration-300 ${more ? "rotate-180" : ""}`} />
            </button>
            {more && (
              <div className="border-t border-slate-100 px-2 pt-4 sm:px-4">
                <PulsePanel tabs={null} />
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
