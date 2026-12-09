"use client";
// Esqueleto de carga al cambiar de pantalla: el de la pantalla a la que vas (no uno genérico), para que al
// llegar el contenido no cambie la forma.
import { usePathname } from "next/navigation";
import { AgentPageSkeleton, AgentsSkeleton, CarteraSkeleton, HomeSkeleton, MarketPageSkeleton, TradingSkeleton } from "./skeletons";

export function RouteSkeleton() {
  const pathname = usePathname();
  const [, , tab, key] = pathname.split("/");
  if (pathname === "/home" || tab === "inicio" || pathname === "/trading") return <HomeSkeleton />;
  if (tab === "cartera") return <CarteraSkeleton />;
  if (tab === "agentes") return key ? <AgentPageSkeleton /> : <AgentsSkeleton />;
  if (tab === "mercado" || tab === "mercados") return <MarketPageSkeleton />;
  return <TradingSkeleton />;
}
