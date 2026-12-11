// app/(app)/admin/agentes/page.tsx
// Administración de agentes: el SEMÁFORO del mercado. Qué dice hoy y por qué, quién lo sigue, cuánto acierta
// (comparado con el freno antiguo de la fase de Bitcoin) y el historial de decisiones con todos sus datos.
import { AdminPage } from "@/components/admin/admin-page";
import { Pill, Section, Stat } from "@/components/trading/ui";
import { KAMIKAZES } from "@/lib/trading/kamikaze/roster";
import { listSignals, SEMAFORO_DETECTOR, type MarketSignal } from "@/lib/trading/semaforo";

export const dynamic = "force-dynamic";

const STATE_COLOR = { flojo: "red", lateral: "slate", fuerte: "emerald" } as const;
const STATE_TEXT = { flojo: "Flojo", lateral: "Lateral", fuerte: "Fuerte" } as const;
const LABEL_COLOR: Record<string, string> = { "caída fuerte": "red", caída: "orange", lateral: "slate", subida: "green", "subida fuerte": "emerald" };

const pct = (v: number | null | undefined, digits = 1) =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v >= 0 ? "+" : ""}${(v * 100).toFixed(digits).replace(".", ",")} %`;
const share = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)} %` : "—");
const tone = (v: number | null | undefined) => (v === null || v === undefined ? "text-slate-400" : v > 0 ? "text-emerald-700" : v < 0 ? "text-red-700" : "text-slate-600");
const dayText = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("es-ES", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** Acierto del freno antiguo (fase de Bitcoin) con la misma vara: en «defensa» deja cortos. */
function oldCorrect(s: MarketSignal) {
  if (!s.label || !s.inputs.btcPhase) return null;
  const rising = s.label.startsWith("subida");
  return s.inputs.btcPhase === "defensa" ? !rising : rising;
}

export default async function AdminAgentsPage() {
  const rows = await listSignals(200);
  const today = rows[0] ?? null;
  const done = rows.filter((r) => r.correct !== null);
  const hit = done.filter((r) => r.correct).length;
  const allowed = done.filter((r) => r.allow_shorts);
  const blocked = done.filter((r) => !r.allow_shorts);
  const old = done.map(oldCorrect).filter((v): v is boolean => v !== null);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, v) => a + v, 0) / xs.length : null);
  const after3 = (xs: MarketSignal[]) => avg(xs.map((r) => r.fwd?.d3).filter((v): v is number => typeof v === "number"));
  const followers = KAMIKAZES.filter((k) => k.marketGate === "semaforo");

  return (
    <AdminPage title="Agentes" subtitle="El semáforo del mercado: en qué mercado estamos, quién le hace caso y cuánto acierta.">
      <div className="grid gap-4 lg:grid-cols-3">
        <Section title="Semáforo hoy" className="lg:col-span-2" right={<span>Detector {today?.detector ?? SEMAFORO_DETECTOR}</span>}>
          {today ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Pill color={STATE_COLOR[today.state]} className="text-sm">{STATE_TEXT[today.state]}</Pill>
                <Pill color={today.allow_shorts ? "emerald" : "slate"}>{today.allow_shorts ? "Cortos permitidos" : "Cortos frenados"}</Pill>
                <Pill color={today.allow_longs ? "emerald" : "slate"}>{today.allow_longs ? "Largos permitidos" : "Largos frenados"}</Pill>
                <span className="text-xs text-slate-500">{dayText(today.day)} · decidido a las {today.decided_at.toISOString().slice(11, 16)} UTC</span>
              </div>
              <p className="text-sm text-slate-700">{today.reason}</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Stat label="Índice vs media 20 d" value={pct(today.inputs.vsMa20)} valueClass={tone(today.inputs.vsMa20)} />
                <Stat label="Ayer" value={pct(today.inputs.ret1)} valueClass={tone(today.inputs.ret1)} />
                <Stat label="7 días" value={pct(today.inputs.ret7)} valueClass={tone(today.inputs.ret7)} />
                <Stat label="Monedas que subieron ayer" value={share(today.inputs.breadthUp, 1)} sub={`${today.inputs.coins} monedas`} />
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-500">Aún no hay decisión: se toma con el primer aviso del día.</p>
          )}
        </Section>

        <Section title="Quién lo sigue">
          {followers.length ? (
            <ul className="space-y-2 text-sm">
              {followers.map((f) => (
                <li key={f.key} className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-800">{f.name}</span>
                  <Pill color="red">abre cortos solo en «flojo»</Pill>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">Ningún agente lo sigue todavía.</p>
          )}
          <p className="mt-3 text-xs text-slate-500">El resto sigue con el freno antiguo (fase de Bitcoin). El semáforo solo decide si se abren operaciones nuevas; nunca cierra las abiertas.</p>
        </Section>
      </div>

      <Section title="Cuánto acierta" right={<span>{done.length} días evaluados (pasada una semana)</span>}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          <Stat label="Acierto" value={share(hit, done.length)} sub={`${hit} de ${done.length}`} />
          <Stat label="Cuando deja cortos" value={share(allowed.filter((r) => r.correct).length, allowed.length)} sub={`${allowed.length} días · no vino subida`} />
          <Stat label="Cuando los frena" value={share(blocked.filter((r) => r.correct).length, blocked.length)} sub={`${blocked.length} días · sí vino subida`} />
          <Stat label="Freno antiguo (Bitcoin)" value={share(old.filter(Boolean).length, old.length)} sub="misma vara" />
          <Stat
            label="Índice 3 días después"
            value={pct(after3(allowed))}
            valueClass={tone(after3(allowed))}
            sub={`con «flojo» · resto ${pct(after3(blocked))}`}
          />
        </div>
        <p className="mt-3 text-xs text-slate-500">
          Acierta si deja abrir cortos y luego no hubo subida, o si los frena y sí la hubo. El tipo de mercado se mide a toro pasado (índice de 7 días antes a 7
          días después), igual que en el laboratorio. Los días marcados como reconstruidos se calcularon después, con las monedas de hoy.
        </p>
      </Section>

      <Section title="Historial de decisiones" bodyClassName="overflow-x-auto">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="text-[11px] uppercase tracking-wide text-slate-500">
            <tr className="border-b border-slate-100">
              <th className="py-2 pr-3 font-semibold">Día</th>
              <th className="py-2 pr-3 font-semibold">Estado</th>
              <th className="py-2 pr-3 text-right font-semibold">Vs media 20 d</th>
              <th className="py-2 pr-3 text-right font-semibold">Ayer</th>
              <th className="py-2 pr-3 text-right font-semibold">7 días</th>
              <th className="py-2 pr-3 text-right font-semibold">Suben</th>
              <th className="py-2 pr-3 font-semibold">Bitcoin (antiguo)</th>
              <th className="py-2 pr-3 text-right font-semibold">Después 1 d</th>
              <th className="py-2 pr-3 text-right font-semibold">3 d</th>
              <th className="py-2 pr-3 text-right font-semibold">7 d</th>
              <th className="py-2 pr-3 font-semibold">Mercado real</th>
              <th className="py-2 font-semibold">Acierto</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.day} className="border-b border-slate-50 last:border-0">
                <td className="whitespace-nowrap py-2 pr-3 text-slate-700">
                  {dayText(r.day)}
                  {r.rebuilt && <span className="ml-1 text-[10px] text-slate-400">reconstruido</span>}
                </td>
                <td className="py-2 pr-3">
                  <Pill color={STATE_COLOR[r.state]}>{STATE_TEXT[r.state]}</Pill>
                </td>
                <td className={`py-2 pr-3 text-right tabular-nums ${tone(r.inputs.vsMa20)}`}>{pct(r.inputs.vsMa20)}</td>
                <td className={`py-2 pr-3 text-right tabular-nums ${tone(r.inputs.ret1)}`}>{pct(r.inputs.ret1)}</td>
                <td className={`py-2 pr-3 text-right tabular-nums ${tone(r.inputs.ret7)}`}>{pct(r.inputs.ret7)}</td>
                <td className="py-2 pr-3 text-right tabular-nums text-slate-600">{share(r.inputs.breadthUp, 1)}</td>
                <td className="py-2 pr-3 text-slate-600">{r.inputs.btcPhase ?? "—"}</td>
                <td className={`py-2 pr-3 text-right tabular-nums ${tone(r.fwd?.d1)}`}>{pct(r.fwd?.d1)}</td>
                <td className={`py-2 pr-3 text-right tabular-nums ${tone(r.fwd?.d3)}`}>{pct(r.fwd?.d3)}</td>
                <td className={`py-2 pr-3 text-right tabular-nums ${tone(r.fwd?.d7)}`}>{pct(r.fwd?.d7)}</td>
                <td className="py-2 pr-3">{r.label ? <Pill color={LABEL_COLOR[r.label] ?? "slate"}>{r.label}</Pill> : <span className="text-xs text-slate-400">en una semana</span>}</td>
                <td className="py-2">
                  {r.correct === null ? (
                    <span className="text-xs text-slate-400">—</span>
                  ) : r.correct ? (
                    <span className="font-semibold text-emerald-700">Sí</span>
                  ) : (
                    <span className="font-semibold text-red-700">No</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="py-6 text-center text-sm text-slate-500">Sin decisiones todavía.</p>}
      </Section>
    </AdminPage>
  );
}
