// app/api/trading/gestor/prueba-oro/route.ts
// Prueba pequeña del oro en real (17/12/2026): trae unos euros de futuros, compra el mínimo de PAXG, lo vende y los
// devuelve. Solo para las reservas que existan (negocios con copias de cortos en real). Se lanza a mano (daily-jobs onDay).
import { NextResponse } from "next/server";
import { isOfficialDeployment, notOfficial } from "@/lib/app/official";
import { prisma } from "@/lib/prisma";
import { goldTest } from "@/lib/trading/gestor/reserva";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  if (!isOfficialDeployment()) return notOfficial();
  const rows = await prisma.$queryRaw<{ workspace_id: string }[]>`SELECT workspace_id FROM trading_gold_reserve`;
  const out: Record<string, string[]> = {};
  for (const r of rows) out[r.workspace_id] = await goldTest(r.workspace_id);
  return NextResponse.json(out);
}
