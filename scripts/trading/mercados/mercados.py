"""Todos los mercados (15/12/2026): ¿qué da rentabilidad, sea lo que sea? Velas diarias de ~60 productos (índices,
sectores, acciones grandes, materias primas, bonos, divisas y cripto) y las reglas que funcionan en cripto aplicadas a
cada uno, más una cartera que cada día rota hacia lo que esté en tendencia. También: ¿rellena esa cartera los días en
que cripto está «lateral» (scripts/trading/mercados/cripto_estado.json, del semáforo)?

Costes: 0,10 % por lado al cambiar la cartera y, en los largos, un 4 % anual de financiación (perpetuos de Kraken).
Cada día se decide con lo que se sabía al cierre del anterior.
Uso: python mercados.py <salida.json>
"""
import json, os, sys
import numpy as np, pandas as pd, yfinance as yf

OUT = sys.argv[1]
U = {
  "índices": ["SPY","QQQ","IWM","DIA","EFA","EEM","^GDAXI","^STOXX50E","^N225","^IBEX","^FTSE","^HSI"],
  "sectores": ["XLK","XLF","XLE","XLV","XLI","XLY","XLP","XLU","XLB","XLRE","XLC","SMH"],
  "acciones": ["AAPL","MSFT","NVDA","AMZN","GOOGL","META","TSLA","AVGO","JPM","XOM","LLY","UNH","V","COST","NFLX","AMD"],
  "materias primas": ["GLD","SLV","USO","UNG","DBA","CPER"],
  "bonos": ["TLT","IEF","HYG"],
  "divisas": ["EURUSD=X","GBPUSD=X","USDJPY=X","AUDUSD=X"],
  "cripto": ["BTC-USD","ETH-USD","SOL-USD","XRP-USD","BNB-USD"],
}
TICK = [t for v in U.values() for t in v]
CAT = {t: k for k, v in U.items() for t in v}
raw = yf.download(TICK, start="2013-01-01", auto_adjust=True, progress=False, threads=True)["Close"]
raw.index = pd.to_datetime(raw.index).tz_localize(None).normalize()
cal = pd.date_range(raw.index.min(), raw.index.max(), freq="D")
C = raw.reindex(cal).ffill(limit=4)  # fines de semana: sin cambio
R = (C / C.shift(1) - 1).where(raw.reindex(cal).notna())  # solo días con mercado abierto
R = R.fillna(0)
ma20 = C.rolling(20, min_periods=15).mean(); ma50 = C.rolling(50, min_periods=40).mean(); ma200 = C.rolling(200, min_periods=150).mean()
r7 = C / C.shift(7) - 1; r1 = C / C.shift(1) - 1; r28 = C / C.shift(28) - 1
pct = r28.expanding(365).apply(lambda x: (x[:-1] < x[-1]).mean() if len(x) > 1 else np.nan, raw=True)
sig = {  # posición de mañana: 1 largo, −1 corto, 0 fuera (se aplica al día siguiente)
  "comprar y aguantar": pd.DataFrame(1.0, index=C.index, columns=C.columns),
  "fuerte (sobre media 20 d y sube en 7)": ((C > ma20) & (r7 > 0)).astype(float),
  "sobre su media de 50 días": (C > ma50).astype(float),
  "sobre su media de 200 días": (C > ma200).astype(float),
  "tendencia 28 d en su tercio alto · 5 días": (pct >= 2/3).astype(float).rolling(5, min_periods=1).max(),
  "corto si flojo (bajo media 20 d y ayer < +2 %)": -((C < ma20) & (r1 < 0.02)).astype(float),
}
CARRY = 0.04 / 365; FEE = 0.001
def run(pos):
    pos = pos.shift(1).fillna(0)
    turn = pos.diff().abs().fillna(pos.abs())
    return pos * R - turn * FEE - pos.clip(lower=0) * CARRY
def stats(r):
    r = r.dropna(); eq = (1 + r).cumprod()
    if len(r) < 400: return None
    yrs = len(r) / 365; cagr = eq.iloc[-1] ** (1 / yrs) - 1; dd = (1 - eq / eq.cummax()).max()
    vol = r.std() * np.sqrt(365); yr = (1 + r).groupby(r.index.year).prod() - 1
    return dict(anual=round(cagr * 100, 1), bache=round(dd * 100, 1), sharpe=round(r.mean() * 365 / vol, 2) if vol > 0 else 0, anos_pos=int((yr > 0).sum()), anos=len(yr))
start = {t: raw[t].first_valid_index() for t in TICK}
out = {"por_producto": {}, "resumen": {}, "carteras": {}}
for name, s in sig.items():
    rr = run(s)
    rows = []
    for t in TICK:
        x = stats(rr[t][start[t] + pd.Timedelta(days=220):])
        if x: rows.append(dict(producto=t, tipo=CAT[t], **x)); out["por_producto"].setdefault(t, {})[name] = x
    df = pd.DataFrame(rows)
    out["resumen"][name] = {k: dict(n=int(len(g)), anual_medio=round(g.anual.mean(), 1), sharpe_medio=round(g.sharpe.mean(), 2), bache_medio=round(g.bache.mean(), 1)) for k, g in df.groupby("tipo")}
bh = {t: out["por_producto"][t]["comprar y aguantar"] for t in out["por_producto"]}
for name in sig:
    if name == "comprar y aguantar": continue
    better = [t for t in out["por_producto"] if name in out["por_producto"][t] and out["por_producto"][t][name]["sharpe"] > bh[t]["sharpe"]]
    out["resumen"][name]["gana_en_sharpe_a_aguantar"] = f"{len(better)} de {len(bh)}"
# Carteras que rotan hacia lo que está en tendencia (pesos iguales entre lo que da señal).
est = pd.Series(json.load(open(os.path.join(os.path.dirname(__file__), "cripto_estado.json"))))
est.index = pd.to_datetime(est.index)
lat = est.reindex(C.index).eq("lateral")
def cart(sigdf, cols, mask=None, k=1.0):
    s = sigdf[cols].where(C[cols].notna(), 0)
    n = s.abs().sum(axis=1).replace(0, np.nan)
    w = s.div(n, axis=0).fillna(0) * k
    if mask is not None: w = w.mul(mask.astype(float), axis=0)
    rr = run(w).sum(axis=1)
    return rr
nocrypto = [t for t in TICK if CAT[t] != "cripto"]
FUERTE = sig["fuerte (sobre media 20 d y sube en 7)"]
SMA50 = sig["sobre su media de 50 días"]
TS = sig["tendencia 28 d en su tercio alto · 5 días"]
for nm, rr in [
    ("rota a lo «fuerte» · todo", cart(FUERTE, TICK)),
    ("rota a lo «fuerte» · sin cripto", cart(FUERTE, nocrypto)),
    ("rota a lo que está sobre su media de 50 d · todo", cart(SMA50, TICK)),
    ("rota a tendencia 28 d tercio alto · todo", cart(TS, TICK)),
    ("rota a lo «fuerte» sin cripto · solo días laterales de cripto", cart(FUERTE, nocrypto, lat)),
    ("rota a tendencia 28 d sin cripto · solo días laterales de cripto", cart(TS, nocrypto, lat)),
    ("comprar y aguantar todo a partes iguales", cart(sig["comprar y aguantar"], TICK)),
    ("aguantar todo menos cripto a partes iguales", cart(sig["comprar y aguantar"], nocrypto)),
    ("aguantar todo menos cripto · solo días laterales de cripto", cart(sig["comprar y aguantar"], nocrypto, lat)),
    ("aguantar S&P 500 y Nasdaq · solo días laterales de cripto", cart(sig["comprar y aguantar"], ["SPY", "QQQ"], lat)),
    ("aguantar S&P 500 y Nasdaq · siempre", cart(sig["comprar y aguantar"], ["SPY", "QQQ"])),
    ("aguantar S&P 500 y Nasdaq · días que cripto NO está lateral", cart(sig["comprar y aguantar"], ["SPY", "QQQ"], ~lat & est.reindex(C.index).notna())),
]:
    r2 = rr["2015":]
    yr = ((1 + r2).groupby(r2.index.year).prod() - 1).round(3) * 100
    out["carteras"][nm] = dict(**(stats(r2) or {}), por_ano={int(k): round(v, 1) for k, v in yr.items()})
json.dump(out, open(OUT, "w"), ensure_ascii=False, indent=1)
pd.set_option("display.width", 250)
for k, v in out["carteras"].items(): print(k, {a: b for a, b in v.items() if a != "por_ano"}, v["por_ano"])
for k, v in out["resumen"].items(): print(k, v)
