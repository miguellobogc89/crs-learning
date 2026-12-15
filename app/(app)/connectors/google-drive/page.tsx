import { redirect } from "next/navigation";

/** Los documentos de Drive se ven ahora en «Importar». */
export default function DriveDocumentsPage() {
  redirect("/importar");
}
