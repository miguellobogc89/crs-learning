// lib/brokers/providers.ts
// Registro de proveedores de CRS. Para añadir un bróker: implementa su adaptador en
// adapters/<id>/ y regístralo aquí. El gateway, la interfaz y los agentes no cambian.
import { createBinanceAdapter } from "./adapters/binance";
import { createBitvavoAdapter } from "./adapters/bitvavo";
import { createCoinbaseAdapter } from "./adapters/coinbase";
import { createKrakenAdapter } from "./adapters/kraken";
import { createKrakenSpotAdapter } from "./adapters/kraken_spot";
import { createOkxAdapter } from "./adapters/okx";
import { createRevolutXAdapter } from "./adapters/revolutx";
import { createTrading212Adapter } from "./adapters/trading212";
import { createRegistry } from "./registry";
import type { ProviderInfo } from "./types";

export const brokerRegistry = createRegistry();

brokerRegistry.register(createTrading212Adapter());
brokerRegistry.register(createBinanceAdapter());
brokerRegistry.register(createBitvavoAdapter());
brokerRegistry.register(createCoinbaseAdapter());
brokerRegistry.register(createKrakenAdapter());
brokerRegistry.register(createKrakenSpotAdapter());
brokerRegistry.register(createOkxAdapter());
brokerRegistry.register(createRevolutXAdapter());

// Anunciados en la interfaz como «próximamente». Sin adaptador: no se pueden conectar.
const soon = (id: string, name: string, domain: string, markets: ProviderInfo["markets"], description: string): ProviderInfo => ({
  id,
  name,
  logo: `https://www.google.com/s2/favicons?domain=${domain}&sz=64`,
  description,
  availability: "soon",
  environments: [],
  markets,
  capabilities: [],
  orderTypes: [],
  credentialFields: [],
  notes: [],
});

for (const info of [
  soon("ibkr", "Interactive Brokers", "interactivebrokers.com", ["bolsa", "crypto"], "Acciones de todo el mundo, ETF y más."),
]) {
  brokerRegistry.announce(info);
}
