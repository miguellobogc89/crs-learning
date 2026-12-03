import { applyAiSettings } from "@/lib/ai/usage";
import { runDueDailyJobs } from "@/lib/app/daily-jobs";
import { after, NextResponse } from "next/server";
import { isOfficialDeployment } from "@/lib/app/official";
import { kamikazeTick } from "@/lib/trading/kamikaze/engine";
import { maybeRunAgents } from "@/lib/trading/agents/service";
import { syncHealth } from "@/lib/trading/notifications";
import { deliverPending } from "@/lib/push/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Vigilante: lo llama un trabajo de GitHub Actions cada 15 minutos (fuera de Vercel, para que avise también
 * si la propia app se cae). Actualiza los avisos y responde 503 si hay algún problema abierto, para que el
 * trabajo falle y GitHub mande un correo. Sin datos sensibles: solo cuántos problemas y cuáles.
 */
export async function GET() {
  await applyAiSettings().catch(() => undefined);
  const official = isOfficialDeployment();
  const where = { official, env: process.env.VERCEL_ENV ?? null, project: (process.env.VERCEL_URL ?? "").split("-")[0] || null, production: process.env.VERCEL_PROJECT_PRODUCTION_URL ?? null };
  // Y despierta a los agentes (FARO, kamikazes, ENJAMBRE y su copia en Kraken) en el despliegue oficial: así la
  // revisión de cada 5 minutos no depende de los crons de Vercel ni de servicios externos. Una cada 2 min como mucho.
  if (official) {
    after(() => kamikazeTick().then(() => undefined).catch((e) => console.error("[trading] kamikazes (vigilante)", e)));
    after(() => maybeRunAgents().then(() => undefined).catch((e) => console.error("[trading] agentes (vigilante)", e)));
    // Y las tareas diarias (Finanzas, simulación de enjambres, cierre de Trading…) que tocan y no se han hecho.
    after(() => runDueDailyJobs().then((r) => r.length && console.log("[tareas diarias]", r)).catch((e) => console.error("[tareas diarias]", e)));
  }
  try {
    const { problems } = await syncHealth();
    // Al móvil también desde aquí: si la revisión de Vercel se para, este aviso es el único que sale.
    await deliverPending().catch((e) => console.error("[push] vigilante", e));
    return NextResponse.json({ ok: problems.length === 0, problems: problems.map((p) => p.key), where }, { status: problems.length ? 503 : 200 });
  } catch (e) {
    console.error("[trading] health", e);
    return NextResponse.json({ ok: false, problems: ["sin-base-de-datos"] }, { status: 503 });
  }
}
