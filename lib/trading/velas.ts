// lib/trading/velas.ts
// Velas de Bitcoin y del S&P 500 para Mercado (16/12/2026): de 1 hora en adelante.
// - Bitcoin: Kraken (BTC/EUR), velas de 1 h, 4 h, 1 día y 1 semana (hasta 720 por intervalo).
// - S&P 500: Yahoo (^GSPC, en USD; solo horas de bolsa de EE. UU.). Las de 4 h se forman juntando las de 1 h.
import "server-only";

export type Interval = "1h" | "4h" | "1d" | "1w";
export type Vela = { day: string; o: number; h: number; l: number; c: number; v: number };
export const INTERVALS: Interval[] = ["1h", "4h", "1d", "1w"];

const KRAKEN_MIN: Record<Interval, number> = { "1h": 60, "4h": 240, "1d": 1440, "1w": 10080 };

async function krakenBtc(iv: Interval): Promise<Vela[]> {
  const res = await fetch(`https://api.kraken.com/0/public/OHLC?pair=XBTEUR&interval=${KRAKEN_MIN[iv]}`, {
    next: { revalidate: 60 },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Kraken respondió ${res.status}`);
  const j = (await res.json()) as { error: string[]; result: Record<string, unknown> };
  if (j.error?.length) throw new Error(j.error.join(", "));
  const key = Object.keys(j.result).find((k) => k !== "last");
  const rows = (key ? j.result[key] : []) as [number, string, string, string, string, string, string, number][];
  return rows.map((r) => ({ day: new Date(r[0] * 1000).toISOString(), o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[6] }));
}

const YAHOO: Record<Interval, { interval: string; range: string }> = {
  "1h": { interval: "60m", range: "1mo" },
  "4h": { interval: "60m", range: "6mo" },
  "1d": { interval: "1d", range: "2y" },
  "1w": { interval: "1wk", range: "10y" },
};

async function yahooSp500(iv: Interval): Promise<Vela[]> {
  const { interval, range } = YAHOO[iv];
  const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?interval=${interval}&range=${range}&includePrePost=false`, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; Crussader/1.0)", Accept: "application/json" },
    next: { revalidate: 60 },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`El proveedor de datos respondió ${res.status}`);
  const j = (await res.json()) as {
    chart: { result?: { timestamp?: number[]; indicators: { quote: { open: (number | null)[]; high: (number | null)[]; low: (number | null)[]; close: (number | null)[]; volume: (number | null)[] }[] } }[] };
  };
  const r = j.chart.result?.[0];
  const q = r?.indicators.quote[0];
  if (!r?.timestamp || !q) return [];
  const out: Vela[] = [];
  r.timestamp.forEach((t, i) => {
    const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i];
    if (o === null || h === null || l === null || c === null) return;
    out.push({ day: new Date(t * 1000).toISOString(), o, h, l, c, v: q.volume[i] ?? 0 });
  });
  if (iv !== "4h") return out;
  // 4 h: se juntan las de 1 h de cada tramo de 4 horas (UTC) del mismo día.
  const groups = new Map<string, Vela>();
  for (const b of out) {
    const d = new Date(b.day);
    const k = `${b.day.slice(0, 10)}T${String(Math.floor(d.getUTCHours() / 4) * 4).padStart(2, "0")}`;
    const g = groups.get(k);
    if (!g) groups.set(k, { ...b });
    else {
      g.h = Math.max(g.h, b.h);
      g.l = Math.min(g.l, b.l);
      g.c = b.c;
      g.v += b.v;
    }
  }
  return [...groups.values()];
}

export async function velas(activo: "btc" | "sp500", iv: Interval): Promise<Vela[]> {
  return activo === "btc" ? krakenBtc(iv) : yahooSp500(iv);
}
