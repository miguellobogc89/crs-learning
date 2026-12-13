"""Minero intradía (13/12/2026): ¿funcionan los niveles de los traders con velas pequeñas?

Con velas de 5 y 15 minutos (archivo público de Binance, con el volumen comprador agresivo de cada vela) calcula los
niveles que usan los traders y prueba entradas y salidas concretas en ellos, pagando el coste real:

  Niveles: máximo y mínimo de ayer, máximo y mínimo de la semana, perfil de volumen de ayer (POC, VAH y VAL: el
  precio con más volumen y los bordes del 70 % del volumen), VWAP del día y el último máximo y mínimo de oscilación
  de 1 h (soporte/resistencia de estructura).

  Entradas en cada nivel, a la apertura de la vela siguiente:
    · toque  — llega al nivel desde un lado y la vela cierra sin cruzarlo (rebote: soporte que aguanta).
    · barrido — lo atraviesa más de un 0,2 % y la vela cierra de vuelta (caza de stops y giro).
    · ruptura — cierra al otro lado del nivel (rompe y sigue).
  Filtros: ninguno · delta (en la vela mandan los compradores agresivos para largos, los vendedores para cortos) ·
  volumen (más de 1,5 veces la media de 20 velas) · los dos.
  Salida: stop bajo/sobre la vela de la señal (mínimo 0,3 %), objetivo a 1, 2 o 3 veces el riesgo, o cierre a las 12 h.
  Semáforo: todas, o con el SEMÁFORO H v2 (cortos solo en mercado flojo, largos solo fuera de él).

El juez es el de mine.py: búsqueda (2020 → mitad de 2023), validación (→ 2025) y examen bajo llave (→ hoy). La
estadística se calcula por días (todas las monedas juntas), no por operación, porque las monedas se mueven a la vez.

Uso: python intraday.py <carpeta con SYM.csv de velas de 5 m> <salida.json>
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
# Coste de ida y vuelta: en Kraken (comisión taker + deslizamiento medido en real) y en un exchange barato con
# órdenes limitadas (maker 0,02 % por lado + algo de deslizamiento). El juez usa el de Kraken.
COST_KRAKEN = float(os.environ.get("COST", "0.0028"))
COST_CHEAP = float(os.environ.get("COST_CHEAP", "0.0008"))
TFS = [int(x) for x in os.environ.get("TFS", "5,15").split(",")]
HOLD_H = 12
RS = [1, 2, 3]
T0 = time.time()


def log(*a):
    print(f"[{time.time() - T0:6.0f}s]", *a, flush=True)


def ts_ms(x):
    x = x.astype("int64")
    return np.where(x > 10**14, x // 1000, x)  # desde 2025 el archivo da microsegundos


def load(path):
    raw = pd.read_csv(path, header=None, usecols=[0, 1, 2, 3, 4, 5, 9], names=["t", "o", "h", "l", "c", "v", "tb"])
    raw = raw[pd.to_numeric(raw["t"], errors="coerce").notna()].astype(float)
    raw["t"] = ts_ms(raw["t"])
    raw = raw.drop_duplicates("t").sort_values("t")
    raw.index = pd.DatetimeIndex(pd.to_datetime(raw["t"], unit="ms"))
    return raw[["o", "h", "l", "c", "v", "tb"]]


def resample(df, m):
    if m == 5:
        return df
    return df.resample(f"{m}min").agg({"o": "first", "h": "max", "l": "min", "c": "last", "v": "sum", "tb": "sum"}).dropna()


# ── Semáforo H v2 con todas las monedas ──────────────────────────────────────────────────────────────────────────
def semaforo(closes):
    """closes: DataFrame día × moneda (cierre diario). Devuelve Series día → True si «flojo» (cortos permitidos)."""
    r = closes / closes.shift(1)
    ok = r.notna().sum(axis=1) >= 5
    idx = r.mean(axis=1).where(ok).fillna(1).cumprod()
    out = {}
    days = list(idx.index)
    L = idx.to_dict()
    for i, d in enumerate(days):
        if i < 63:
            continue
        g = lambda k: L.get(days[i - k])  # noqa: E731  cierre del día d−k
        last = g(1)
        ma = np.mean([g(k) for k in range(2, 22)])
        ret1 = last / g(2) - 1

        def sd(n):
            xs = [math.log(g(k + 1) / g(k + 2)) for k in range(1, n + 1)]
            return float(np.std(xs))

        s60 = sd(60)
        vr = sd(7) / s60 if s60 > 0 else 0
        out[d] = bool(last < ma and ret1 < 0.02 and vr < 1.5)
    return pd.Series(out)


# ── Niveles ──────────────────────────────────────────────────────────────────────────────────────────────────────
def profile(df):
    """Perfil de volumen de cada día: POC, VAH, VAL (por el precio típico de cada vela, 40 tramos)."""
    tp = ((df["h"] + df["l"] + df["c"]) / 3).values
    v = df["v"].values
    day = df.index.floor("D").values
    poc, vah, val, keys = [], [], [], []
    starts = np.flatnonzero(np.r_[True, day[1:] != day[:-1]])
    ends = np.r_[starts[1:], len(day)]
    for a, b in zip(starts, ends):
        x, w = tp[a:b], v[a:b]
        lo, hi = x.min(), x.max()
        if not hi > lo or w.sum() <= 0:
            continue
        bins = np.linspace(lo, hi, 41)
        ix = np.clip(np.searchsorted(bins, x, side="right") - 1, 0, 39)
        vol = np.bincount(ix, weights=w, minlength=40)
        p = int(vol.argmax())
        lo_i, hi_i, acc, tot = p, p, vol[p], vol.sum()
        while acc < 0.7 * tot:
            up = vol[hi_i + 1] if hi_i + 1 < 40 else -1
            dn = vol[lo_i - 1] if lo_i - 1 >= 0 else -1
            if up >= dn:
                hi_i += 1
                acc += vol[hi_i]
            else:
                lo_i -= 1
                acc += vol[lo_i]
        keys.append(day[a])
        poc.append((bins[p] + bins[p + 1]) / 2)
        vah.append(bins[hi_i + 1])
        val.append(bins[lo_i])
    k = pd.DatetimeIndex(keys)
    return pd.DataFrame({"poc": poc, "vah": vah, "val": val}, index=k)


def levels(df):
    day = df.index.floor("D")
    prev_day = day - pd.Timedelta(days=1)
    L = {}
    prof = profile(df)
    for k in ["poc", "vah", "val"]:
        L[k] = prof[k].reindex(prev_day).values
    daily = df.resample("D").agg({"h": "max", "l": "min"})
    L["max_ayer"] = daily["h"].reindex(prev_day).values
    L["min_ayer"] = daily["l"].reindex(prev_day).values
    L["max_semana"] = daily["h"].rolling(7).max().reindex(prev_day).values
    L["min_semana"] = daily["l"].rolling(7).min().reindex(prev_day).values
    tp = (df["h"] + df["l"] + df["c"]) / 3
    pv = (tp * df["v"]).groupby(day).cumsum()
    vv = df["v"].groupby(day).cumsum()
    L["vwap"] = (pv / vv.replace(0, np.nan)).groupby(day).shift(1).values  # el de la vela anterior
    h1 = df.resample("1h").agg({"h": "max", "l": "min"}).dropna()
    ph = h1["h"].where(h1["h"] == h1["h"].rolling(11, center=True).max()).shift(6).ffill()
    pl = h1["l"].where(h1["l"] == h1["l"].rolling(11, center=True).min()).shift(6).ffill()
    L["resistencia_1h"] = ph.reindex(df.index, method="ffill").values
    L["soporte_1h"] = pl.reindex(df.index, method="ffill").values
    return L


# ── Señales y resultado de cada operación ───────────────────────────────────────────────────────────────────────
def outcomes(o, h, l, c, idx, side, stop_ref, hold):
    """Para señales en idx (cierre de la vela idx), entra a la apertura de idx+1. Devuelve entrada, salida (índice de
    vela) y resultado bruto para cada objetivo R. Si en la misma vela toca stop y objetivo, cuenta el stop."""
    n = len(o)
    idx = idx[idx + 1 + hold < n]
    if not len(idx):
        return idx, {}
    e = o[idx + 1]
    if side > 0:
        stop = np.minimum(stop_ref[idx] * 0.999, e * 0.997)
        risk = (e - stop) / e
    else:
        stop = np.maximum(stop_ref[idx] * 1.001, e * 1.003)
        risk = (stop - e) / e
    keep = (risk > 0) & (risk <= 0.05)
    idx, e, stop, risk = idx[keep], e[keep], stop[keep], risk[keep]
    if not len(idx):
        return idx, {}
    win = idx[:, None] + 1 + np.arange(hold)[None, :]
    HW, LW = h[win], l[win]
    hitS = (LW <= stop[:, None]) if side > 0 else (HW >= stop[:, None])
    fS = np.where(hitS.any(1), hitS.argmax(1), hold)
    res = {}
    for R in RS:
        tgt = e * (1 + side * R * risk)
        hitT = (HW >= tgt[:, None]) if side > 0 else (LW <= tgt[:, None])
        fT = np.where(hitT.any(1), hitT.argmax(1), hold)
        last = c[idx + hold]
        g = np.where(fS <= fT, np.where(fS < hold, -risk, side * (last / e - 1)), np.where(fT < hold, R * risk, side * (last / e - 1)))
        ex = np.minimum(np.minimum(fS, fT), hold - 1) + idx + 1
        res[R] = (g, ex)
    return idx, res


def signals(df, L, tf):
    o, h, l, c, v = (df[k].values for k in "ohlcv")
    delta = 2 * df["tb"].values - v
    pc = np.r_[np.nan, c[:-1]]
    vavg = pd.Series(v).rolling(20).mean().shift(1).values
    volok = v > 1.5 * vavg
    hold = HOLD_H * 60 // tf
    cool = 60 // tf  # una señal por nivel y tipo cada hora como mucho (las seguidas son la misma)
    out = []
    with np.errstate(invalid="ignore"):
        for name, lv in L.items():
            for side in (1, -1):
                if side > 0:
                    kinds = {
                        "toque": (pc > lv) & (l <= lv * 1.0005) & (c > lv),
                        "barrido": (pc > lv) & (l <= lv * 0.998) & (c > lv),
                        "ruptura": (pc < lv) & (c > lv * 1.001),
                    }
                    dok = delta > 0
                else:
                    kinds = {
                        "toque": (pc < lv) & (h >= lv * 0.9995) & (c < lv),
                        "barrido": (pc < lv) & (h >= lv * 1.002) & (c < lv),
                        "ruptura": (pc > lv) & (c < lv * 0.999),
                    }
                    dok = delta < 0
                stop_ref = l if side > 0 else h
                for kind, m in kinds.items():
                    for filt, fm in (("sin filtro", m), ("delta", m & dok), ("volumen", m & volok), ("delta+volumen", m & dok & volok)):
                        idx = np.flatnonzero(fm)
                        if len(idx) > 1:
                            idx = idx[np.r_[True, np.diff(idx) > cool]]
                        idx, res = outcomes(o, h, l, c, idx, side, stop_ref, hold)
                        if not len(idx):
                            continue
                        out.append(((tf, name, kind, filt, side), df.index.values[idx + 1], {R: g.astype(np.float32) for R, (g, ex) in res.items()}))
    return out


# ── Juez ─────────────────────────────────────────────────────────────────────────────────────────────────────────
def stats(t, g, cost, ncoins, lo, hi):
    m = (t >= np.datetime64(lo)) & (t < np.datetime64(hi))
    t, net = t[m], g[m] - cost
    if len(net) < 2:
        return None
    day = t.astype("datetime64[D]")
    s = pd.Series(net / ncoins).groupby(day).sum()
    full = pd.Series(0.0, index=pd.date_range(lo, min(pd.Timestamp(hi), pd.Timestamp(day.max())), freq="D"))
    full.update(s)
    tt = full.mean() / (full.std() / math.sqrt(len(full))) if full.std() > 0 else 0
    yrs = pd.Series(net / ncoins).groupby(pd.DatetimeIndex(t).year).sum()
    years = len(full) / 365
    return {
        "n": int(len(net)),
        "net_op_pct": round(float(net.mean()) * 100, 3),
        "bruto_op_pct": round(float(g[m].mean()) * 100, 3),
        "acierto_pct": round(float((net > 0).mean()) * 100, 1),
        "anual_pct": round(float(full.sum()) / max(years, 1e-9) * 100, 1),
        "t": round(float(tt), 2),
        "anos": {int(k): round(float(v) * 100, 1) for k, v in yrs.items()},
    }


def main():
    files = sorted(f for f in glob.glob(os.path.join(DATA, "*.csv")))
    syms = [os.path.basename(f)[:-4] for f in files]
    log("monedas:", " ".join(syms))
    # Semáforo con los cierres diarios de todas.
    closes = {}
    for s, f in zip(syms, files):
        d = load(f)
        if len(d) > 1000:
            closes[s] = d["c"].resample("D").last()
    flojo = semaforo(pd.DataFrame(closes))
    log("semáforo: días flojos", int(flojo.sum()), "de", len(flojo))
    ncoins = len(closes)
    trades = {}  # idea → listas de (tiempo de entrada, bruto)
    for s, f in zip(syms, files):
        if s not in closes:
            continue
        base = load(f)
        for tf in TFS:
            df = resample(base, tf)
            L = levels(df)
            for key, t, gs in signals(df, L, tf):
                d = trades.setdefault(key, ([], {R: [] for R in RS}))
                d[0].append(t)
                for R in RS:
                    d[1][R].append(gs[R])
        log(s, "hecho; ideas", len(trades))
    fl = flojo.copy()
    fl.index = pd.DatetimeIndex(fl.index)
    ideas = []
    for key in list(trades):
        ts, gs = trades.pop(key)
        t = np.concatenate(ts)
        o = np.argsort(t, kind="stable")
        t = t[o]
        tf, name, kind, filt, side = key
        isflojo = fl.reindex(pd.DatetimeIndex(t).floor("D")).fillna(False).values.astype(bool)
        gate_m = isflojo if side < 0 else ~isflojo
        for R in RS:
            g = np.concatenate(gs[R])[o].astype(np.float64)
            for gate, tt, gg in (("todas", t, g), ("semáforo", t[gate_m], g[gate_m])):
                ideas.append({"tf": tf, "nivel": name, "tipo": kind, "filtro": filt, "R": R, "lado": "largo" if side > 0 else "corto", "semaforo": gate, "_t": tt, "_g": gg})
    log("ideas probadas:", len(ideas))
    for it in ideas:
        it["busqueda"] = stats(it["_t"], it["_g"], COST_KRAKEN, ncoins, *SEARCH)
        it["busqueda_barato"] = stats(it["_t"], it["_g"], COST_CHEAP, ncoins, *SEARCH)
    byk = {(i["tf"], i["nivel"], i["tipo"], i["filtro"], i["lado"], i["semaforo"], i["R"]): i for i in ideas}

    def passes_search(i, key="busqueda"):
        b = i[key]
        if not b or b["n"] < 100 or b["net_op_pct"] <= 0 or b["t"] < 2.5:
            return False
        pos = sum(1 for v in b["anos"].values() if v > 0)
        if pos * 2 <= len(b["anos"]):
            return False
        # Que no dependa de un número: el objetivo de al lado también gana.
        k = (i["tf"], i["nivel"], i["tipo"], i["filtro"], i["lado"], i["semaforo"])
        nb = [byk.get(k + (r,)) for r in (i["R"] - 1, i["R"] + 1)]
        return any(x and x[key] and x[key]["net_op_pct"] > 0 for x in nb)

    result = {"monedas": ncoins, "ideas_probadas": len(ideas), "periodos": {"busqueda": SEARCH, "validacion": VALID, "examen": LOCKED}, "costes": {"kraken": COST_KRAKEN, "barato": COST_CHEAP}}
    for label, key, cost in (("kraken", "busqueda", COST_KRAKEN), ("barato", "busqueda_barato", COST_CHEAP)):
        cands = [i for i in ideas if passes_search(i, key)]
        for i in cands:
            i[f"validacion_{label}"] = stats(i["_t"], i["_g"], cost, ncoins, *VALID)
        ok = [i for i in cands if i[f"validacion_{label}"] and i[f"validacion_{label}"]["net_op_pct"] > 0 and i[f"validacion_{label}"]["t"] >= 2]
        for i in ok:
            i[f"examen_{label}"] = stats(i["_t"], i["_g"], cost, ncoins, *LOCKED)
            i[f"total_{label}"] = stats(i["_t"], i["_g"], cost, ncoins, "2000-01-01", "2100-01-01")
        clean = lambda i: {k: v for k, v in i.items() if not k.startswith("_")}  # noqa: E731
        result[f"candidatas_{label}"] = len(cands)
        result[f"pasan_validacion_{label}"] = [clean(i) for i in sorted(ok, key=lambda i: -i[key]["t"])][:60]
        log(label, "candidatas", len(cands), "pasan validación", len(ok))
    # Qué niveles tienen ventaja (antes de costes): media bruta por operación en todo el periodo, sin filtro, R=2.
    tier = []
    for i in ideas:
        if i["filtro"] == "sin filtro" and i["R"] == 2 and i["semaforo"] == "todas" and len(i["_g"]):
            tier.append({"tf": i["tf"], "nivel": i["nivel"], "tipo": i["tipo"], "lado": i["lado"], "n": int(len(i["_g"])), "bruto_op_pct": round(float(i["_g"].mean()) * 100, 3)})
    result["ventaja_bruta_por_nivel"] = sorted(tier, key=lambda x: -x["bruto_op_pct"])
    top = sorted((i for i in ideas if i["busqueda"]), key=lambda i: -i["busqueda"]["bruto_op_pct"])[:40]
    result["mejor_bruto_busqueda"] = [{k: v for k, v in i.items() if not k.startswith("_") and k in ("tf", "nivel", "tipo", "filtro", "R", "lado", "semaforo", "busqueda", "busqueda_barato")} for i in top]
    with open(OUT, "w") as fh:
        json.dump(result, fh, ensure_ascii=False, indent=1, default=str)
    log("listo")


if __name__ == "__main__":
    main()
