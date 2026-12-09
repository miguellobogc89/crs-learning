"use client";
// Mi cartera: tu dinero real. Arriba: saldo, en qué está (disponible, trabajando, en oportunidades, ganado)
// y su evolución, con «Actualizar». Debajo: tus oportunidades ejecutadas (abiertas e historial juntas, para
// gestionarlas: seguir si sube, cerrar) y, al lado, tus agentes en pequeño (clic → Gestionar).
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, ChevronRight, Clock, Crosshair, Flame, Link2, Loader2, Minus, Pause, Play, Plus, Shield, Trash2 } from "lucide-react";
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
import { OperationList, isOpen, opsFromManual, opsFromMirror, sortOps } from "./operation";

type Wallets = Awaited<ReturnType<typeof getWallets>>;
type Mine = Awaited<ReturnType<typeof myAgents>>;
type Mirrors = Awaited<ReturnType<typeof mirrorView>> & { canManage: boolean };
type Mirror = Mirrors["mirrors"][number];
type Manual = Awaited<ReturnType<typeof manualView>>;
type Row = { key: string; agent: Agent | null; mirror: Mirror | null; mine: boolean };

const HOLDING = ["abriendo", "abierta", "vendiendo"];
const coin = (s: string) => s.replace(/-EUR$/, "");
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

/** Qué está haciendo, en pocas palabras y con su icono. */
function statusOf(r: Row) {
  const open = r.mirror?.legs.filter((l) => HOLDING.includes(l.status) && l.mode === r.mirror?.mode) ?? [];
  if (r.mirror?.paused) return { icon: Pause, text: open.length ? `En pausa · aún tiene ${open.map((l) => coin(l.symbol)).join(", ")}` : "En pausa · no compra nada nuevo" };
  if (open.length) return { icon: Play, text: `Trabajando · tiene ${open.map((l) => coin(l.symbol)).join(", ")}` };
  if (r.agent?.chip?.mode === "defensa") return { icon: Shield, text: "En defensa · efectivo" };
  if (!r.mirror) return { icon: Pause, text: "Sin dinero tuyo" };
  return { icon: Clock, text: "Esperando · efectivo" };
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
  const [removing, setRemoving] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [chartPeriod, setChartPeriod] = useState<"24h" | "7d">("24h");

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
  const cutoff = Date.now() - (chartPeriod === "24h" ? 1 : 7) * 86_400_000;
  const recent = wallets.history.filter((p) => new Date(p.day).getTime() >= cutoff && p.equity > 0);
  const hasIntraday = recent.length >= 2;
  const graphPoints = hasIntraday ? recent : mine.history;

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
        periods={[{ key: "24h", label: "24 h" }, { key: "7d", label: "7 días" }]}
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
          <PortfolioAgents count={`${mine.owned.length} de ${mine.max}`}>
            <ul className="space-y-1">
              {rows.map((r) => (
                <AgentRow
                  key={r.key}
                  r={r}
                  onClick={mirrors.canManage ? () => setManaging(r) : undefined}
                  onRemove={r.mine && !r.mirror && mirrors.canManage ? () => removeAgent(r.key, r.agent?.name ?? r.key) : undefined}
                  removing={removing === r.key}
                />
              ))}
              {mine.owned.length < mine.max && (
                <li>
                  <button
                    type="button"
                    disabled={!mirrors.canManage}
                    onClick={() => setAdding(true)}
                    className="flex w-full items-center gap-3 rounded-xl border border-dashed border-slate-200 px-3 py-2 text-left text-sm text-slate-400 transition-colors enabled:hover:border-blue-300 enabled:hover:bg-blue-50/40 enabled:hover:text-blue-700"
                  >
                    <Plus className="h-4 w-4" /> Añadir agente
                    <span className="ml-auto text-xs">{mine.max - mine.owned.length} libres</span>
                  </button>
                </li>
              )}
            </ul>
            {!rows.length && <p className="px-1 pt-1 text-xs text-slate-500">Aún sin agentes: mientras los evalúas, ejecuta oportunidades.</p>}
          </PortfolioAgents>
        )}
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
function AgentRow({ r, onClick, onRemove, removing }: { r: Row; onClick?: () => void; onRemove?: () => void; removing?: boolean }) {
  const m = money(r.mirror);
  const st = statusOf(r);
  return (
    <li className="group flex items-center gap-2 rounded-xl px-2 py-1.5 hover:bg-slate-50">
      <button type="button" onClick={onClick} disabled={!onClick} className="flex min-w-0 flex-1 items-center gap-2.5 text-left">
        <AgentAvatar color={r.agent?.color ?? "slate"} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <b className="truncate text-sm font-semibold text-slate-900">{r.agent?.name ?? r.mirror?.name ?? r.key}</b>
            {!r.mine && !r.mirror && <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">No es tuyo</span>}
          </span>
          <span className="flex items-center gap-1 truncate text-xs text-slate-500">
            <st.icon className="h-3 w-3 shrink-0" /> {st.text}
          </span>
        </span>
        {m && (
          <span className={`shrink-0 text-right text-xs font-semibold tabular-nums ${tone(m.result)}`}>
            {signed(m.result)}
            {m.test && <span className="block font-normal text-amber-700">prueba</span>}
          </span>
        )}
      </button>
      {onClick && (
        <button
          type="button"
          onClick={onClick}
          className="shrink-0 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
          title={r.mirror ? "Dinero, apalancamiento, pausar o despedir" : "Darle dinero"}
        >
          {r.mirror ? "Gestionar" : "Dar dinero"}
        </button>
      )}
      <Link href={`/trading/agentes/${r.key}?from=cartera`} className="shrink-0 text-xs font-semibold text-blue-700 hover:underline" title="Ver el agente">
        <ArrowRight className="h-3.5 w-3.5" />
      </Link>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          disabled={removing}
          title="Quitar agente (deja el hueco libre)"
          className="hidden shrink-0 rounded-md p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 group-hover:inline-flex"
        >
          {removing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Minus className="h-3.5 w-3.5" />}
        </button>
      )}
    </li>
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
  const save = () =>
    target <= 0
      ? call("guardar", "mirror/stop", { agent: r.key }, `${name} ya no trabaja con tu dinero.`)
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
            {value > 0 ? (target <= 0 ? "Retiras todo: deja de trabajar con tu dinero." : `Le quedarán ${eur(target, 2)} para sus próximas compras.`) : "Mínimo 5 €. Se aplica a sus próximas compras."}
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
  const ops = sortOps([...opsFromManual(data?.trades ?? []), ...mirrors.flatMap((m) => opsFromMirror(m))]);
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
      <p className="mt-2 px-1 text-[11px] text-slate-400">Operaciones de tus agentes ejecutadas con tu dinero. Las que el agente hizo y no llegaron a tu exchange no aparecen.</p>
    </PortfolioOpportunities>
  );
}
