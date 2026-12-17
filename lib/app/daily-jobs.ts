// lib/app/daily-jobs.ts
// Tareas diarias (las de vercel.json) lanzadas desde el aviso de cada 5 minutos de GitHub, sin depender de los
// crons de Vercel. Cada una se lanza una vez al día a partir de su hora (UTC, igual que en vercel.json); si falla,
// se reintenta en los siguientes avisos (hasta 3 veces). Se llaman a sí mismas en producción con CRON_SECRET.
import "server-only";
import { prisma } from "@/lib/prisma";

type Job = { name: string; path: string; at: string; weekdays?: boolean; /** Solo ese día (UTC, AAAA-MM-DD): pruebas puntuales. */ onDay?: string };
export const DAILY_JOBS: Job[] = [
  { name: "finanzas", path: "/api/finance/cron", at: "05:37" },
  { name: "licitaciones", path: "/api/tenders/cron", at: "06:17" },
  { name: "enjambres-lab", path: "/api/trading/lab/swarm?desde=2026-11-18", at: "06:23" },
  // SEMÁFORO (11/12/2026): decisión del día y aciertos de las de hace una semana o más.
  { name: "semaforo", path: "/api/trading/semaforo/cron", at: "00:20" },
  // Una vez: reconstruye las decisiones de los últimos 60 días para empezar con historial.
  { name: "semaforo-rellenar", path: "/api/trading/semaforo/cron?rellenar=60", at: "00:00", onDay: "2026-12-11" },
  // 16/12/2026: guardar ya la nota de los días pasados (columna score), sin esperar a la tarea de la noche.
  { name: "semaforo-nota-1", path: "/api/trading/semaforo/cron", at: "00:00", onDay: "2026-12-16" },
  // Equipo de detectores (16/12/2026): volatilidad de cripto y de los índices (cierres de la víspera ya terminados).
  { name: "detectores", path: "/api/trading/detectores/cron", at: "00:40" },
  { name: "detectores-hoy", path: "/api/trading/detectores/cron", at: "00:00", onDay: "2026-12-16" },
  { name: "detectores-hoy-2", path: "/api/trading/detectores/cron", at: "00:00", onDay: "2026-12-16" },
  { name: "detectores-hoy-3", path: "/api/trading/detectores/cron", at: "00:00", onDay: "2026-12-16" },
  { name: "detectores-hoy-4", path: "/api/trading/detectores/cron", at: "00:00", onDay: "2026-12-16" },
  // 17/12/2026: prueba pequeña del oro en real (trae euros de futuros, compra el mínimo de PAXG, lo vende y los devuelve).
  { name: "oro-prueba-1", path: "/api/trading/gestor/prueba-oro", at: "00:00", onDay: "2026-12-17" },
  { name: "trading-cierre", path: "/api/trading/cron", at: "17:50", weekdays: true },
  { name: "trading-agentes", path: "/api/trading/cron/agents", at: "18:15", weekdays: true },
  // Prueba puntual (9/12/2026): gestión del stop de ENJAMBRE cuando ya se gana, en el último año y en 2022.
  { name: "lab-stops-365", path: "/api/trading/lab/swarm?regla=stops&dias=365", at: "00:00", onDay: "2026-12-09" },
  { name: "lab-stops-2022", path: "/api/trading/lab/swarm?regla=stops&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-09" },
  { name: "lab-tirocorto-365", path: "/api/trading/lab/swarm?regla=tirocorto&dias=365", at: "00:00", onDay: "2026-12-09" },
  { name: "lab-ideas-365", path: "/api/trading/lab/swarm?regla=ideas&dias=365", at: "00:00", onDay: "2026-12-09" },
  { name: "lab-ideas-2022", path: "/api/trading/lab/swarm?regla=ideas&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-09" },
  { name: "lab-anadir-365", path: "/api/trading/lab/swarm?regla=anadir&dias=365", at: "00:00", onDay: "2026-12-09" },
  { name: "lab-anadir-2022", path: "/api/trading/lab/swarm?regla=anadir&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-09" },
  { name: "lab-mas-365", path: "/api/trading/lab/swarm?regla=mas&dias=365", at: "00:00", onDay: "2026-12-09" },
  { name: "lab-mas-2022", path: "/api/trading/lab/swarm?regla=mas&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-09" },
  { name: "lab-tiempo-365", path: "/api/trading/lab/swarm?regla=tiempo&dias=365", at: "00:00", onDay: "2026-12-09" },
  { name: "lab-tiempo-2022", path: "/api/trading/lab/swarm?regla=tiempo&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-09" },
  { name: "lab-atr-365", path: "/api/trading/lab/swarm?regla=atr&dias=365", at: "00:00", onDay: "2026-12-09" },
  { name: "lab-atr-2022", path: "/api/trading/lab/swarm?regla=atr&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-09" },
  { name: "lab-defensas-365", path: "/api/trading/lab/swarm?regla=defensas&dias=365", at: "00:00", onDay: "2026-12-09" },
  { name: "lab-defensas-2022", path: "/api/trading/lab/swarm?regla=defensas&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-09" },
  // Prueba puntual (10/12/2026): deslizamiento en las salidas por stop y en el añadido de OLEADA.
  { name: "lab-deslizamiento-365", path: "/api/trading/lab/swarm?regla=deslizamiento&dias=365", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-deslizamiento-2022", path: "/api/trading/lab/swarm?regla=deslizamiento&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-10" },
  // Prueba puntual (10/12/2026): formas de reducir el coste del deslizamiento, con el deslizamiento real.
  { name: "lab-costes-365", path: "/api/trading/lab/swarm?regla=costes&dias=365", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-costes-2022", path: "/api/trading/lab/swarm?regla=costes&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-10" },
  // Prueba puntual (10/12/2026): datos para la nota del mercado cripto (skill crypto-regime-analyzer).
  { name: "lab-regimen-datos", path: "/api/trading/lab/regime-data", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-regimen-365", path: "/api/trading/lab/swarm?regla=regimen&dias=365", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-regimen-2022", path: "/api/trading/lab/swarm?regla=regimen&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-semaforo2-2021", path: "/api/trading/lab/swarm?regla=semaforo2&dias=365&hasta=2021-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-semaforo2-2022", path: "/api/trading/lab/swarm?regla=semaforo2&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-semaforo2-2023", path: "/api/trading/lab/swarm?regla=semaforo2&dias=365&hasta=2023-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-semaforo2-2024", path: "/api/trading/lab/swarm?regla=semaforo2&dias=365&hasta=2024-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-semaforo2-2025", path: "/api/trading/lab/swarm?regla=semaforo2&dias=365&hasta=2025-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-semaforo2-365", path: "/api/trading/lab/swarm?regla=semaforo2&dias=365", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-semvol-2021", path: "/api/trading/lab/swarm?regla=semaforo2&umbrales=1&dias=365&hasta=2021-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-semvol-2022", path: "/api/trading/lab/swarm?regla=semaforo2&umbrales=1&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-semvol-2023", path: "/api/trading/lab/swarm?regla=semaforo2&umbrales=1&dias=365&hasta=2023-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-semvol-2024", path: "/api/trading/lab/swarm?regla=semaforo2&umbrales=1&dias=365&hasta=2024-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-semvol-2025", path: "/api/trading/lab/swarm?regla=semaforo2&umbrales=1&dias=365&hasta=2025-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-semvol-365", path: "/api/trading/lab/swarm?regla=semaforo2&umbrales=1&dias=365", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-semml-2021", path: "/api/trading/lab/swarm?regla=semaforo2&ml=1&dias=365&hasta=2021-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-semml-2022", path: "/api/trading/lab/swarm?regla=semaforo2&ml=1&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-semml-2023", path: "/api/trading/lab/swarm?regla=semaforo2&ml=1&dias=365&hasta=2023-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-semml-2024", path: "/api/trading/lab/swarm?regla=semaforo2&ml=1&dias=365&hasta=2024-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-semml-2025", path: "/api/trading/lab/swarm?regla=semaforo2&ml=1&dias=365&hasta=2025-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-semml-365", path: "/api/trading/lab/swarm?regla=semaforo2&ml=1&dias=365", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-sempos-2021", path: "/api/trading/lab/swarm?regla=semaforo2&posicion=1&dias=365&hasta=2021-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-sempos-2022", path: "/api/trading/lab/swarm?regla=semaforo2&posicion=1&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-sempos-2023", path: "/api/trading/lab/swarm?regla=semaforo2&posicion=1&dias=365&hasta=2023-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-sempos-2024", path: "/api/trading/lab/swarm?regla=semaforo2&posicion=1&dias=365&hasta=2024-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-sempos-2025", path: "/api/trading/lab/swarm?regla=semaforo2&posicion=1&dias=365&hasta=2025-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-sempos-365", path: "/api/trading/lab/swarm?regla=semaforo2&posicion=1&dias=365", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-alcistas3-2021", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&dias=365&hasta=2021-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-alcistas3-2022", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-alcistas3-2023", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&dias=365&hasta=2023-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-alcistas3-2024", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&dias=365&hasta=2024-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-alcistas3-2025", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&dias=365&hasta=2025-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-alcistas3-365", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&dias=365", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-tend-2021", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&tendencia=1&dias=365&hasta=2021-12-31", at: "00:00", onDay: "2026-12-14" },
  { name: "lab-tend-2022", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&tendencia=1&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-14" },
  { name: "lab-tend-2023", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&tendencia=1&dias=365&hasta=2023-12-31", at: "00:00", onDay: "2026-12-14" },
  { name: "lab-tend-2024", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&tendencia=1&dias=365&hasta=2024-12-31", at: "00:00", onDay: "2026-12-14" },
  { name: "lab-tend-2025", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&tendencia=1&dias=365&hasta=2025-12-31", at: "00:00", onDay: "2026-12-14" },
  { name: "lab-tend-365", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&tendencia=1&dias=365", at: "00:00", onDay: "2026-12-14" },
  { name: "lab-fuerza-2021", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&fuerza=1&dias=365&hasta=2021-12-31", at: "00:00", onDay: "2026-12-14" },
  { name: "lab-fuerza-2022", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&fuerza=1&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-14" },
  { name: "lab-fuerza-2023", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&fuerza=1&dias=365&hasta=2023-12-31", at: "00:00", onDay: "2026-12-14" },
  { name: "lab-fuerza-2024", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&fuerza=1&dias=365&hasta=2024-12-31", at: "00:00", onDay: "2026-12-14" },
  { name: "lab-fuerza-2025", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&fuerza=1&dias=365&hasta=2025-12-31", at: "00:00", onDay: "2026-12-14" },
  { name: "lab-fuerza-365", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&fuerza=1&dias=365", at: "00:00", onDay: "2026-12-14" },
  { name: "lab-costes2-2021", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&costes=1&dias=365&hasta=2021-12-31", at: "00:00", onDay: "2026-12-14" },
  { name: "lab-costes2-2022", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&costes=1&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-14" },
  { name: "lab-costes2-2023", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&costes=1&dias=365&hasta=2023-12-31", at: "00:00", onDay: "2026-12-14" },
  { name: "lab-costes2-2024", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&costes=1&dias=365&hasta=2024-12-31", at: "00:00", onDay: "2026-12-14" },
  { name: "lab-costes2-2025", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&costes=1&dias=365&hasta=2025-12-31", at: "00:00", onDay: "2026-12-14" },
  { name: "lab-costes2-365", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&costes=1&dias=365", at: "00:00", onDay: "2026-12-14" },
  { name: "lab-largos-2021", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&largos=1&dias=365&hasta=2021-12-31", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-largos-2022", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&largos=1&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-largos-2023", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&largos=1&dias=365&hasta=2023-12-31", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-largos-2024", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&largos=1&dias=365&hasta=2024-12-31", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-largos-2025", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&largos=1&dias=365&hasta=2025-12-31", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-largos-365", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&largos=1&dias=365", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-rebotesl-2021", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&rebotes=1&dias=365&hasta=2021-12-31", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-rebotesl-2022", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&rebotes=1&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-rebotesl-2023", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&rebotes=1&dias=365&hasta=2023-12-31", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-rebotesl-2024", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&rebotes=1&dias=365&hasta=2024-12-31", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-rebotesl-2025", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&rebotes=1&dias=365&hasta=2025-12-31", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-rebotesl-365", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&rebotes=1&dias=365", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-lateral-2021", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&lateral=1&dias=365&hasta=2021-12-31", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-lateral-2022", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&lateral=1&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-lateral-2023", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&lateral=1&dias=365&hasta=2023-12-31", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-lateral-2024", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&lateral=1&dias=365&hasta=2024-12-31", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-lateral-2025", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&lateral=1&dias=365&hasta=2025-12-31", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-lateral-365", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&lateral=1&dias=365", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-tramos2-2021", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&tramos2=1&dias=365&hasta=2021-12-31", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-tramos2-2022", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&tramos2=1&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-tramos2-2023", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&tramos2=1&dias=365&hasta=2023-12-31", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-tramos2-2024", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&tramos2=1&dias=365&hasta=2024-12-31", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-tramos2-2025", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&tramos2=1&dias=365&hasta=2025-12-31", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-tramos2-365", path: "/api/trading/lab/swarm?regla=semaforo2&alcistas=1&tramos2=1&dias=365", at: "00:00", onDay: "2026-12-15" },
  { name: "lab-barridos-2021", path: "/api/trading/lab/swarm?regla=barridos&dias=365&hasta=2021-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-barridos-2022", path: "/api/trading/lab/swarm?regla=barridos&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-barridos-2023", path: "/api/trading/lab/swarm?regla=barridos&dias=365&hasta=2023-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-barridos-2024", path: "/api/trading/lab/swarm?regla=barridos&dias=365&hasta=2024-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-barridos-2025", path: "/api/trading/lab/swarm?regla=barridos&dias=365&hasta=2025-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-barridos-365", path: "/api/trading/lab/swarm?regla=barridos&dias=365", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-detectores2-2021", path: "/api/trading/lab/swarm?regla=detectores2&dias=365&hasta=2021-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-detectores2-2022", path: "/api/trading/lab/swarm?regla=detectores2&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-detectores2-2023", path: "/api/trading/lab/swarm?regla=detectores2&dias=365&hasta=2023-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-detectores2-2024", path: "/api/trading/lab/swarm?regla=detectores2&dias=365&hasta=2024-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-detectores2-2025", path: "/api/trading/lab/swarm?regla=detectores2&dias=365&hasta=2025-12-31", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-detectores2-365", path: "/api/trading/lab/swarm?regla=detectores2&dias=365", at: "00:00", onDay: "2026-12-13" },
  { name: "lab-asegurar-2021", path: "/api/trading/lab/swarm?regla=asegurar&dias=365&hasta=2021-12-31", at: "00:00", onDay: "2026-12-11" },
  { name: "lab-asegurar-2022", path: "/api/trading/lab/swarm?regla=asegurar&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-11" },
  { name: "lab-asegurar-2023", path: "/api/trading/lab/swarm?regla=asegurar&dias=365&hasta=2023-12-31", at: "00:00", onDay: "2026-12-11" },
  { name: "lab-asegurar-2024", path: "/api/trading/lab/swarm?regla=asegurar&dias=365&hasta=2024-12-31", at: "00:00", onDay: "2026-12-11" },
  { name: "lab-asegurar-2025", path: "/api/trading/lab/swarm?regla=asegurar&dias=365&hasta=2025-12-31", at: "00:00", onDay: "2026-12-11" },
  { name: "lab-asegurar-365", path: "/api/trading/lab/swarm?regla=asegurar&dias=365", at: "00:00", onDay: "2026-12-11" },
  { name: "lab-detectores-2021", path: "/api/trading/lab/swarm?regla=detectores&dias=365&hasta=2021-12-31", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-detectores-2022", path: "/api/trading/lab/swarm?regla=detectores&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-detectores-2023", path: "/api/trading/lab/swarm?regla=detectores&dias=365&hasta=2023-12-31", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-detectores-2024", path: "/api/trading/lab/swarm?regla=detectores&dias=365&hasta=2024-12-31", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-detectores-2025", path: "/api/trading/lab/swarm?regla=detectores&dias=365&hasta=2025-12-31", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-detectores-365", path: "/api/trading/lab/swarm?regla=detectores&dias=365", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-mercados-2021", path: "/api/trading/lab/swarm?regla=mercados&dias=365&hasta=2021-12-31", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-mercados-2022", path: "/api/trading/lab/swarm?regla=mercados&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-mercados-2023", path: "/api/trading/lab/swarm?regla=mercados&dias=365&hasta=2023-12-31", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-mercados-2024", path: "/api/trading/lab/swarm?regla=mercados&dias=365&hasta=2024-12-31", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-mercados-2025", path: "/api/trading/lab/swarm?regla=mercados&dias=365&hasta=2025-12-31", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-mercados-365", path: "/api/trading/lab/swarm?regla=mercados&dias=365", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-parte-365", path: "/api/trading/lab/swarm?regla=parte&dias=365", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-parte-2022", path: "/api/trading/lab/swarm?regla=parte&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-recoger-365", path: "/api/trading/lab/swarm?regla=recoger&dias=365", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-recoger-2022", path: "/api/trading/lab/swarm?regla=recoger&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-recompra-365", path: "/api/trading/lab/swarm?regla=recompra&dias=365", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-recompra-2022", path: "/api/trading/lab/swarm?regla=recompra&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-10" },
  // Prueba puntual (10/12/2026): ENJAMBRE x3 buscando entradas cada 60, 30, 15 o 5 min (velas de 5 min).
  { name: "lab-5min-365", path: "/api/trading/lab/swarm5m?dias=365", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-5min-2022", path: "/api/trading/lab/swarm5m?dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-10" },
  { name: "lab-tirocorto-2022", path: "/api/trading/lab/swarm?regla=tirocorto&dias=365&hasta=2022-12-31", at: "00:00", onDay: "2026-12-09" },
];

let ensured = false;
async function ensure() {
  if (ensured) return;
  await prisma.$executeRaw`CREATE TABLE IF NOT EXISTS app_job_runs (name text PRIMARY KEY, last_day date, attempts int NOT NULL DEFAULT 0, last_status text, last_at timestamptz)`;
  ensured = true;
}

function due(job: Job, now: Date) {
  const day = now.getUTCDay();
  if (job.weekdays && (day === 0 || day === 6)) return false;
  if (job.onDay && now.toISOString().slice(0, 10) !== job.onDay) return false;
  const [h, m] = job.at.split(":").map(Number);
  return now.getUTCHours() * 60 + now.getUTCMinutes() >= h * 60 + m;
}

/** Lanza las tareas que tocan hoy y no se han hecho. Devuelve cuáles ha lanzado y cómo han ido. */
export async function runDueDailyJobs(): Promise<{ name: string; status: string }[]> {
  const secret = process.env.CRON_SECRET;
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (!secret || !host) return [];
  await ensure();
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const out: { name: string; status: string }[] = [];
  await Promise.all(
    DAILY_JOBS.filter((j) => due(j, now)).map(async (job) => {
      // Reserva: solo un aviso la lanza (hoy aún no hecha, o falló y quedan intentos).
      const claimed = await prisma.$queryRaw<{ name: string }[]>`
        INSERT INTO app_job_runs (name, last_day, attempts, last_status, last_at) VALUES (${job.name}, ${today}::date, 1, 'lanzada', now())
        ON CONFLICT (name) DO UPDATE SET
          attempts = CASE WHEN app_job_runs.last_day = ${today}::date THEN app_job_runs.attempts + 1 ELSE 1 END,
          last_day = ${today}::date, last_status = 'lanzada', last_at = now()
        WHERE app_job_runs.last_day IS NULL OR app_job_runs.last_day < ${today}::date
           OR (app_job_runs.last_status LIKE 'error%' AND app_job_runs.attempts < 3 AND app_job_runs.last_at < now() - interval '4 minutes')
        RETURNING name`;
      if (!claimed.length) return;
      let status: string;
      try {
        const res = await fetch(`https://${host}${job.path}`, { headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(270_000) });
        status = res.ok ? `ok ${res.status}` : `error ${res.status}`;
      } catch (e) {
        status = `error ${e instanceof Error ? e.message.slice(0, 120) : "fallo"}`;
      }
      await prisma.$executeRaw`UPDATE app_job_runs SET last_status = ${status}, last_at = now() WHERE name = ${job.name}`;
      out.push({ name: job.name, status });
    }),
  );
  return out;
}
