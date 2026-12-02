// lib/trading/crypto-phase.ts
// Fase del mercado cripto ahora (Detector B con Bitcoin diario: precio sobre sus medias de 200 y 50 días y por
// encima de hace 10 días = ataque). La usan los agentes de compra: en defensa no compran. Se guarda 10 minutos.
import "server-only";
import { attackDays } from "./lab/swarm";
import { dailyCloses } from "./kamikaze/market";

let cache: { at: number; attack: boolean | null } | null = null;

/** true = ataque, false = defensa, null = sin datos (entonces tampoco se compra). */
export async function cryptoAttackNow(): Promise<boolean | null> {
  if (cache && Date.now() - cache.at < 10 * 60_000) return cache.attack;
  const days = attackDays(await dailyCloses("BTCEUR", 240).catch(() => []));
  const attack = days.get(new Date().toISOString().slice(0, 10)) ?? null;
  cache = { at: Date.now(), attack };
  return attack;
}
