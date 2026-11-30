// Solo el despliegue oficial (producción en crussader.com) ejecuta lo programado: crons de Vercel, avisos de
// cron-job.org y los agentes que se ponen en marcha al abrir la app. Así, aunque haya otros proyectos o previews
// con el mismo código (app-crs, crs-learning.vercel.app, ramas), nada se ejecuta dos veces ni opera con tu dinero.
// Para forzarlo: CRONS_ENABLED=true (o false) en las variables de entorno del proyecto.
import { PRIMARY_DOMAIN } from "./module-domains";

export function isOfficialDeployment(): boolean {
  const forced = process.env.CRONS_ENABLED;
  if (forced === "true") return true;
  if (forced === "false") return false;
  if (process.env.VERCEL_ENV !== "production") return false;
  const host = (v: string | undefined) => (v ?? "").toLowerCase().replace(/^https?:\/\//, "").split("/")[0];
  const domain = host(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  if (domain === PRIMARY_DOMAIN || domain.endsWith(`.${PRIMARY_DOMAIN}`)) return true;
  // El proyecto de Vercel «crs-learning» es el que tiene crussader.com (su producción es main). El otro, app-crs, no.
  return [domain, host(process.env.VERCEL_URL), host(process.env.VERCEL_BRANCH_URL)].some((h) => /^crs-learning[.-]/.test(h));
}

/** Respuesta de un cron que no toca en este despliegue. */
export const notOfficial = () =>
  new Response(JSON.stringify({ skipped: true, reason: `Solo se ejecuta en el despliegue oficial (${PRIMARY_DOMAIN})` }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
