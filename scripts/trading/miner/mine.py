"""Minero de ideas (10/12/2026): busca en los datos qué situaciones del mercado anticipan lo que pasa después.

Para cada moneda y cada hora calcula indicadores (caídas y subidas recientes, RSI, distancia a la media, volumen,
volatilidad, posición en el rango, mechas, funding, lo que hace Bitcoin y el resto del mercado, hora y día), y mira
qué pasó en las 4, 12 y 24 horas siguientes. Cada «idea» es una condición (un indicador en un extremo, o dos a la
vez) y una dirección (largo o corto). Se paga siempre el coste real de abrir y cerrar (comisiones + deslizamiento).

El juez es estricto, en tres periodos que no se mezclan:
  1. BÚSQUEDA: aquí se eligen los umbrales y las ideas candidatas (ganancia neta, t ≥ 3, la mayoría de años a favor,
     y para un indicador solo, que el tramo de al lado vaya en la misma dirección: no depender de un número exacto).
  2. VALIDACIÓN: la candidata tiene que seguir ganando (neto > 0, t ≥ 2).
  3. EXAMEN (bajo llave): solo se mira al final, para las que pasan las dos anteriores.
Se informa de cuántas ideas se probaron: con miles, algunas salen bien por suerte en la búsqueda.

Uso: python mine.py <carpeta de datos> <salida.json>. Datos: <SYM>.csv (velas de 1 h de Binance) y opcionalmente
<SYM>_funding.csv (funding de futuros). Periodos y costes por variables de entorno (ver abajo).
"""
import glob
import json
import math
import os
import sys
import time

import numpy as np
import pandas as pd

DATA, OUT = sys.argv[1], sys.argv[2]
SEARCH = (os.environ.get("SEARCH_FROM", "2020-01-01"), os.environ.get("SEARCH_TO", "2023-07-01"))
VALID = (SEARCH[1], os.environ.get("VALID_TO", "2025-01-01"))
LOCKED = (VALID[1], os.environ.get("LOCKED_TO", "2100-01-01"))
# Coste de ida y vuelta: 0,05 % de comisión al abrir y al cerrar + 0,18 % de deslizamiento medio medido en real.
COST = float(os.environ.get("COST", "0.0028"))
HORIZONS = [4, 12, 24]
MIN_ROWS = int(os.environ.get("MIN_ROWS", "400"))
T0 = time.time()


def log(*a):
    print(f"[{time.time() - T0:6.0f}s]", *a, flush=True)


def ts_ms(x):
    x = x.astype("int64")
    # Desde 2025 el archivo de Binance da microsegundos.
    return np.where(x > 10**14, x // 1000, x)


def load_coin(path):
    raw = pd.read_csv(path, header=None, usecols=range(6), names=["t", "o", "h", "l", "c", "v"])
    raw = raw[pd.to_numeric(raw["t"], errors="coerce").notna()]
    raw = raw.astype(float)
    raw["t"] = ts_ms(raw["t"])
    raw = raw.drop_duplicates("t").sort_values("t")
    raw.index = pd.to_datetime(raw["t"], unit="ms", utc=True)
    df = raw[["o", "h", "l", "c", "v"]].resample("1h").agg({"o": "first", "h": "max", "l": "min", "c": "last", "v": "sum"})
    return df.dropna()


def load_funding(path):
    f = pd.read_csv(path)
    tcol = [c for c in f.columns if "time" in c.lower()][0]
    rcol = [c for c in f.columns if "rate" in c.lower()][0]
    f = f[[tcol, rcol]].dropna()
    f.index = pd.to_datetime(ts_ms(f[tcol].astype(float)), unit="ms", utc=True)
    return f[rcol].astype(float).sort_index()


def rsi(c, n):
    d = c.diff()
    up = d.clip(lower=0).ewm(alpha=1 / n, adjust=False).mean()
    dn = (-d.clip(upper=0)).ewm(alpha=1 / n, adjust=False).mean()
    return 100 - 100 / (1 + up / dn.replace(0, np.nan))


def features(df, fund):
    c, h, l, o, v = df["c"], df["h"], df["l"], df["o"], df["v"]
    r1 = np.log(c).diff()
    F = pd.DataFrame(index=df.index)
    for n in [1, 4, 12, 24, 72, 168]:
        F[f"ret{n}"] = c / c.shift(n) - 1
    F["rsi14"] = rsi(c, 14)
    F["rsi56"] = rsi(c, 56)
    F["dist_ma24"] = c / c.rolling(24).mean() - 1
    F["dist_ma168"] = c / c.rolling(168).mean() - 1
    vol24, vol168 = r1.rolling(24).std(), r1.rolling(168).std()
    F["vol_ratio"] = vol24 / vol168
    F["vol_level"] = vol168
    F["volu_ratio"] = v.rolling(24).sum() / (v.rolling(168).sum() / 7)
    F["volu_1h"] = v / v.rolling(168).mean()
    for n in [24, 168]:
        hi, lo = h.rolling(n).max(), l.rolling(n).min()
        F[f"pos{n}"] = (c - lo) / (hi - lo)
    F["dd30d"] = c / h.rolling(720).max() - 1
    rng = (h - l).replace(0, np.nan)
    F["lower_wick"] = (np.minimum(o, c) - l) / rng
    F["upper_wick"] = (h - np.maximum(o, c)) / rng
    F["body"] = (c - o) / rng
    F["streak"] = np.sign(c.diff()).groupby((np.sign(c.diff()) != np.sign(c.diff()).shift()).cumsum()).cumsum()
    if fund is not None and len(fund):
        fr = fund.reindex(fund.index.union(df.index)).ffill().reindex(df.index)
        F["funding"] = fr
        F["funding24"] = fund.rolling("24h").sum().reindex(fund.index.union(df.index)).ffill().reindex(df.index)
    for n in HORIZONS:
        F[f"fwd{n}"] = c.shift(-n) / c - 1
    return F


log("cargando datos de", DATA)
frames = []
for p in sorted(glob.glob(os.path.join(DATA, "*.csv"))):
    sym = os.path.basename(p)[:-4]
    if sym.endswith("_funding"):
        continue
    df = load_coin(p)
    if len(df) < int(os.environ.get("MIN_HOURS", "1440")):
        log("  pocas velas", sym, len(df))
        continue
    fp = os.path.join(DATA, f"{sym}_funding.csv")
    F = features(df, load_funding(fp) if os.path.exists(fp) else None)
    F["sym"] = sym
    frames.append(F)
    log(f"  {sym}: {len(df)} h desde {df.index[0].date()}")
X = pd.concat(frames)
X.index.name = "t"
X = X.reset_index()

# Indicadores del mercado entero, a la misma hora.
btc = X[X["sym"] == "BTC"].set_index("t")
X = X.join(btc["ret24"].rename("btc_ret24"), on="t").join(btc["ret4"].rename("btc_ret4"), on="t")
X["rel24"] = X["ret24"] - X["btc_ret24"]
g = X.groupby("t")
X["rank24"] = g["ret24"].rank(pct=True)
X["breadth_down"] = g["ret24"].transform(lambda s: (s < -0.05).mean())
X["breadth_up"] = g["ret24"].transform(lambda s: (s > 0.05).mean())
if "funding" in X:
    X["funding_rank"] = g["funding"].rank(pct=True)
X["hour"] = (X["t"].dt.hour + 1) % 24  # hora en que se decide (cierre de la vela)
X["dow"] = X["t"].dt.dayofweek
for n in HORIZONS:
    X[f"mkt{n}"] = g[f"fwd{n}"].transform("mean")
X = X.replace([np.inf, -np.inf], np.nan)
log("filas", len(X), "monedas", X["sym"].nunique())

FEATS = [c for c in X.columns if c not in ("t", "sym") and not c.startswith("fwd") and not c.startswith("mkt") and c not in ("hour", "dow")]
tcode, tvals = pd.factorize(X["t"], sort=True)
tvals = pd.DatetimeIndex(tvals)
NT = len(tvals)
year = tvals.year.values
per = np.full(NT, -1)
for k, (a, b) in enumerate([SEARCH, VALID, LOCKED]):
    per[(tvals >= pd.Timestamp(a, tz="UTC")) & (tvals < pd.Timestamp(b, tz="UTC"))] = k
row_per = per[tcode]
FWD = {n: X[f"fwd{n}"].values for n in HORIZONS}
MKT = {n: X[f"mkt{n}"].values for n in HORIZONS}

# Condiciones: tramos de cada indicador, con los umbrales sacados SOLO del periodo de búsqueda.
conds = {}
in_search = row_per == 0
for f in FEATS:
    x = X[f].values
    s = x[in_search & ~np.isnan(x)]
    if len(s) < 1000 or np.unique(s).size < 20:
        continue
    q = np.quantile(s, [0.05, 0.1, 0.2, 0.8, 0.9, 0.95])
    conds[f"{f}≤p5"] = (x <= q[0], f, "low", f"{f}≤{q[0]:.4g}")
    conds[f"{f}≤p10"] = (x <= q[1], f, "low", f"{f}≤{q[1]:.4g}")
    conds[f"{f} p10-p20"] = ((x > q[1]) & (x <= q[2]), f, "low_adj", f"{q[1]:.4g}<{f}≤{q[2]:.4g}")
    conds[f"{f} p80-p90"] = ((x >= q[3]) & (x < q[4]), f, "high_adj", f"{q[3]:.4g}≤{f}<{q[4]:.4g}")
    conds[f"{f}≥p90"] = (x >= q[4], f, "high", f"{f}≥{q[4]:.4g}")
    conds[f"{f}≥p95"] = (x >= q[5], f, "high", f"{f}≥{q[5]:.4g}")
hour = X["hour"].values
dow = X["dow"].values
for hh in range(0, 24, 4):
    conds[f"hora {hh:02d}-{hh + 4:02d} UTC"] = ((hour >= hh) & (hour < hh + 4), "hour", "cal", f"hora UTC {hh}-{hh + 4}")
conds["fin de semana"] = (dow >= 5, "dow", "cal", "sábado o domingo")
log("condiciones", len(conds))


def stats(mask, n, side):
    """Por periodo: media por operación neta de costes (media de cada hora, así 10 monedas a la vez cuentan como
    una apuesta), t con muestras solapadas corregidas, nº de horas y de operaciones, años a favor, parte del mercado."""
    fw = FWD[n]
    ok = mask & ~np.isnan(fw)
    tc = tcode[ok]
    cnt = np.bincount(tc, minlength=NT)
    sm = np.bincount(tc, weights=fw[ok], minlength=NT)
    mk = np.bincount(tc, weights=MKT[n][ok], minlength=NT)
    has = cnt > 0
    hm = np.where(has, sm / np.maximum(cnt, 1), np.nan)
    hmk = np.where(has, mk / np.maximum(cnt, 1), np.nan)
    sign = 1 if side == "largo" else -1
    out = []
    for k in range(3):
        sel = has & (per == k)
        nh = int(sel.sum())
        if nh < 5:
            out.append(None)
            continue
        vals = sign * hm[sel] - COST
        m = float(vals.mean())
        sd = float(vals.std()) or 1e-9
        neff = max(1.0, nh / n)
        yrs = {}
        for y in np.unique(year[sel]):
            ys = sel & (year == y)
            if ys.sum() >= 5:
                yrs[int(y)] = round(float((sign * hm[ys] - COST).mean()) * 100, 3)
        out.append({
            "net": round(m * 100, 3),
            "t": round(m / sd * math.sqrt(neff), 2),
            "hours": nh,
            "trades": int(cnt[sel].sum()),
            "win": round(float((vals > 0).mean()) * 100, 1),
            "mkt": round(float(sign * np.nanmean(hmk[sel])) * 100, 3),
            "years": yrs,
        })
    return out


def judge_search(s):
    if not s or s["trades"] < MIN_ROWS or s["net"] <= 0.05 or s["t"] < 3:
        return False
    ys = list(s["years"].values())
    return len(ys) >= int(os.environ.get("MIN_YEARS", "2")) and sum(1 for v in ys if v > 0) >= math.ceil(0.75 * len(ys))


results = []
tests = 0


def try_idea(name, mask, kind, parts, adj=None):
    global tests
    for n in HORIZONS:
        fw = FWD[n]
        base = mask & in_search & ~np.isnan(fw)
        if base.sum() < MIN_ROWS:
            continue
        side = "largo" if np.nanmean(fw[base]) > 0 else "corto"
        tests += 1
        st = stats(mask, n, side)
        if not judge_search(st[0]):
            continue
        robust = True
        if adj is not None:
            sa = stats(adj, n, side)[0]
            robust = bool(sa and sa["net"] + COST * 100 > 0)  # el tramo de al lado, antes de costes, a favor
        if not robust:
            continue
        v, lk = st[1], st[2]
        valid_ok = bool(v and v["net"] > 0 and v["t"] >= 2)
        exam_ok = bool(valid_ok and lk and lk["net"] > 0 and lk["t"] >= 2)
        results.append({
            "idea": f"{'Corto' if side == 'corto' else 'Largo'} {n} h si {name}",
            "kind": kind, "conditions": parts, "side": side, "hours": n,
            "search": st[0], "valid": v, "locked": lk if valid_ok else None,
            "passed_valid": valid_ok, "passed_exam": exam_ok,
        })


ADJ = {"low": "low_adj", "high": "high_adj"}
by_feat = {}
for k, (m, f, b, txt) in conds.items():
    by_feat.setdefault(f, {})[b if b not in ("low", "high") else k] = m
log("probando ideas de un indicador")
for k, (m, f, b, txt) in conds.items():
    if b in ("low_adj", "high_adj"):
        continue
    adj = by_feat.get(f, {}).get(ADJ.get(b, ""), None)
    try_idea(txt, m, "simple", [txt], adj)
log("probadas", tests, "· candidatas", len(results))

log("probando parejas de indicadores")
pair_conds = [(k, v) for k, v in conds.items() if (k.endswith("≤p10") or k.endswith("≥p90") or v[2] == "cal")]
for i in range(len(pair_conds)):
    ki, (mi, fi, _, ti) = pair_conds[i]
    for j in range(i + 1, len(pair_conds)):
        kj, (mj, fj, _, tj) = pair_conds[j]
        if fi == fj:
            continue
        try_idea(f"{ti} y {tj}", mi & mj, "pareja", [ti, tj])
    if i % 10 == 0:
        log(f"  {i}/{len(pair_conds)} · probadas {tests} · candidatas {len(results)}")

passed_v = [r for r in results if r["passed_valid"]]
passed_e = [r for r in results if r["passed_exam"]]
passed_e.sort(key=lambda r: -(r["locked"]["net"] * min(r["locked"]["t"], 6)))
summary = {
    "generated": pd.Timestamp.now("UTC").isoformat(),
    "periods": {"search": SEARCH, "valid": VALID, "locked": LOCKED},
    "cost_pct": COST * 100,
    "coins": sorted(X["sym"].unique().tolist()),
    "tests": tests,
    "candidates": len(results),
    "passed_valid": len(passed_v),
    "passed_exam": len(passed_e),
    "results": passed_e + [r for r in results if r["passed_valid"] and not r["passed_exam"]] + [r for r in results if not r["passed_valid"]],
}
with open(OUT, "w") as fh:
    json.dump(summary, fh, ensure_ascii=False)
log(f"FIN · probadas {tests} · candidatas {len(results)} · pasan validación {len(passed_v)} · pasan examen {len(passed_e)}")
for r in passed_e[:25]:
    s, v, lk = r["search"], r["valid"], r["locked"]
    print(f"  {r['idea']}: búsqueda {s['net']:+.2f}% t{s['t']} · validación {v['net']:+.2f}% t{v['t']} · examen {lk['net']:+.2f}% t{lk['t']} ({lk['trades']} op, mercado {lk['mkt']:+.2f}%)")
