"use client";
// Una operación, igual en toda la app: la misma fila (activo, estado, quién la hizo, entrada → ahora, resultado) y
// el mismo detalle al pulsarla (cifras, stop de persecución y gráfico con entrada, stop y salida). En móvil el
// detalle sube desde abajo; en web entra como panel a la derecha. La flecha de la fila solo se ve en web.
// La usan Inicio, Mi cartera y la ficha de cada agente; cada origen de datos tiene aquí su adaptador.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import type { PositionView } from "@/lib/trading/accounts";
import type { mirrorView } from "@/lib/trading/mirror/service";
import type { manualView } from "@/lib/trading/manual/service";
import { api, eur, tone } from "./format";
import { AssetIcon } from "./asset-icon";

type Mirror = Awaited<ReturnType<typeof mirrorView>>["mirrors"][number];
type ManualTrade = Awaited<ReturnType<typeof manualView>>["trades"][number];

/** Una operación, venga de donde venga. Precios en euros. */
export type Op = {
  id: string;
  symbol: string;
  /** Quién la hizo: el nombre del agente, o null si fue tuya. */
  origin: string | null;
  /** Cómo se hizo: «real» (tu dinero), «virtual» (simulada). */
  mode: "real" | "virtual";
  status: string;
  short: boolean;
  leverage: number | null;
  /** Garantía de un corto (lo que pone tu dinero); en compras, lo invertido. */
  margin: number | null;
  /** Tamaño de la posición: lo invertido en una compra, o lo que mueve el corto con su apalancamiento. */
  invested: number;
  entry: number | null;
  price: number | null;
  exitPrice: number | null;
  stop: number;
  initialStop: number;
  target: number;
  result: number | null;
  openedAt: string | null;
  closedAt: string | null;
  feePct: number;
  note: string | null;
};

// ——— Adaptadores ———

/** Copias de un agente en tu exchange (dinero real). */
export function opsFromMirror(m: Mirror, mode: "real" | "virtual" = "real"): Op[] {
  return m.legs
    .filter((l) => l.mode === mode && ["abriendo", "abierta", "vendiendo", "cerrada"].includes(l.status))
    .map((l) => ({
      id: "copia:" + l.id,
      symbol: l.symbol,
      origin: m.name,
      mode,
      status: l.status,
      short: !!l.short,
      leverage: l.leverage ?? null,
      margin: l.amount ?? null,
      invested: l.quantity != null && l.entryPrice != null ? l.quantity * l.entryPrice : (l.amount ?? 0),
      entry: l.entryPrice,
      price: l.price ?? null,
      exitPrice: l.exitPrice ?? null,
      stop: l.stop ?? 0,
      initialStop: l.initialStop ?? l.stop ?? 0,
      target: 0,
      result: l.status === "cerrada" ? l.result : (l.unrealized ?? null),
      openedAt: l.openedAt,
      closedAt: l.closedAt,
      feePct: l.feePct,
      note: (l.short ? "Corto copiado de " : "Copia de ") + m.name,
    }));
}

/** Reserva en oro del GESTOR de cartera (lo que de verdad tienes comprado en tu cuenta normal de Kraken). */
export type GoldReserveView = {
  mode: string;
  startedAt: string;
  units: number;
  netIn: number;
  fees: number;
  price: number | null;
  value: number | null;
  result: number | null;
};

/** El oro comprado por el GESTOR como una operación abierta más (solo en real y si hay oro). */
export function opsFromReserve(r: GoldReserveView | null): Op[] {
  if (!r || r.mode !== "real" || !(r.units > 1e-6)) return [];
  const entry = r.netIn / r.units;
  return [
    {
      id: "gestor:oro",
      symbol: "PAXG-EUR",
      origin: "GESTOR",
      mode: "real",
      status: "abierta",
      short: false,
      leverage: null,
      margin: null,
      invested: r.netIn,
      entry,
      price: r.price,
      exitPrice: null,
      stop: 0,
      initialStop: 0,
      target: 0,
      result: r.result,
      openedAt: r.startedAt,
      closedAt: null,
      feePct: 0.8,
      note: "Oro (PAXG) en tu cuenta normal de Kraken. Lo compra y vende el gestor de cartera: el 70 % del dinero de tus copias de cortos mientras no lo usan; el resto queda en futuros como garantía.",
    },
  ];
}

/** Lee la reserva en oro (null si no hay). */
export function useGoldReserve(enabled = true) {
  const [r, setR] = useState<GoldReserveView | null>(null);
  useEffect(() => {
    if (!enabled) return;
    api<GoldReserveView | null>("reserva").then(setR, () => setR(null));
  }, [enabled]);
  return r;
}

/** Operaciones manuales antiguas (ya no se pueden abrir nuevas; se conservan en el historial). */
export function opsFromManual(trades: ManualTrade[]): Op[] {
  return trades
    .filter((t) => ["abriendo", "abierta", "vendiendo", "cerrada"].includes(t.status))
    .map((t) => ({
      id: "manual:" + t.id,
      symbol: t.symbol,
      origin: null,
      mode: "real",
      status: t.status,
      short: false,
      leverage: null,
      margin: null,
      invested: t.invested,
      entry: t.entry,
      price: t.price,
      exitPrice: t.exitPrice ?? null,
      stop: t.stop,
      initialStop: t.initialStop ?? t.stop,
      target: t.target,
      result: t.result,
      openedAt: t.openedAt,
      closedAt: t.closedAt,
      feePct: t.feePct,
      note: t.note ?? null,
    }));
}

/** Posiciones simuladas de un agente (su ficha) o de una copia virtual. `leverage`: el del agente (sus cortos). */
export function opsFromPositions(positions: PositionView[], origin: string | null, feePct = 0, leverage: number | null = null): Op[] {
  return positions
    .filter((p) => p.status === "abierta" || p.status === "pendiente" || p.status === "cerrada")
    .map((p) => {
      const entry = p.entryPrice ?? p.plannedEntry ?? null;
      const short = p.direction === "short";
      return {
        id: "pos:" + p.id,
        symbol: p.symbol,
        origin,
        mode: "virtual",
        status: p.status,
        short,
        leverage: short && leverage && leverage > 1 ? leverage : null,
        margin: short && leverage && leverage > 1 && entry && p.quantity ? (entry * p.quantity) / leverage : null,
        invested: entry && p.quantity ? entry * p.quantity : 0,
        entry,
        price: p.lastPrice ?? null,
        exitPrice: p.exitPrice ?? null,
        stop: !short && entry && (p.stop ?? 0) > 0 && (p.stop ?? 0) <= entry * 0.35 ? 0 : p.stop ?? 0,
        initialStop: !short && entry && (p.initialStop || p.stop || 0) <= entry * 0.35 ? 0 : p.initialStop || p.stop || 0,
        // Los cortos que dejan correr la caída (ENJAMBRE, CENTINELA…) guardan un «objetivo» simbólico a la mitad del
        // precio que nunca se usa: no se enseña (su salida es el stop que baja detrás del precio).
        // Igual los largos de TRAMOS: objetivo ×10 y stop a −70 % simbólicos (salen cuando se acaba el tramo).
        target: entry && (p.target ?? 0) > 0 && (short ? (p.target ?? 0) <= entry * 0.6 : (p.target ?? 0) >= entry * 5) ? 0 : p.target ?? 0,
        result: (p.status === "cerrada" ? p.pnl : p.unrealized) ?? null,
        openedAt: p.entryDay ?? p.createdAt ?? null,
        closedAt: p.exitDay ?? null,
        feePct,
        note: p.exitReason ? `Salida: ${p.exitReason}` : (p.notes ?? null),
      } satisfies Op;
    });
}

/** Abiertas primero; después, las más recientes. */
export const sortOps = (ops: Op[]) =>
  [...ops].sort((a, b) => {
    const oa = isOpen(a) ? 0 : 1, ob = isOpen(b) ? 0 : 1;
    if (oa !== ob) return oa - ob;
    return (b.closedAt ?? b.openedAt ?? "").localeCompare(a.closedAt ?? a.openedAt ?? "");
  });

// ——— Formato ———

const OPEN = ["pendiente", "abriendo", "abierta", "vendiendo"];
export const isOpen = (o: Op) => OPEN.includes(o.status);
const STATUS: Record<string, { label: string; cls: string }> = {
  pendiente: { label: "Orden pendiente", cls: "bg-amber-50 text-amber-700" },
  abriendo: { label: "Abriendo…", cls: "bg-blue-50 text-blue-700" },
  abierta: { label: "Abierta", cls: "bg-emerald-50 text-emerald-700" },
  vendiendo: { label: "Cerrando…", cls: "bg-blue-50 text-blue-700" },
  cerrada: { label: "Cerrada", cls: "bg-slate-100 text-slate-600" },
};
const coin = (s: string) => s.replace(/-EUR$/, "");
const signed = (v: number) => `${v >= 0 ? "+" : ""}${eur(v, 2)}`;
const pctText = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1).replace(".", ",")} %`;
const when = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("es-ES", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" }).format(new Date(iso)) : "—";
/** % sobre lo que pone tu dinero: la garantía en un corto, lo invertido en una compra. */
const resultPct = (o: Op) => {
  const base = o.short && o.margin ? o.margin : o.invested;
  return o.result !== null && base > 0 ? (o.result / base) * 100 : null;
};
const who = (o: Op) => (o.origin ? `${o.origin}${o.short ? ` · corto${o.leverage && o.leverage > 1 ? ` x${o.leverage}` : ""}` : ""}` : "Tuya");

function exitOf(o: Op): { price: number | null; approx: boolean } {
  if (o.exitPrice) return { price: o.exitPrice, approx: false };
  if (o.status === "cerrada" && o.entry && o.result !== null && o.invested > 0) return { price: o.entry * (1 + ((o.short ? -1 : 1) * o.result) / o.invested), approx: true };
  return { price: null, approx: false };
}

// ——— Fila ———

/** Pastilla pequeña de la fila (agente, corto). */
function Tag({ children, cls }: { children: ReactNode; cls: string }) {
  return <span className={`max-w-[9rem] shrink-0 truncate rounded-full px-2 py-0.5 text-[11px] font-medium ${cls}`}>{children}</span>;
}

/**
 * La fila de una operación. Arriba: activo y si es corto (pastilla); a la derecha, el resultado. El agente va en el detalle.
 * Abajo: entrada → ahora (o → salida) y cuándo; a la derecha, la rentabilidad. El estado solo se muestra si no
 * está cerrada (una cerrada se entiende por la flecha «→ salida» y la fecha). La flecha de la fila, solo en web.
 */
export function OperationRow({ op, onOpen }: { op: Op; onOpen?: () => void }) {
  const open = isOpen(op);
  const st = STATUS[op.status] ?? { label: op.status, cls: "bg-slate-100 text-slate-600" };
  const pct = resultPct(op);
  const exit = exitOf(op).price;
  const body = (
    <>
      <AssetIcon symbol={op.symbol} name={coin(op.symbol)} size="sm" />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
          <b className="shrink-0 text-[15px] font-semibold text-slate-900">{coin(op.symbol)}</b>
          {op.short && <Tag cls="bg-rose-50 text-rose-700">Corto{op.leverage && op.leverage > 1 ? ` x${op.leverage}` : ""}</Tag>}
          {op.status !== "cerrada" && <Tag cls={st.cls}>{st.label}</Tag>}
        </span>
        <span className="mt-0.5 block truncate text-xs tabular-nums text-slate-500">
          {op.entry ? eur(op.entry) : "—"} → {open ? (op.price != null ? eur(op.price) : "—") : exit !== null ? eur(exit) : "—"}
          {" · "}
          {open ? `desde ${when(op.openedAt)}` : when(op.closedAt)}
        </span>
      </span>
      <span className="shrink-0 text-right">
        <b className={`block text-sm font-semibold tabular-nums ${op.result === null ? "text-slate-400" : tone(op.result)}`}>{op.result === null ? "—" : signed(op.result)}</b>
        <span className={`mt-0.5 block text-xs tabular-nums ${pct === null ? "text-slate-400" : tone(pct)}`}>{pct === null ? "—" : pctText(pct)}</span>
      </span>
      <ChevronRight className="hidden h-4 w-4 shrink-0 text-slate-300 md:block" />
    </>
  );
  return onOpen ? (
    <button type="button" onClick={onOpen} className="flex w-full min-w-0 items-center gap-3 rounded-lg px-1 py-3 text-left hover:bg-slate-50 active:bg-slate-50">
      {body}
    </button>
  ) : (
    <div className="flex w-full min-w-0 items-center gap-3 px-1 py-3">{body}</div>
  );
}

/** Lista de operaciones con su detalle. */
export function OperationList({ ops, empty, limit, className = "" }: { ops: Op[]; empty?: ReactNode; limit?: number; className?: string }) {
  const [selId, setSelId] = useState<string | null>(null);
  const list = limit ? ops.slice(0, limit) : ops;
  const sel = ops.find((o) => o.id === selId) ?? null;
  if (!list.length) return <>{empty ?? <p className="px-1 py-6 text-center text-sm text-slate-500">No hay operaciones.</p>}</>;
  return (
    <>
      <ul className={`min-w-0 divide-y divide-slate-100 ${className}`}>
        {list.map((o) => (
          <li key={o.id}>
            <OperationRow op={o} onOpen={() => setSelId(o.id)} />
          </li>
        ))}
      </ul>
      <OperationDetail op={sel} onClose={() => setSelId(null)} />
    </>
  );
}

// ——— Detalle ———

function useIsDesktop() {
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    const q = window.matchMedia("(min-width: 768px)");
    const set = () => setDesktop(q.matches);
    set();
    q.addEventListener("change", set);
    return () => q.removeEventListener("change", set);
  }, []);
  return desktop;
}

/** El detalle de una operación: hoja desde abajo en móvil, panel a la derecha en web. */
export function OperationDetail({ op, onClose, footer }: { op: Op | null; onClose: () => void; footer?: ReactNode }) {
  const desktop = useIsDesktop();
  const startY = useRef<number | null>(null);
  const [last, setLast] = useState<Op | null>(op);
  useEffect(() => {
    if (op) setLast(op);
  }, [op]);
  const o = op ?? last;
  const st = o ? (STATUS[o.status] ?? { label: o.status, cls: "bg-slate-100 text-slate-600" }) : null;
  return (
    <Sheet open={!!op} onOpenChange={(v) => { if (!v) onClose(); }}>
      <SheetContent
        side={desktop ? "right" : "bottom"}
        showCloseButton={desktop}
        onOpenAutoFocus={(e) => e.preventDefault()}
        className={
          desktop
            ? "w-full gap-0 overflow-y-auto border-slate-200 bg-white p-0 sm:max-w-md"
            : "max-h-[88dvh] gap-0 overflow-y-auto rounded-t-3xl border-slate-200 bg-white p-0"
        }
      >
        {o && st && (
          <>
            <div
              className={`px-5 pb-3 ${desktop ? "pt-5" : "touch-none pt-3"}`}
              onTouchStart={(e) => { startY.current = e.touches[0]?.clientY ?? null; }}
              onTouchEnd={(e) => { if (startY.current !== null && (e.changedTouches[0]?.clientY ?? 0) - startY.current > 70) onClose(); startY.current = null; }}
            >
              {!desktop && <div aria-hidden="true" className="mx-auto mb-4 h-1.5 w-11 rounded-full bg-slate-300" />}
              <SheetTitle className="flex items-center gap-2 text-lg font-semibold text-slate-900">
                <AssetIcon symbol={o.symbol} name={coin(o.symbol)} size="sm" />
                {coin(o.symbol)}
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${st.cls}`}>{st.label}</span>
              </SheetTitle>
              <SheetDescription className="mt-0.5 text-xs text-slate-500">
                {who(o)} · {o.mode === "real" ? "dinero real" : "simulada"} · {isOpen(o) ? `desde ${when(o.openedAt)}` : `cerrada ${when(o.closedAt)}`}
              </SheetDescription>
            </div>
            <div className="space-y-4 px-5 pb-6 text-sm">
              <div className="grid grid-cols-2 gap-x-4 gap-y-3">
                {detailRows(o).map(([label, value, cls]) => (
                  <div key={label}>
                    <p className="text-[11px] text-slate-500">{label}</p>
                    <p className={`font-semibold tabular-nums ${cls}`}>{value}</p>
                  </div>
                ))}
              </div>
              <StopMove o={o} />
              <TradeChart o={o} />
              {o.note && <p className="text-xs text-slate-500">{o.note}</p>}
              {footer}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function detailRows(o: Op): [string, string, string][] {
  const open = isOpen(o);
  const exit = exitOf(o);
  const pct = resultPct(o);
  const rows: [string, string, string][] = o.short
    ? [
        ["Garantía", o.margin != null ? eur(o.margin, 2) : "—", "text-slate-900"],
        ["Apalancamiento", o.leverage && o.leverage > 1 ? `x${o.leverage}` : "Sin apalancar", "text-slate-900"],
        ["Tamaño del corto", eur(o.invested, 2), "text-slate-900"],
      ]
    : [["Invertido", eur(o.invested, 2), "text-slate-900"]];
  rows.push(["Resultado", o.result === null ? "—" : `${signed(o.result)}${pct !== null ? ` · ${pctText(pct)}` : ""}`, o.result === null ? "text-slate-400" : tone(o.result)]);
  rows.push(["Entrada", o.entry ? eur(o.entry) : "—", "text-slate-900"]);
  rows.push(open ? ["Precio ahora", o.price !== null ? eur(o.price) : "—", "text-slate-900"] : [exit.approx ? "Salida aprox." : "Salida", eur(exit.price), "text-slate-900"]);
  if (o.feePct > 0 && o.entry && o.invested > 0) {
    const rate = o.feePct / 100;
    const out = open ? o.price : exit.price;
    const fee = (v: number | null) => (v === null ? "—" : v > 0 && v < 0.01 ? "< 0,01 €" : eur(v, 2));
    rows.push([`Comisión entrada · ${String(o.feePct).replace(".", ",")} %`, fee(o.invested * rate), "text-slate-700"]);
    rows.push([`Comisión salida${open ? " (si se cierra ya)" : ""}`, fee(out ? o.invested * (out / o.entry) * rate : null), "text-slate-700"]);
  }
  if (o.stop > 0) rows.push([open ? "Stop ahora" : "Último stop", eur(o.stop), "text-rose-700"]);
  if (o.target > 0) rows.push(["Objetivo", eur(o.target), "text-emerald-700"]);
  return rows;
}

/** ¿Se ha movido el stop desde que entró? (persigue: sube en las compras, baja en los cortos). */
function stopMove(o: Op) {
  if (!(o.stop > 0) || !(o.initialStop > 0)) return null;
  const pct = ((o.stop - o.initialStop) / o.initialStop) * 100;
  if (Math.abs(pct) < 0.05) return { moved: false, pct: 0, favor: false };
  return { moved: true, pct, favor: o.short ? pct < 0 : pct > 0 };
}

function StopMove({ o }: { o: Op }) {
  const m = stopMove(o);
  if (!m) return null;
  return (
    <div className={`rounded-xl px-3 py-2.5 text-xs ${m.moved && m.favor ? "bg-emerald-50 text-emerald-800" : "bg-slate-50 text-slate-600"}`}>
      {m.moved ? (
        <>
          <b className="font-semibold">Stop de persecución {m.favor ? "activo" : "movido"}:</b> de {eur(o.initialStop)} a {eur(o.stop)} ({m.pct > 0 ? "+" : ""}
          {m.pct.toFixed(1).replace(".", ",")} %){m.favor ? (o.short ? ", ha bajado detrás del precio." : ", ha subido detrás del precio.") : "."}
        </>
      ) : (
        <>
          <b className="font-semibold">Stop sin mover:</b> sigue en el inicial, {eur(o.initialStop)}.
        </>
      )}
    </div>
  );
}

/** Precio durante la operación: entrada, salida (o ahora), stop inicial, stop actual y objetivo. */
function TradeChart({ o }: { o: Op }) {
  const [points, setPoints] = useState<{ t: number; c: number }[] | null>(null);
  const opened = o.openedAt ? new Date(o.openedAt).getTime() : null;
  const closed = o.closedAt ? new Date(o.closedAt).getTime() : null;
  useEffect(() => {
    if (!opened) return;
    const end = closed ?? Date.now();
    const pad = Math.max(30 * 60_000, (end - opened) * 0.1);
    let alive = true;
    setPoints(null);
    api<{ points: { t: number; c: number }[] }>(`trade-chart?symbol=${encodeURIComponent(o.symbol)}&from=${Math.floor(opened - pad)}&to=${Math.floor(end + (closed ? pad : 0))}`)
      .then((r) => alive && setPoints(r.points), () => alive && setPoints([]));
    return () => {
      alive = false;
    };
  }, [o.symbol, opened, closed]);
  if (!opened) return null;
  if (points === null) return <div className="h-36 animate-pulse rounded-xl bg-slate-50" />;
  if (points.length < 2) return <p className="text-xs text-slate-400">Sin gráfico para {coin(o.symbol)}.</p>;

  const W = 320, H = 140, P = 6;
  const exit = exitOf(o).price;
  const levels = [o.entry, o.stop > 0 ? o.stop : null, o.initialStop > 0 ? o.initialStop : null, o.target > 0 ? o.target : null, exit].filter((v): v is number => v !== null && v > 0);
  const ys = [...points.map((p) => p.c), ...levels];
  const lo = Math.min(...ys), hi = Math.max(...ys);
  const span = hi - lo || hi * 0.01 || 1;
  const t0 = points[0].t, t1 = points[points.length - 1].t;
  const x = (v: number) => P + ((v - t0) / Math.max(1, t1 - t0)) * (W - 2 * P);
  const y = (v: number) => P + (1 - (v - lo) / span) * (H - 2 * P);
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.c).toFixed(1)}`).join(" ");
  const hline = (v: number, cls: string, dash?: string) => <line x1={P} x2={W - P} y1={y(v)} y2={y(v)} className={cls} strokeWidth={1} strokeDasharray={dash} />;
  const moved = stopMove(o)?.moved;
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-36 w-full" role="img" aria-label={`Precio de ${coin(o.symbol)} durante la operación`}>
        {opened >= t0 && <line x1={x(opened)} x2={x(opened)} y1={P} y2={H - P} className="stroke-slate-200" strokeWidth={1} />}
        {closed && closed <= t1 && <line x1={x(closed)} x2={x(closed)} y1={P} y2={H - P} className="stroke-slate-200" strokeWidth={1} />}
        {o.target > 0 && hline(o.target, "stroke-emerald-500", "4 3")}
        {moved && o.initialStop > 0 && hline(o.initialStop, "stroke-rose-300", "2 3")}
        {o.stop > 0 && hline(o.stop, "stroke-rose-500", "4 3")}
        {o.entry && hline(o.entry, "stroke-slate-400", "4 3")}
        <path d={path} fill="none" className="stroke-blue-600" strokeWidth={1.75} strokeLinejoin="round" />
        {o.entry && opened >= t0 && <circle cx={x(opened)} cy={y(o.entry)} r={3.5} className="fill-slate-700" />}
        {exit && closed && closed <= t1 && <circle cx={x(closed)} cy={y(exit)} r={3.5} className={(o.result ?? 0) >= 0 ? "fill-emerald-600" : "fill-rose-600"} />}
      </svg>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-500">
        <span className="inline-flex items-center gap-1"><i className="inline-block h-0.5 w-3 bg-blue-600" /> Precio</span>
        {o.entry && <span className="inline-flex items-center gap-1"><i className="inline-block h-0.5 w-3 bg-slate-400" /> Entrada</span>}
        {o.stop > 0 && <span className="inline-flex items-center gap-1"><i className="inline-block h-0.5 w-3 bg-rose-500" /> Stop{moved ? " ahora" : ""}</span>}
        {moved && <span className="inline-flex items-center gap-1"><i className="inline-block h-0.5 w-3 bg-rose-300" /> Stop inicial</span>}
        {o.target > 0 && <span className="inline-flex items-center gap-1"><i className="inline-block h-0.5 w-3 bg-emerald-500" /> Objetivo</span>}
        {closed && <span className="inline-flex items-center gap-1"><i className={`inline-block h-2 w-2 rounded-full ${(o.result ?? 0) >= 0 ? "bg-emerald-600" : "bg-rose-600"}`} /> Salida</span>}
      </div>
    </div>
  );
}
