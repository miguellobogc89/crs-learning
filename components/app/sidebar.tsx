
// components/app/sidebar.tsx

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { SheetClose } from "@/components/ui/sheet";
import { ModuleLogo } from "@/components/ui/module-logo";
import { moduleHref } from "@/lib/app/module-domains";
import { useModuleHostname } from "@/lib/app/use-module-hostname";

import {
  BarChart3,
  Home,
  Settings,
  ShieldCheck,
  Upload,
  FileText,
} from "lucide-react";
import { SidebarUserMenu, type SidebarUser } from "@/components/app/sidebar-user-menu";

import { cn } from "@/lib/utils";
import { AcademyNavigation } from "@/components/academy/academy-navigation";

type AppSidebarProps = {
  notificationCount?: number;
  mobile?: boolean;
  isAdmin?: boolean;
  user?: SidebarUser;
};

/**
 * The business menu. Conocimiento, WhatsApp, Licitaciones, Academy and Bandeja are off it for now (the platform admin
 * reaches them from cards at the bottom of «Inicio», with Usuarios); Trading and Finanzas are in the user menu at the bottom.
 */
const navItems: { href: string; icon: typeof Home; label: string; disabled?: boolean; notifications?: boolean; adminOnly?: boolean; dot?: "documentacion" | "analitica" }[] = [
  { href: "/dashboard", icon: Home, label: "Inicio" },
  { href: "/analytics", icon: BarChart3, label: "Analítica", dot: "analitica" },
  // Subir documentos y la carpeta de Google Drive (sustituye a «Conectores»).
  { href: "/importar", icon: Upload, label: "Importar" },
  // Lo que se sube y no tiene tabla, tal cual (antes «Knowledge»).
  { href: "/documentacion", icon: FileText, label: "Documentación", dot: "documentacion" },
];

/** Blue dots: something new arrived in Documentación / Analítica since the person last opened it. */
function useNovelties(pathname: string) {
  const [dots, setDots] = useState<{ documentacion: boolean; analitica: boolean }>({ documentacion: false, analitica: false });
  useEffect(() => {
    let alive = true;
    const load = () => fetch(`/api/novedades?en=${encodeURIComponent(pathname)}`, { cache: "no-store" })
      .then(r => r.ok ? r.json() : null).then(j => { if (alive && j) setDots({ documentacion: !!j.documentacion, analitica: !!j.analitica }); }).catch(() => undefined);
    void load();
    const timer = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(timer); };
  }, [pathname]);
  return dots;
}

function SidebarTooltip({
  label,
}: {
  label: string;
}) {
  return (
    <span
      className="
        pointer-events-none
        absolute left-full top-1/2 z-50 ml-2
        -translate-x-1 -translate-y-1/2
        whitespace-nowrap rounded-md
        bg-foreground px-2.5 py-1.5
        text-caption font-medium text-background
        opacity-0 shadow-lg
        transition-all duration-150 ease-out
        group-hover:translate-x-0
        group-hover:opacity-100
      "
    >
      {label}
    </span>
  );
}

export function AppSidebar({
  notificationCount = 0,
  mobile = false,
  isAdmin = false,
  user,
}: AppSidebarProps) {
  const pathname = usePathname();
  const hostname = useModuleHostname();
  const dots = useNovelties(pathname ?? "");

  return (
    <aside
      className={cn(
        "flex h-full min-h-0 flex-col justify-between bg-transparent pt-4 pb-3",
        mobile
          ? "w-full items-stretch px-4"
          : "hidden w-app-navigation-rail items-center lg:flex",
      )}
    >
      <div
        className={cn(
          "flex flex-col gap-1",
          mobile ? "min-h-0 items-stretch overflow-y-auto" : "items-center",
        )}
      >
        {/* Logo de Crusader */}
        <Link
          href="/dashboard"
          aria-label="Crusader"
          className={cn(
            "flex h-14 shrink-0 items-center justify-center",
            mobile
              ? "mb-3 w-full justify-start px-2"
              : "mb-5 w-app-navigation-rail",
          )}
        >
          <ModuleLogo module="business" className="size-8" />

          {mobile ? (
            <span className="ml-3 text-body font-semibold tracking-tight text-foreground">
              Crusader
            </span>
          ) : null}
        </Link>

        <nav
          className={cn(
            "flex flex-col gap-1",
            mobile ? "items-stretch" : "items-center",
          )}
        >
          {navItems.filter((item) => !item.adminOnly || isAdmin).map((item) => {
            const active =
              !item.disabled &&
              (pathname.startsWith(item.href) || (item.href === "/dashboard" && pathname === "/home"));

            if (item.disabled) {
              return (
                <div
                  key={item.href}
                  aria-label={`${item.label} - Próximamente`}
                  aria-disabled="true"
                  className={cn(
                    "group relative flex h-9 cursor-default items-center rounded-md text-muted-foreground/40",
                    mobile
                      ? "w-full justify-start gap-3 px-3"
                      : "w-9 justify-center",
                  )}
                >
                  <item.icon className="h-[18px] w-[18px]" />

                  {mobile ? (
                    <>
                      <span>{item.label}</span>

                      <span className="ml-auto text-[10px] text-muted-foreground/60">
                        Próximamente
                      </span>
                    </>
                  ) : (
                    <SidebarTooltip
                      label={`${item.label} · Próximamente`}
                    />
                  )}
                </div>
              );
            }

            const link = (
              <Link
                href={moduleHref(item.href, hostname)}
                aria-label={item.label}
                className={cn(
                  "group relative flex h-9 items-center rounded-md text-muted-foreground transition-colors hover:bg-surface hover:text-foreground",
                  mobile
                    ? "w-full justify-start gap-3 px-3"
                    : "w-9 justify-center",
                  active &&
                    "bg-[#EDF3FF] text-[#0A58FF] hover:bg-[#EDF3FF] hover:text-[#0A58FF]",
                )}
              >
                <item.icon className="h-[18px] w-[18px]" />

                {mobile ? (
                  <span>{item.label}</span>
                ) : null}

                {item.dot && dots[item.dot] && !active && (
                  <span aria-label="Novedades" className={cn("size-2 rounded-full bg-[#0A58FF] ring-2 ring-background", mobile ? "ml-auto" : "absolute right-[4px] top-[4px]")} />
                )}

                {item.notifications &&
                  notificationCount > 0 && (
                    <span
                      className="
                        absolute right-[3px] top-[3px]
                        flex min-h-3.5 min-w-3.5
                        items-center justify-center
                        rounded-full bg-red-500
                        px-1 text-[9px] font-semibold
                        leading-none text-white
                        ring-2 ring-background
                      "
                    >
                      {notificationCount > 9
                        ? "9+"
                        : notificationCount}
                    </span>
                  )}

                {!mobile ? (
                  <SidebarTooltip label={item.label} />
                ) : null}
              </Link>
            );

            return mobile ? (
              <SheetClose key={item.href} asChild>
                {link}
              </SheetClose>
            ) : (
              <div key={item.href}>{link}</div>
            );
          })}
        </nav>
        {mobile && pathname === "/courses" ? (
          <div className="mt-4 border-t border-slate-200/60 pt-4">
            <p className="mb-2 px-3 text-xs font-semibold text-slate-500">Academy</p>
            <AcademyNavigation mobile />
          </div>
        ) : null}
      </div>

      {mobile ? (
        <div className="flex flex-col items-stretch gap-1">
          {isAdmin && (
            <SheetClose asChild>
              <Link
                href="/admin"
                aria-label="Administración"
                className="
                  group relative flex h-9 w-full
                  items-center justify-start gap-3
                  rounded-md px-3 text-muted-foreground
                  transition-colors
                  hover:bg-surface hover:text-foreground
                "
              >
                <ShieldCheck className="h-[18px] w-[18px]" />
                <span>Administración</span>
              </Link>
            </SheetClose>
          )}

          <SheetClose asChild>
            <Link
              href="/settings"
              aria-label="Configuración"
              className="
                group relative flex h-9 w-full
                items-center justify-start gap-3
                rounded-md px-3 text-muted-foreground
                transition-colors
                hover:bg-surface hover:text-foreground
              "
            >
              <Settings className="h-[18px] w-[18px]" />
              <span>Configuración</span>
            </Link>
          </SheetClose>
          {user && <SidebarUserMenu user={user} mobile />}
        </div>
      ) : (
        <div className="flex flex-col items-center gap-1">
          {isAdmin && (
            <Link
              href="/admin"
              aria-label="Administración"
              className={cn(
                "group relative flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface hover:text-foreground",
                pathname.startsWith("/admin") &&
                  "bg-[#EDF3FF] text-[#0A58FF] hover:bg-[#EDF3FF] hover:text-[#0A58FF]",
              )}
            >
              <ShieldCheck className="h-[18px] w-[18px]" />
              <SidebarTooltip label="Administración" />
            </Link>
          )}

          <Link
            href="/settings"
            aria-label="Configuración"
            className={cn(
              "group relative flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface hover:text-foreground",
              pathname.startsWith("/settings") &&
                "bg-[#EDF3FF] text-[#0A58FF] hover:bg-[#EDF3FF] hover:text-[#0A58FF]",
            )}
          >
            <Settings className="h-[18px] w-[18px]" />
            <SidebarTooltip label="Configuración" />
          </Link>
          {user && <SidebarUserMenu user={user} />}
        </div>
      )}
    </aside>
  );
}
