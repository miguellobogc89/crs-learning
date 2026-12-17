"use client";
// Mi cartera: tu dinero real. Arriba: saldo, gráfica y cifras (como Inicio). Debajo: la actividad de tus copias
// y, al lado, tus agentes con la parte de tu saldo que maneja cada uno (solo lectura). Se gestionan en la
// pantalla «Gestionar agentes», que entra desde la derecha.
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronRight, Crosshair, Flame, Link2, Loader2, Minus, Pause, Play, Plus, Trash2, X } from "lucide-react";
import type { getWallets, myAgents } from "@/lib/trading/wallets";
import type { mirrorView } from "@/lib/trading/mirror/service";
import type { manualView } from "@/lib/trading/manual/service";
import { api, errorText, eur, field, primary, tone } from "./format";
import { AssetIcon } from "./asset-icon";
import { refreshTrading, useTradingRefresh, useWarmStart } from "./navigation";
import { CarteraSkeleton } from "./skeletons";
import { AgentAvatar, ErrorNote, Modal, ReturnPill, Segmented, StopTargetBar } from "./ui";
import { PortfolioAgents, PortfolioBalance, PortfolioColumns, PortfolioOpportunities } from "./portfolio-layout";
import type { Agent, Data as AgentsData } from "./agents-panel";
import { realFigures, type PnlView } from "./real-figures";
import { OperationList, isOpen, opsFromManual, opsFromMirror, opsFromReserve, sortOps, useGoldReserve } from "./operation";
import { realBalancePoints, type PeriodKey } from "./equity-chart";

type Wallets = Awaited<ReturnType<typeof getWallets>>;
type Mine = Awaited<ReturnType<typeof myAgents>>;
type Mirrors = Awaited<ReturnType<typeof mirrorView>> & { canManage: boolean };
type Mirror = Mirrors["mirrors"][number];
type Manual = Awaited<ReturnType<typeof manualView>>;
type Row = { key: string; agent: Agent | null; mirror: Mirror | null; mine: boolean };

const HOLDING = ["abriendo", "abierta", "vendiendo"];
const signed = (v: number) => `${v >= 0 ? "+" : ""}${eur(v, 2)}`;
const pctText = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1).replace(".", ",")} %`;
const dateTime = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("es-ES", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" }).format(new Date(iso)) : "—";

/** Lo tuyo con un agente: le diste, resultado (cerrado + abierto) y lo que tiene ahora. */
function money(m: Mirror | null) {
  if (!m) return null;
  const result = m.result + (m.unrealized ?? 0);
  return { given: m.budget, result, now: m.budget + result, pct: m.budget > 0 ? (result / m.budget) * 100 : 0, test: m.mode !== "real" };
}

/** Qué está haciendo: operando (verde), en pausa (ámbar: con capital pero sin posiciones, o pausado a mano) o sin
 * capital (gris). */
function statusOf(r: Row) {
  const open = r.mirror?.legs.filter((l) => HOLDING.includes(l.status) && l.mode === r.mirror?.mode) ?? [];
  if (!r.mirror || capitalOf(r) <= 0) return { dot: "bg-slate-300", text: "Sin capital" };
  if (r.mirror.paused) return { dot: "bg-amber-400", text: "En pausa" };
  if (open.length) return { dot: "bg-emerald-500", text: "Operando" };
  return { dot: "bg-amber-400", text: "En pausa" };
}

export function CarteraPanel() {
  const [wallets, setWallets] = useState<Wallets | null>(null);
  useWarmStart<Wallets>("wallets?history=1", setWallets);
  const [mirrors, setMirrors] = useState<Mirrors | null>(null);
  useWarmStart<Mirrors>("mirror", setMirrors);
  const [agents, setAgents] = useState<AgentsData | null>(null);
  useWarmStart<AgentsData>("agents", setAgents);
  const [mine, setMine] = useState<Mine | null>(null);
  useWarmStart<Mine>("mine", setMine);
  const [manual, setManual] = useState<Manual | null>(null);
  useWarmStart<Manual>("manual", setManual);
  const [pnl, setPnl] = useState<PnlView | null>(null);
  useWarmStart<PnlView>("pnl", setPnl);
  const [error, setError] = useState<string | null>(null);
  const [managing, setManaging] = useState<Row | null>(null);
  const [adding, setAdding] = useState(false);
  // Pantalla de gestión de agentes (entra desde la derecha).
  const [manager, setManager] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [chartPeriod, setChartPeriod] = useState<PeriodKey>("1d");

  const load = useCallback(async () => {
    try {
      const [w, m, a, o] = await Promise.all([api<Wallets>("wallets?history=1"), api<Mirrors>("mirror"), api<AgentsData>("agents"), api<Mine>("mine")]);
      setWallets(w);
      setMirrors(m);
      setAgents(a);
      setMine(o);
      setError(null);
      // Mis oportunidades: si falta la tabla (migración sin pasar), la pantalla sigue funcionando.
      await api<Manual>("manual").then(setManual, () => setManual(null));
      await api<PnlView>("pnl").then(setPnl, () => setPnl(null));
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useTradingRefresh(load);
  // Mientras esta página esté abierta, refrescar el saldo y registrar una muestra cada ~5 minutos.
  useEffect(() => {
    const interval = window.setInterval(() => { void load(); }, 5 * 60_000);
    return () => window.clearInterval(interval);
  }, [load]);

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const removeAgent = async (key: string, name: string) => {
    if (!window.confirm(`¿Quitar a ${name} de tus agentes? Seguirá en la plataforma y podrás volver a añadirlo.`)) return;
    setRemoving(key);
    try {
      await api("mine/remove", { agent: key });
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setRemoving(null);
    }
  };

  const rows: Row[] = useMemo(() => {
    if (!agents || !mirrors || !mine) return [];
    const mirrorOf = (k: string) => mirrors.mirrors.find((m) => m.agent === k && m.active) ?? null;
    const own = mine.owned.map((k) => ({ key: k, agent: agents.agents.find((a) => a.key === k) ?? null, mirror: mirrorOf(k), mine: true }));
    const others = mirrors.mirrors
      .filter((m) => m.active && !mine.owned.includes(m.agent))
      .map((m) => ({ key: m.agent, agent: agents.agents.find((a) => a.key === m.agent) ?? null, mirror: m, mine: false }));
    return [...own, ...others];
  }, [agents, mirrors, mine]);

  if (!wallets || !mirrors || !agents || !mine) return error ? <ErrorNote>{error}</ErrorNote> : <CarteraSkeleton />;

  // Las mismas cifras que Inicio (components/trading/real-figures.ts).
  const fig = realFigures({ wallets, mirrors, manual, pnl });
  const total = fig.total;
  const { points: graphPoints, intraday: hasIntraday } = realBalancePoints(wallets.history, mine.history, total, chartPeriod);

  // Solo se avisa de la conexión que de verdad usa alguna copia en real: los agentes de cortos van por Kraken y el
  // resto por el exchange de la cartera. Si no copias a ninguno de esos, el aviso no aplica.
  const realCopies = mirrors.mirrors.filter((m) => m.active && m.mode === "real");
  const usesKraken = realCopies.some((m) => mirrors.shortKeys.includes(m.agent));
  const usesSpot = realCopies.some((m) => !mirrors.shortKeys.includes(m.agent));
  const copyProblem = (usesKraken && mirrors.kraken.problem) || (usesSpot && mirrors.real.problem) || null;

  return (
    <div className="space-y-5">
      {error && <ErrorNote>{error}</ErrorNote>}
      {copyProblem && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {copyProblem}.{" "}
          <Link href="/trading/integraciones" className="font-semibold underline">
            Revisar
          </Link>
        </p>
      )}

      <PortfolioBalance
        title={fig.exchanges > 1 ? `Saldo total · ${fig.exchanges} exchanges` : "Saldo total"}
        total={total}
        available={fig.available}
        working={fig.invested}
        opportunities={fig.own}
        earned={fig.earned}
        earnedParts={{ agents: fig.earnedAgents, own: fig.earnedOwn }}
        earnedSince={fig.since}
        returnPct={fig.pct}
        points={graphPoints}
        initial={graphPoints[0]?.equity ?? total}
        intraday={hasIntraday}
        period={chartPeriod}
        onPeriodChange={setChartPeriod}
        refreshing={refreshing}
        onRefresh={() => void refresh()}
        note={hasIntraday
          ? "Saldo valorado en EUR cada 5 min; las aportaciones y retiradas también cambian la curva."
          : "De momento se muestra el histórico diario. Las lecturas de cinco minutos se irán añadiendo mientras Trading esté abierto."}
        empty="La gráfica se completará tras la segunda lectura de saldo (aprox. 5 minutos)."
        venues={wallets.items.length ? <VenuesBreakdown items={wallets.items} total={total} /> : undefined}
        setup={wallets.items.length === 0 ? (
          <div className="py-6">
            <p className="text-sm text-slate-600">Conecta tu exchange para ejecutar oportunidades y copiar agentes con tu dinero.</p>
            <Link href="/trading/integraciones" className={`${primary} mt-3`}>
              <Link2 className="h-4 w-4" /> Conectar exchange
            </Link>
          </div>
        ) : undefined}
      />

      <PortfolioColumns
        opportunities={<MyOpportunities data={manual} mirrors={mirrors.mirrors} />}
        agents={(
          <PortfolioAgents
            count={`${mine.owned.length} de ${mine.max}`}
            action={mirrors.canManage ? (
              <button type="button" onClick={() => setManager(true)} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-50">
                Gestionar
              </button>
            ) : undefined}
          >
            {/* Solo lectura: qué agentes trabajan y qué parte de tu saldo maneja cada uno. Se gestionan en su pantalla. */}
            <ul className="space-y-0.5">
              {rows.map((r) => (
                <CapitalRow key={r.key} r={r} total={total} />
              ))}
            </ul>
            {rows.length > 0 && total > 0 && fig.available >= 0.01 && (
              <p className="flex items-center justify-between px-2 pt-2 text-xs text-slate-500">
                <span>Sin asignar</span>
                <span className="tabular-nums">{shareText(fig.available, total)} · {eur(fig.available, 2)}</span>
              </p>
            )}
            {!rows.length && <p className="px-1 pt-1 text-xs text-slate-500">Aún no tienes agentes. Añádelos desde «Gestionar».</p>}
            <GoldReserve />
          </PortfolioAgents>
        )}
      />

      <AgentsManager
        open={manager}
        onClose={() => setManager(false)}
        rows={rows}
        total={total}
        available={fig.available}
        slots={{ used: mine.owned.length, max: mine.max }}
        canManage={mirrors.canManage}
        onManage={(r) => setManaging(r)}
        onAdd={() => setAdding(true)}
        onRemove={(r) => removeAgent(r.key, r.agent?.name ?? r.key)}
        removing={removing}
      />

      {adding && (
        <AddAgentModal
          agents={agents.agents.filter((a) => !mine.owned.includes(a.key))}
          onClose={() => setAdding(false)}
          onAdded={async () => {
            setAdding(false);
            await load();
          }}
        />
      )}

      {managing && (
        <ManageModal
          r={managing}
          funds={mirrors.funds[mirrors.shortKeys.includes(managing.key) ? "kraken" : "spot"]}
          onClose={() => setManaging(null)}
        />
      )}
    </div>
  );
}

/**
 * Dónde está tu dinero: un renglón por exchange conectado con su saldo, cuánto tiene libre y qué parte
 * del total es. El que ejecuta las copias y oportunidades lleva «Opera». Clic → Conexiones.
 */
function VenuesBreakdown({ items: all, total }: { items: Wallets["items"]; total: number }) {
  // Solo los que aportan a la cartera; los que no se pueden leer, en un aviso (pueden tener dinero).
  const items = all.filter((w) => !w.error && (w.total ?? 0) >= 0.01);
  const failing = all.filter((w) => w.error);
  if (!items.length && !failing.length) return null;
  return (
    <div>
      <div className="flex items-center justify-between px-1 pb-1.5">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Por exchange</span>
        <Link href="/trading/integraciones" className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-800">
          <Plus className="h-3.5 w-3.5" /> Conectar
        </Link>
      </div>
      <ul className="divide-y divide-slate-100">
        {items.map((w) => {
          const share = w.environment === "real" && w.currency === "EUR" && total > 0 && w.total !== null ? (w.total / total) * 100 : null;
          return (
            <li key={w.id}>
              <Link href="/trading/integraciones" className="flex items-center gap-3 rounded-lg px-1 py-2.5 hover:bg-slate-50">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-50">
                  {w.logo ? (
                    // eslint-disable-next-line @next/next/no-img-element -- logotipos externos pequeños
                    <img src={w.logo} alt="" className="h-5 w-5 object-contain" />
                  ) : (
                    <Link2 className="h-4 w-4 text-slate-400" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <b className="truncate text-sm font-semibold text-slate-900">{w.name}</b>
                    {w.operating && <span className="rounded-full bg-blue-50 px-1.5 py-px text-[10px] font-semibold text-blue-700">Opera</span>}
                    {w.environment !== "real" && <span className="rounded-full bg-slate-100 px-1.5 py-px text-[10px] font-semibold text-slate-500">Demo</span>}
                  </span>
                  <span className="block truncate text-xs text-slate-400">
                    {w.error ? <span className="text-orange-600">No se pudo leer el saldo</span> : w.cash !== null ? `${eur(w.cash, 2)} libres` : ""}
                  </span>
                  {share !== null && items.length > 1 && (
                    <span className="mt-1 block h-1 w-full overflow-hidden rounded-full bg-slate-100">
                      <span className="block h-full rounded-full bg-blue-500" style={{ width: `${Math.max(2, share)}%` }} />
                    </span>
                  )}
                </span>
                <span className="text-right">
                  <b className="block text-sm font-semibold tabular-nums text-slate-900">{w.total !== null ? eur(w.total, 2) : "—"}</b>
                  {share !== null && items.length > 1 && <span className="text-xs tabular-nums text-slate-400">{share.toFixed(0)} %</span>}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
              </Link>
            </li>
          );
        })}
      </ul>
      {failing.length > 0 && (
        <Link href="/trading/integraciones" className="mt-1 flex items-center gap-2 rounded-lg bg-orange-50 px-3 py-2 text-xs text-orange-800 hover:bg-orange-100">
          <span className="min-w-0 flex-1">
            No se pudo leer el saldo de <b className="font-semibold">{failing.map((w) => w.name).join(" y ")}</b>: puede que tengan dinero que no se cuenta.
          </span>
          <span className="shrink-0 font-semibold">Revisar</span>
        </Link>
      )}
    </div>
  );
}

/** Un agente en pequeño: nombre, qué hace y su resultado con tu dinero. Clic → Gestionar. */
const shareText = (v: number, total: number) => `${Math.round((v / total) * 100)} %`;

/** Lo que maneja de tu saldo: lo que le diste más lo que lleva ganado o perdido (solo copias con dinero real). */
function capitalOf(r: Row) {
  const m = money(r.mirror);
  return m && !m.test ? Math.max(0, m.now) : 0;
}

/** Fila de Mi cartera (solo lectura): el agente, qué hace y qué parte de tu saldo maneja. Clic → su ficha. */
function CapitalRow({ r, total }: { r: Row; total: number }) {
  const st = statusOf(r);
  const m = money(r.mirror);
  const capital = capitalOf(r);
  return (
    <li>
      <Link href={`/trading/agentes/${r.key}?from=cartera`} className="flex items-center gap-2.5 rounded-xl px-2 py-2 hover:bg-slate-50">
        <AgentAvatar color={r.agent?.color ?? "slate"} size="sm" />
        <span className="min-w-0 flex-1">
          <b className="block truncate text-sm font-semibold text-slate-900">{r.agent?.name ?? r.mirror?.name ?? r.key}</b>
          <span className="flex items-center gap-1 truncate text-xs text-slate-500">
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${st.dot}`} /> {st.text}
          </span>
        </span>
        <span className="shrink-0 text-right">
          {m?.test ? (
            <span className="text-xs font-medium text-amber-700">prueba</span>
          ) : (
            <>
              <b className="block text-sm font-semibold tabular-nums text-slate-900">{total > 0 ? shareText(capital, total) : "—"}</b>
              <span className="block text-[11px] tabular-nums text-slate-500">{capital > 0 ? eur(capital, 2) : "sin dinero"}</span>
            </>
          )}
        </span>
      </Link>
    </li>
  );
}

/**
 * Gestión de agentes: pantalla que entra desde la derecha (a pantalla completa en el móvil). Tus agentes con lo
 * que maneja cada uno, para darles o quitarles dinero, añadir hasta el máximo o quitar los que no tienen dinero.
 */
function AgentsManager({
  open, onClose, rows, total, available, slots, canManage, onManage, onAdd, onRemove, removing,
}: {
  open: boolean;
  onClose: () => void;
  rows: Row[];
  total: number;
  available: number;
  slots: { used: number; max: number };
  canManage: boolean;
  onManage: (r: Row) => void;
  onAdd: () => void;
  onRemove: (r: Row) => void;
  removing: string | null;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  return (
    <>
      <div
        aria-hidden="true"
        onClick={onClose}
        className={`fixed inset-0 z-50 hidden bg-slate-900/20 transition-opacity duration-300 md:block ${open ? "opacity-100" : "pointer-events-none opacity-0"}`}
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Gestionar agentes"
        aria-hidden={!open}
        className={`fixed inset-y-0 right-0 z-50 flex w-full flex-col bg-white pt-[env(safe-area-inset-top)] transition-[transform,box-shadow] duration-300 ease-out md:max-w-md ${
          open ? "translate-x-0 shadow-2xl" : "pointer-events-none translate-x-full shadow-none"
        }`}
      >
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-slate-200/70 px-2">
          <button type="button" onClick={onClose} aria-label="Volver" className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-700 active:bg-slate-100 md:hidden">
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h2 className="flex-1 pl-1 text-[17px] font-semibold text-slate-900 md:pl-3">Gestionar agentes</h2>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="hidden h-11 w-11 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 md:flex">
            <X className="h-5 w-5" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-4">
          <p className="px-1 text-sm text-slate-600">
            Puedes tener hasta {slots.max} agentes y repartir tu saldo entre ellos. El % es la parte de tu saldo que maneja cada uno.
          </p>
          <ul className="mt-4 divide-y divide-slate-100">
            {rows.map((r) => {
              const m = money(r.mirror);
              const capital = capitalOf(r);
              const canRemove = r.mine && !r.mirror;
              return (
                <li key={r.key} className="flex items-center gap-3 py-3">
                  <AgentAvatar color={r.agent?.color ?? "slate"} size="md" />
                  <span className="min-w-0 flex-1">
                    <b className="block truncate text-[15px] font-semibold text-slate-900">{r.agent?.name ?? r.mirror?.name ?? r.key}</b>
                    <span className="block truncate text-xs tabular-nums text-slate-500">
                      {m?.test ? "En prueba, sin dinero real" : capital > 0 ? `${total > 0 ? shareText(capital, total) : "—"} · ${eur(capital, 2)}` : "Sin dinero"}
                      {m && !m.test && Math.abs(m.result) >= 0.005 && <span className={tone(m.result)}> · {signed(m.result)}</span>}
                    </span>
                  </span>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => onManage(r)}
                      className="shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                    >
                      {r.mirror ? "Ajustar" : "Dar dinero"}
                    </button>
                  )}
                  {canManage && canRemove && (
                    <button
                      type="button"
                      onClick={() => onRemove(r)}
                      disabled={removing === r.key}
                      aria-label={`Quitar ${r.agent?.name ?? r.key}`}
                      title="Quitar agente (deja el hueco libre)"
                      className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      {removing === r.key ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          {canManage && slots.used < slots.max && (
            <button
              type="button"
              onClick={onAdd}
              className="mt-3 flex w-full items-center gap-3 rounded-xl border border-dashed border-slate-200 px-3 py-3 text-left text-sm text-slate-500 transition-colors hover:border-blue-300 hover:bg-blue-50/40 hover:text-blue-700"
            >
              <Plus className="h-4 w-4" /> Añadir agente
              <span className="ml-auto text-xs">{slots.max - slots.used} {slots.max - slots.used === 1 ? "hueco libre" : "huecos libres"}</span>
            </button>
          )}
          {total > 0 && (
            <p className="mt-5 flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-600">
              <span>Sin asignar</span>
              <span className="tabular-nums">{shareText(Math.max(0, available), total)} · {eur(Math.max(0, available), 2)}</span>
            </p>
          )}
        </div>
      </aside>
    </>
  );
}

function ManageModal({ r, funds, onClose }: { r: Row; funds: Mirrors["funds"]["kraken"]; onClose: () => void }) {
  const m = money(r.mirror);
  const name = r.agent?.name ?? r.key;
  const [mode, setMode] = useState<"add" | "remove">("add");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const budget = r.mirror?.budget ?? 0;
  const value = Number(amount.replace(",", ".")) || 0;
  const target = Math.round((mode === "add" ? budget + value : budget - value) * 100) / 100;
  // Libre en el exchange de este agente: su total menos lo que ya das a agentes (este incluido) y a compras
  // abiertas. Lo que ya tiene el agente no se cuenta otra vez. Si no se puede leer el saldo, no se añade nada.
  const realBudget = r.mirror?.active && r.mirror.mode === "real" ? budget : 0;
  const free = funds.total === null ? 0 : Math.max(0, Math.floor((funds.total - funds.assigned) * 100) / 100);
  const maxAdd = r.mirror?.mode === "real" ? free : Math.max(0, free - budget + realBudget);
  const valid = value > 0 && (mode === "add" ? value <= maxAdd + 1e-9 && target >= 5 : target >= 5 || target <= 0);

  const call = async (what: string, path: string, body: unknown, ok: string, confirm?: string) => {
    if (confirm && !window.confirm(confirm)) return;
    setBusy(what);
    setError(null);
    try {
      await api(path, body);
      setDone(ok);
      refreshTrading();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  // Lo que tiene abierto con tu dinero: retirarlo todo lo cierra ya (11/12/2026: antes se cerraba sin avisar).
  const openNow = r.mirror?.legs.filter((l) => HOLDING.includes(l.status) && l.mode === r.mirror?.mode) ?? [];
  const openNames = [...new Set(openNow.map((l) => l.symbol.replace(/-EUR$/, "")))].join(", ");
  const save = () =>
    target <= 0
      ? call(
          "guardar",
          "mirror/stop",
          { agent: r.key },
          `${name} ya no trabaja con tu dinero.`,
          openNow.length
            ? `Retirarlo todo cierra ahora a mercado sus ${openNow.length} posiciones abiertas (${openNames}). ¿Seguro?\n\nSi prefieres que terminen solas con su stop, cancela, pausa la copia y déjale 5 €.`
            : undefined,
        )
      : call("guardar", "mirror/set", { agent: r.key, budget: target, mode: "real" }, mode === "add" ? `Ahora le das ${eur(target, 2)}.` : `Ahora le das ${eur(target, 2)}.`);

  return (
    <Modal
      open
      onClose={onClose}
      title={
        <span className="flex items-center gap-3">
          <AgentAvatar color={r.agent?.color ?? "slate"} /> {r.mirror ? `Gestionar ${name}` : `Darle dinero a ${name}`}
        </span>
      }
      subtitle={
        funds.total === null
          ? (funds.error ?? `No se pudo leer tu saldo en ${funds.name}`)
          : m
            ? `Tiene ${eur(m.now, 2)} (le diste ${eur(m.given, 2)} · ${m.result >= 0 ? "lleva +" : "lleva "}${eur(m.result, 2)}) · sin repartir en ${funds.name}: ${eur(free, 2)}`
            : `Sin repartir en ${funds.name}: ${eur(free, 2)}`
      }
    >
      {done ? (
        <div className="space-y-3">
          <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{done}</p>
          <button type="button" className={`${primary} w-full justify-center`} onClick={onClose}>
            Hecho
          </button>
        </div>
      ) : (
        <div className="space-y-4 text-sm">
          {r.mirror && (
            <div className="grid grid-cols-2 gap-3">
              {(
                [
                  ["add", "Añadir", Plus],
                  ["remove", "Retirar", Minus],
                ] as const
              ).map(([k, label, Icon]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setMode(k)}
                  className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-[15px] font-semibold ${mode === k ? "border-blue-300 bg-blue-50 text-blue-700" : "border-slate-200 text-slate-700 hover:bg-slate-50"}`}
                >
                  <Icon className="h-4 w-4" /> {label}
                </button>
              ))}
            </div>
          )}
          <div className="grid grid-cols-3 gap-3">
            {[10, 50].map((v) => (
              <button key={v} type="button" onClick={() => setAmount(String(v))} className="rounded-xl border border-slate-200 py-2 font-medium text-slate-700 hover:bg-slate-50">
                {v} €
              </button>
            ))}
            <button
              type="button"
              onClick={() => setAmount(String(mode === "add" ? Math.floor(maxAdd * 100) / 100 : budget))}
              className="rounded-xl border border-slate-200 py-2 font-medium text-slate-700 hover:bg-slate-50"
            >
              Todo
            </button>
          </div>
          <div className="flex items-center gap-2">
            <input className={`${field} flex-1 text-right text-base tabular-nums`} inputMode="decimal" placeholder="Importe" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <span className="text-slate-500">€</span>
            <button type="button" className={primary} disabled={!valid || !!busy} onClick={() => void save()}>
              {busy === "guardar" && <Loader2 className="h-4 w-4 animate-spin" />} {mode === "add" ? "Añadir" : "Retirar"}
            </button>
          </div>
          <p className="text-xs text-slate-500">
            {value > 0
              ? target <= 0
                ? openNow.length
                  ? `Retiras todo: deja de trabajar con tu dinero y se cierran ya sus posiciones abiertas (${openNames}). Para que terminen solas, déjale 5 €.`
                  : "Retiras todo: deja de trabajar con tu dinero."
                : `Le quedarán ${eur(target, 2)} para sus próximas compras. Lo que tiene abierto sigue igual.`
              : "Mínimo 5 €. Se aplica a sus próximas compras; lo que tiene abierto sigue igual."}
            {r.mirror?.mode !== "real" && r.mirror && " Al guardar, pasa a dinero real."}
          </p>

          {r.mirror && r.mirror.leverage !== null && (
            <div className="space-y-2 border-t border-slate-100 pt-3">
              <div className="flex items-baseline justify-between">
                <span className="font-semibold text-slate-800">Apalancamiento de tu copia</span>
                <span className="text-xs text-slate-400">el agente usa x{r.mirror.agentLeverage}</span>
              </div>
              <div className="grid grid-cols-5 gap-2">
                {[1, 2, 3, 4, 5].map((x) => (
                  <button
                    key={x}
                    type="button"
                    disabled={!!busy}
                    onClick={() =>
                      x !== r.mirror?.leverage &&
                      void call("apalancamiento", "mirror/leverage", { agent: r.key, leverage: x }, `Tus próximos cortos de ${name} irán a x${x}. Lo que ya está abierto no cambia.`)
                    }
                    className={`rounded-xl border py-2 font-semibold tabular-nums ${r.mirror?.leverage === x ? "border-blue-300 bg-blue-50 text-blue-700" : "border-slate-200 text-slate-700 hover:bg-slate-50"}`}
                  >
                    x{x}
                  </button>
                ))}
              </div>
              <p className="text-xs text-slate-500">
                Cada corto usa la misma garantía; el apalancamiento multiplica su tamaño, y con él lo que ganas y lo que pierdes. Se aplica a los próximos cortos.
              </p>
            </div>
          )}

          {r.mirror && (
            <div className="space-y-1 border-t border-slate-100 pt-3 text-[15px]">
              <button
                type="button"
                disabled={!!busy}
                onClick={() =>
                  void call("cerrar", "mirror/close", { agent: r.key }, "Posiciones cerradas. Seguirá trabajando con sus próximas compras.", `¿Vender ahora lo que tiene ${name} con tu dinero?`)
                }
                className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-slate-800 hover:bg-slate-50"
              >
                {busy === "cerrar" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Crosshair className="h-4 w-4" />} Cerrar sus posiciones
              </button>
              <button
                type="button"
                disabled={!!busy}
                onClick={() =>
                  void call(
                    "pausa",
                    "mirror/pause",
                    { agent: r.key, paused: !r.mirror?.paused },
                    r.mirror?.paused ? `${name} vuelve a trabajar: copiará sus próximas compras.` : `${name} en pausa: no comprará nada nuevo con tu dinero. Lo que tiene lo venderá cuando él salga.`,
                  )
                }
                className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-slate-800 hover:bg-slate-50"
              >
                {busy === "pausa" ? <Loader2 className="h-4 w-4 animate-spin" /> : r.mirror?.paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                {r.mirror?.paused ? "Reanudar" : "Pausar"}
                <span className="ml-auto text-xs text-slate-400">{r.mirror?.paused ? "volverá a comprar" : "no compra, conserva lo que tiene"}</span>
              </button>
              <button
                type="button"
                disabled={!!busy}
                onClick={() => void call("despedir", "mirror/stop", { agent: r.key }, `${name} ya no trabaja con tu dinero.`, `¿Despedir a ${name}? Se vende todo lo que tenga tuyo.`)}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-red-700 hover:bg-red-50"
              >
                {busy === "despedir" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Despedirlo (vende todo)
              </button>
            </div>
          )}
          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-red-700">{error}</p>}
        </div>
      )}
    </Modal>
  );
}

const KIND_TEXT: Record<string, string> = { agente: "Con IA", kamikaze: "Rápidos", chip: "Reglas fijas" };

/** Catálogo de la plataforma: eliges uno y pasa a «Tus agentes» (luego le das dinero desde «Gestionar»). */
function AddAgentModal({ agents, onClose, onAdded }: { agents: Agent[]; onClose: () => void; onAdded: (key: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = [...agents].sort((a, b) => b.summary.returnPct - a.summary.returnPct);
  const add = async (key: string) => {
    setBusy(key);
    setError(null);
    try {
      await api("mine/add", { agent: key });
      onAdded(key);
    } catch (e) {
      setError(errorText(e));
      setBusy(null);
    }
  };
  return (
    <Modal open onClose={onClose} title="Añadir agente" subtitle="Agentes de la plataforma. Añádelo y luego dale dinero desde «Gestionar»." width="max-w-2xl">
      {error && <ErrorNote>{error}</ErrorNote>}
      <ul className="max-h-[60vh] space-y-1.5 overflow-y-auto pr-1">
        {list.map((a) => (
          <li key={a.key} className="flex items-center gap-3 rounded-xl border border-slate-100 px-3 py-2.5 hover:bg-slate-50">
            <AgentAvatar color={a.color} size="lg" />
            <Link href={`/trading/agentes/${a.key}?from=cartera`} className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <b className="truncate text-sm font-semibold text-slate-900">{a.name}</b>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500">{KIND_TEXT[a.kind] ?? a.kind}</span>
              </span>
              <span className="mt-0.5 block truncate text-xs text-slate-500">{a.tagline}</span>
            </Link>
            <ReturnPill value={a.summary.returnPct} />
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => add(a.key)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {busy === a.key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />} Añadir
            </button>
          </li>
        ))}
        {!list.length && <li className="py-8 text-center text-sm text-slate-500">Ya tienes todos los agentes de la plataforma.</li>}
      </ul>
    </Modal>
  );
}

type Filter = "todas" | "activas" | "historial";

/**
 * Actividad de tu dinero real: las copias de tus agentes en tu exchange (y tus operaciones manuales antiguas),
 * abiertas e historial en una sola lista. Cada fila abre el mismo detalle que en el resto de la app.
 */
function MyOpportunities({ data, mirrors }: { data: Manual | null; mirrors: Mirror[] }) {
  const [filter, setFilter] = useState<Filter>("todas");
  const gold = useGoldReserve();
  const ops = sortOps([...opsFromReserve(gold), ...opsFromManual(data?.trades ?? []), ...mirrors.flatMap((m) => opsFromMirror(m))]);
  const active = ops.filter(isOpen);
  const history = ops.filter((o) => !isOpen(o));
  const list = filter === "activas" ? active : filter === "historial" ? history : ops;
  const wins = history.filter((o) => (o.result ?? 0) > 0).length;

  return (
    <PortfolioOpportunities>
      <div className="flex flex-wrap items-center justify-between gap-3 px-1 pb-3">
        <h2 className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-lg font-semibold text-slate-900">
          <Flame className="h-5 w-5 text-orange-500" /> Actividad de mi cartera
          {history.length > 0 && <span className="text-xs font-normal text-slate-400">· acierto {Math.round((wins / history.length) * 100)} % ({wins}/{history.length})</span>}
        </h2>
        <Segmented
          full
          label="Filtrar operaciones"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "todas", label: `Todas · ${ops.length}` },
            { value: "activas", label: `Abiertas · ${active.length}` },
            { value: "historial", label: `Historial · ${history.length}` },
          ]}
        />
      </div>
      <OperationList
        ops={list}
        className="-mx-1 max-h-[32rem] overflow-auto"
        empty={<p className="px-1 py-8 text-center text-sm text-slate-500">{filter === "historial" ? "Todavía no hay operaciones cerradas." : "No hay operaciones abiertas ahora."}</p>}
      />
      <p className="mt-2 px-1 text-[11px] text-slate-400">Operaciones de tus agentes y del gestor ejecutadas con tu dinero. Las que el agente hizo y no llegaron a tu exchange no aparecen.</p>
    </PortfolioOpportunities>
  );
}

type Reserve = {
  rule: string;
  mode: string;
  startedAt: string;
  units: number;
  price: number | null;
  value: number | null;
  result: number | null;
  capital: number;
  committed: number;
  moves: { at: string; note: string | null; value: number }[];
};

/**
 * GESTOR de cartera «O v2» (16/12/2026): 70 % de tus copias de cortos en oro al contado y 30 % en euros como garantía. Por ahora simulado (no envía
 * órdenes): muestra cuánto habría en oro y cuánto habría ganado o perdido.
 */
function GoldReserve() {
  const [r, setR] = useState<Reserve | null>(null);
  useEffect(() => {
    api<Reserve | null>("reserva").then(setR, () => setR(null));
  }, []);
  if (!r) return null;
  const since = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short" }).format(new Date(r.startedAt));
  const last = r.moves[0];
  return (
    <div className="mt-3 rounded-xl bg-amber-50/60 px-3 py-2.5 text-xs text-slate-700">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-slate-900">Gestor · 70 % en oro</span>
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-800">{r.mode === "real" ? "real" : "simulado"}</span>
      </div>
      <p className="mt-1 tabular-nums">
        En oro: <b>{r.value === null ? "—" : eur(r.value, 2)}</b> de {eur(r.capital, 2)} de tus copias de cortos (el 70 %; el resto, en euros como garantía; ahora comprometido {eur(r.committed, 2)})
        {r.result !== null && (
          <>
            {" "}· resultado <b className={r.result >= 0 ? "text-emerald-700" : "text-red-700"}>{r.result >= 0 ? "+" : ""}{eur(r.result, 2)}</b> desde el {since}
          </>
        )}
      </p>
      {last && (
        <p className="mt-0.5 text-[11px] text-slate-500">
          Último ajuste: {last.note} ({new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(last.at))}). Se reajusta cuando el desfase pasa del 10 %.
        </p>
      )}
    </div>
  );
}
