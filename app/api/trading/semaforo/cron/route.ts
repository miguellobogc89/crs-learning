// app/api/trading/semaforo/cron/route.ts
// Tarea diaria del SEMÁFORO: se asegura de que hoy hay decisión y rellena qué pasó con las de hace una semana o más.
// Con ?rellenar=N reconstruye antes las decisiones que falten de los últimos N días. Vercel Cron / avisos de GitHub
// envían `Authorization: Bearer $CRON_SECRET`.
import { NextResponse } from "next/server";
import { isOfficialDeployment, notOfficial } from "@/lib/app/official";
import { tickers } from "@/lib/trading/kamikaze/market";
import { backfillSignals, evaluateSignals, scoreSignals, semaforoToday } from "@/lib/trading/semaforo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`)
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  if (!isOfficialDeployment()) return notOfficial();
  try {
    const market = await tickers();
    const days = Math.min(120, Math.max(0, Number(new URL(req.url).searchParams.get("rellenar") ?? 0) || 0));
    const rebuilt = days ? await backfillSignals(market, days) : 0;
    const today = await semaforoToday(market);
    const evaluated = await evaluateSignals(market);
    const scored = await scoreSignals();
    return NextResponse.json({ today: today ? { state: today.state, reason: today.reason } : null, rebuilt, evaluated, scored });
  } catch (e) {
    console.error("[semaforo] cron", e);
    return NextResponse.json({ error: "Falló el semáforo" }, { status: 500 });
  }
}
