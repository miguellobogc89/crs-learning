// app/api/trading/detectores/cron/route.ts
// Tarea diaria del equipo de detectores (16/12/2026): por ahora el de volatilidad en cripto, S&P 500, Nasdaq, DAX e
// IBEX. Guarda la decisión de hoy, rellena las pasadas que falten y puntúa las que ya pueden puntuarse.
import { NextResponse } from "next/server";
import { isOfficialDeployment, notOfficial } from "@/lib/app/official";
import { runVolatility } from "@/lib/trading/detectores/volatilidad";
import { runRange } from "@/lib/trading/detectores/rango";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  if (!isOfficialDeployment()) return notOfficial();
  try {
    return NextResponse.json({ volatilidad: await runVolatility(), rango: await runRange() });
  } catch (e) {
    console.error("[detectores] cron", e);
    return NextResponse.json({ error: "Fallaron los detectores" }, { status: 500 });
  }
}
