import { redirect } from "next/navigation";

/** «Conectores» se ha unido a «Importar» (subir documentos y la carpeta de Google Drive). */
export default function ConnectorsPage() {
  redirect("/importar");
}
