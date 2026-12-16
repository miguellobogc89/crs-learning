"""Nota del SEMÁFORO en 6 años (16/12/2026): H v1, H v2 y H v3 medidos con la regla de semaforo_score.py, y como
referencia «siempre Lateral» (no apostar nunca) y «siempre Bajista».

Datos: velas de 1 hora de Binance (rama datos-1h: SYM.csv.gz y SYM_f.csv.gz con el funding). Índice = todas las
monedas a partes iguales, como en la app.
Uso: python semaforo_nota.py <carpeta datos>
"""
import glob
import os
import sys

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.dirname(__file__))
from semaforo_score import score, summary  # noqa: E402

D = sys.argv[1]


def ms(t):
    t = pd.to_numeric(t, errors="coerce")
    return pd.to_datetime(np.where(t > 10**14, t // 1000, t).astype("int64"), unit="ms")


C, F = {}, {}
for f in sorted(glob.glob(f"{D}/*.csv.gz")):
    s = os.path.basename(f).replace(".csv.gz", "")
    if s.endswith("_f"):
        x = pd.read_csv(f, header=None, names=["t", "r"]).dropna()
        x.index = ms(x.t)
        F[s[:-2]] = x.r.astype(float).resample("D").mean()
    else:
        x = pd.read_csv(f, header=None, usecols=[0, 4], names=["t", "c"])
        x = x[pd.to_numeric(x.t, errors="coerce").notna()]
        x.index = ms(x.t)
        x = x[~x.index.duplicated()]
        C[s] = x.c.astype(float).resample("D").last()
C = pd.DataFrame(C).asfreq("D")
FU = pd.DataFrame(F).reindex(C.index)
r = C / C.shift(1)
ok = r.notna().sum(axis=1) >= 5
move = (r.mean(axis=1) - 1).where(ok).fillna(0)
I = (1 + move).cumprod()
lr = np.log1p(move)
P = I.shift(1)
ma20 = I.rolling(20).mean().shift(1)
ret1 = move.shift(1)
ret7 = P / P.shift(7) - 1
volr = (lr.rolling(7).std() / lr.rolling(60).std()).shift(1)
fund3 = FU.mean(axis=1).rolling(3).mean().shift(1)
bull = (P > ma20) & (ret7 > 0)
v1 = (P < ma20) & (ret1 < 0.02)
v2 = v1 & ~(volr >= 1.5)
v3 = v2 & ~(fund3 < 0)


def states(bear):
    s = pd.Series("lateral", index=I.index)
    s[bull] = "fuerte"
    s[bear] = "flojo"
    return s


variants = {
    "H v1": states(v1),
    "H v2": states(v2),
    "H v3 (actual)": states(v3),
    "siempre Lateral": pd.Series("lateral", index=I.index),
    "siempre Bajista": pd.Series("flojo", index=I.index),
}
for name, st in variants.items():
    df = score(st, move)["2021-01-01":"2026-12-15"]
    line = [f"{name:16s} total {summary(df)}"]
    for y, g in df.groupby(df.index.year):
        s = summary(g)
        line.append(f"{y}:{s['dentro']:.0f}%/{s['error_medio']:.2f}")
    print("  ".join(line))
    if name == "H v3 (actual)":
        for k in ["flojo", "lateral", "fuerte"]:
            print("     ", k, summary(df[df.state == k]))
