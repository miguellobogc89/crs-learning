import { redirect } from "next/navigation";
import { AppPageLayout } from "@/components/app/layouts/app-page-layout";
import { AppPageHeader } from "@/components/app/layouts/app-page-header";
import { APP_SECTIONS } from "@/lib/navigation/app-sections";
import { templateContext } from "@/lib/knowledge/intake/templates/access";
import { getDocument, listDocuments, markSeen } from "@/lib/documentacion/service";
import { DocumentList } from "@/components/documentacion/document-list";
import { DocumentView } from "@/components/documentacion/document-view";

export const dynamic = "force-dynamic";

/** «Documentación»: lo que se sube y no tiene tabla, tal cual. Abrir un documento quita su punto azul. */
export default async function DocumentationPage({ searchParams }: { searchParams: Promise<{ doc?: string }> }) {
  const ctx = await templateContext();
  if (!ctx) redirect("/");
  const { doc } = await searchParams;
  const selected = doc && /^[0-9a-f-]{36}$/i.test(doc) ? await getDocument(ctx.workspaceId, doc) : null;
  if (selected) await markSeen(ctx.userId, ctx.workspaceId, `doc:${selected.id}`);
  const docs = await listDocuments(ctx.workspaceId, ctx.userId);
  return <AppPageLayout header={<AppPageHeader section={APP_SECTIONS.documentacion} title="Documentación" />} contentClassName="overflow-y-auto pb-6">
    <div className="flex flex-col gap-5 pt-4 lg:flex-row lg:items-start">
      <div className={selected ? "hidden lg:block lg:w-80 lg:shrink-0" : "lg:w-80 lg:shrink-0"}>
        <DocumentList docs={docs} selected={selected?.id ?? null} />
      </div>
      <div className="min-w-0 flex-1">
        {selected ? <DocumentView doc={selected} />
          : <p className="hidden rounded-2xl border border-dashed border-slate-200 px-6 py-16 text-center text-sm text-slate-500 lg:block">
            {docs.length ? "Elige un documento de la lista." : "Aquí aparecerá lo que subas en Importar y no vaya a una tabla."}</p>}
      </div>
    </div>
  </AppPageLayout>;
}
