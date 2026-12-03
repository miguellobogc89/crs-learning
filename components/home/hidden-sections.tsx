import Link from "next/link";
import { GraduationCap, Inbox, Landmark, Library, MessageCircle, UsersRound } from "lucide-react";

/** The sections taken out of the left menu: still there, reachable from «Inicio» by the platform admin only. */
const HIDDEN = [
  { href: "/knowledge", icon: Library, label: "Conocimiento", detail: "Documentos, carpetas e importaciones" },
  { href: "/whatsapp", icon: MessageCircle, label: "WhatsApp", detail: "Conversaciones y agente" },
  { href: "/tenders", icon: Landmark, label: "Licitaciones", detail: "Concursos públicos" },
  { href: "/courses", icon: GraduationCap, label: "Academy", detail: "Cursos" },
  { href: "/notifications", icon: Inbox, label: "Bandeja", detail: "Notificaciones" },
  { href: "/users", icon: UsersRound, label: "Usuarios", detail: "Personas y permisos" },
];

export function HiddenSections() {
  return (
    <section aria-label="Secciones ocultas" className="mt-8 border-t border-slate-200/70 pt-5">
      <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-400">Solo tú · secciones ocultas al resto</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {HIDDEN.map(s => (
          <Link key={s.href} href={s.href}
            className="flex items-center gap-3 rounded-xl border border-slate-200/80 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-colors hover:border-[#0A58FF]/40 hover:bg-[#F5F8FF]">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600"><s.icon className="size-[18px]" /></span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold text-slate-900">{s.label}</span>
              <span className="block truncate text-xs text-slate-500">{s.detail}</span>
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
