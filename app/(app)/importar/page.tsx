import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { AppPageLayout } from "@/components/app/layouts/app-page-layout";
import { AppPageHeader } from "@/components/app/layouts/app-page-header";
import { APP_SECTIONS } from "@/lib/navigation/app-sections";
import { isUserAdmin } from "@/lib/auth/admin";
import { ImportMockup } from "@/components/importar/import-mockup";

export const dynamic = "force-dynamic";

/** «Importar» — for now a mockup to decide the design, only for the platform admin. */
export default async function ImportPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/");
  if (!(await isUserAdmin(session.user.id))) redirect("/dashboard");
  return <AppPageLayout header={<AppPageHeader section={APP_SECTIONS.importar} title="Importar" />} contentClassName="overflow-y-auto pb-6">
    <ImportMockup />
  </AppPageLayout>;
}
