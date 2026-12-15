import { redirect } from "next/navigation";
import { AppPageLayout } from "@/components/app/layouts/app-page-layout";
import { AppPageHeader } from "@/components/app/layouts/app-page-header";
import { APP_SECTIONS } from "@/lib/navigation/app-sections";
import { connectionView, connectorContext } from "@/lib/connectors/google-drive/connection";
import { Importar } from "@/components/importar/importar";

export const dynamic = "force-dynamic";

/** «Importar»: subir documentos desde el ordenador o pasarlos desde la carpeta de Google Drive conectada. */
export default async function ImportPage({ searchParams }: { searchParams: Promise<{ drive?: string; message?: string }> }) {
  const ctx = await connectorContext();
  if (!ctx) redirect("/");
  const params = await searchParams;
  const view = await connectionView(ctx.workspaceId, ctx.userId);
  const connected = view.status === "active";
  const problem = params.drive === "error" ? params.message?.slice(0, 300) ?? "No se pudo conectar Google Drive" : view.status === "error" ? view.lastError ?? "La conexión con Google Drive ha fallado: vuelve a conectarla." : null;
  return <AppPageLayout header={<AppPageHeader section={APP_SECTIONS.importar} title="Importar" />} contentClassName="overflow-y-auto pb-6">
    {problem && <p className="mt-4 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{problem}</p>}
    <Importar canManage={ctx.canManage}
      drive={{ connected, email: view.email, folder: connected && view.settings.folder ? { id: view.settings.folder.id, name: view.settings.folder.name } : null }} />
  </AppPageLayout>;
}
