"""Posicionamiento del mercado (13/12/2026): cómo está colocada la gente en los futuros de Binance, día a día.

Lee el funding (cada 8 h, desde 2020) y las métricas de 5 min (interés abierto, proporción de cuentas en largo frente
a corto, la de los grandes traders y la de compras frente a ventas agresivas, desde finales de 2021) y saca, para cada
día d, lo que se sabía al empezarlo (datos hasta el día anterior):

  fund3      funding medio de las monedas en los 3 días anteriores (por 8 h, en tanto por uno)
  fund3_pct  dónde queda ese funding entre los de los 90 días anteriores (0 = el más bajo, 1 = el más alto)
  lsr_pct    lo mismo con la proporción de cuentas en largo/corto (bajo = mucha gente en corto)
  top_pct    lo mismo con la de los grandes traders
  tk3_pct    lo mismo con compras/ventas agresivas de 3 días (bajo = vende más gente a mercado)
  oi3        cambio del interés abierto total en 3 días
  oi3_pct    dónde queda ese cambio entre los de los 90 días anteriores

Uso: python posicion.py <carpeta con SYM_funding.csv y SYM_metrics.csv> <salida.json>
"""
import glob
import json
import os
import sys

import numpy as np
import pandas as pd

DATA, OUT = sys.argv[1], sys.argv[2]


def ts(x):
    n = pd.to_numeric(x, errors="coerce")
    if n.notna().all():
        x = n.astype("int64")
        x = np.where(x > 10**14, x // 1000, x)
        return pd.DatetimeIndex(pd.to_datetime(x, unit="ms")).as_unit("ns")
    return pd.DatetimeIndex(pd.to_datetime(x)).as_unit("ns")


def pct_rank(s, n=90):
    """Posición del valor de cada día entre los n anteriores (sin contarse a sí mismo)."""
    v = s.values
    out = np.full(len(v), np.nan)
    for i in range(len(v)):
        if np.isnan(v[i]):
            continue
        w = v[max(0, i - n):i]
        w = w[~np.isnan(w)]
        if len(w) >= 30:
            out[i] = (w < v[i]).mean()
    return pd.Series(out, index=s.index)


def main():
    F, LSR, TOP, TK, OI = {}, {}, {}, {}, {}
    for f in sorted(glob.glob(os.path.join(DATA, "*_funding.csv"))):
        s = os.path.basename(f)[: -len("_funding.csv")]
        d = pd.read_csv(f)
        tcol = [c for c in d.columns if "time" in c.lower()][0]
        rcol = [c for c in d.columns if "rate" in c.lower()][0]
        d = d[[tcol, rcol]].dropna()
        d = d[pd.to_numeric(d[tcol], errors="coerce").notna()]
        r = pd.Series(d[rcol].astype(float).values, index=ts(d[tcol])).sort_index()
        F[s] = r.groupby(np.asarray(r.index.floor("D"))).mean()
    for f in sorted(glob.glob(os.path.join(DATA, "*_metrics.csv"))):
        s = os.path.basename(f)[: -len("_metrics.csv")]
        d = pd.read_csv(f)
        if "create_time" not in d.columns or not len(d):
            continue
        d.index = ts(d["create_time"])
        d = d.sort_index()
        day = np.asarray(d.index.floor("D"))
        num = lambda c: pd.to_numeric(d[c], errors="coerce")  # noqa: E731
        LSR[s] = num("count_long_short_ratio").groupby(day).mean()
        TOP[s] = num("sum_toptrader_long_short_ratio").groupby(day).mean()
        TK[s] = num("sum_taker_long_short_vol_ratio").groupby(day).mean()
        OI[s] = num("sum_open_interest_value").groupby(day).last()
    print("funding:", len(F), "monedas; métricas:", len(LSR), "monedas", flush=True)
    fund = pd.DataFrame(F).mean(axis=1)
    idx = pd.date_range(fund.index.min(), pd.Timestamp.now("UTC").tz_localize(None).floor("D"), freq="D")
    fund = fund.reindex(idx)
    lsr = pd.DataFrame(LSR).reindex(idx).mean(axis=1) if LSR else pd.Series(np.nan, index=idx)
    top = pd.DataFrame(TOP).reindex(idx).mean(axis=1) if TOP else pd.Series(np.nan, index=idx)
    tk = pd.DataFrame(TK).reindex(idx).mean(axis=1) if TK else pd.Series(np.nan, index=idx)
    oi_df = pd.DataFrame(OI).reindex(idx)
    # Interés abierto total solo con las monedas que tienen dato en los dos días comparados.
    oi_df = oi_df.where(oi_df > 0)
    oi3 = (oi_df / oi_df.shift(3)).replace([np.inf, -np.inf], np.nan).mean(axis=1) - 1 if OI else pd.Series(np.nan, index=idx)
    fund3 = fund.rolling(3, min_periods=2).mean()
    tk3 = tk.rolling(3, min_periods=2).mean()
    feats = pd.DataFrame({
        "fund3": fund3,
        "fund3_pct": pct_rank(fund3),
        "lsr_pct": pct_rank(lsr),
        "top_pct": pct_rank(top),
        "tk3_pct": pct_rank(tk3),
        "oi3": oi3,
        "oi3_pct": pct_rank(oi3),
    })
    # Lo que se sabe al empezar el día d: datos hasta el día anterior.
    feats = feats.shift(1)
    out = {}
    for d, row in feats.iterrows():
        vals = {k: round(float(v), 6) for k, v in row.items() if pd.notna(v) and np.isfinite(v)}
        if vals:
            out[str(d.date())] = vals
    with open(OUT, "w") as fh:
        json.dump(out, fh, separators=(",", ":"))
    first = {k: str(feats[k].first_valid_index()) for k in feats.columns}
    print("primer día con dato:", first)
    print(feats.tail(10).round(4).to_string())


if __name__ == "__main__":
    main()
