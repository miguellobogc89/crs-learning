"use client";

import Image from "next/image";
import Link from "next/link";
import { ChartCandlestick, LogOut, Settings, UserCircle, Wallet } from "lucide-react";
import { logout } from "@/app/actions/auth";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { moduleHref } from "@/lib/app/module-domains";
import { useModuleHostname } from "@/lib/app/use-module-hostname";
import { cn } from "@/lib/utils";

export type SidebarUser = { name?: string | null; email?: string | null; image?: string | null };

/**
 * The person at the bottom of the business menu, as in Trading and Finanzas: clicking it goes to the other modules
 * (Trading, Finanzas), the settings, or signs out.
 */
export function SidebarUserMenu({ user, mobile = false }: { user: SidebarUser; mobile?: boolean }) {
  const hostname = useModuleHostname();
  const name = user.name ?? user.email ?? "Usuario";
  const avatar = (
    <span className="relative flex size-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500">
      {user.image ? <Image src={user.image} alt="" width={32} height={32} className="size-8 rounded-full object-cover" /> : <UserCircle className="size-5" aria-hidden="true" />}
      <span aria-hidden="true" className="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />
    </span>
  );
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`Menú de ${name}`} title={name}
          className={cn("mt-2 flex items-center rounded-full transition-colors hover:bg-surface data-[state=open]:bg-surface",
            mobile ? "w-full gap-3 rounded-md px-2 py-1.5 text-left" : "size-10 justify-center")}>
          {avatar}
          {mobile && <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-foreground">{name}</span>
            {user.email && <span className="block truncate text-xs text-muted-foreground">{user.email}</span>}
          </span>}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side={mobile ? "top" : "right"} align="end" sideOffset={8} className="pointer-events-auto z-[60] w-56">
        <DropdownMenuLabel className="font-normal">
          <span className="block truncate text-sm font-semibold text-slate-900">{name}</span>
          {user.email && <span className="block truncate text-xs text-slate-500">{user.email}</span>}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild><Link href={moduleHref("/trading/inicio", hostname)}><ChartCandlestick /> Ir a Trading</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link href={moduleHref("/finanzas/inicio", hostname)}><Wallet /> Ir a Finanzas</Link></DropdownMenuItem>
        <DropdownMenuItem asChild><Link href="/settings"><Settings /> Configuración</Link></DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void logout()} variant="destructive"><LogOut /> Cerrar sesión</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
