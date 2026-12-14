"""Tendencia del mercado (14/12/2026) para el laboratorio: la regla de momentum con más pruebas académicas.

Han, Kang y Ryu (2014–2023, costes realistas): estar comprado en el mercado cuando su subida de 28 días está en el
tercio más alto de su historia, y en liquidez si no, manteniendo 5 días. Aquí se calcula, para cada día d, con lo que se
sabía al empezarlo (cierres hasta el día anterior) y con el índice de ~35 monedas de Binance desde 2018:

  r28      subida del índice en 28 días
  r28_pct  dónde queda entre todas las subidas de 28 días anteriores (0 = la peor, 1 = la mejor); hace falta 1 año
  vol20    volatilidad diaria del índice en 20 días (para ajustar el tamaño)

Uso: python tendencia.py <carpeta con SYM.csv de velas diarias> <salida.json>
"""
import glob
import json
import os
import sys

import numpy as np
import pandas as pd

DATA, OUT = sys.argv[1], sys.argv[2]


def load(path):
    raw = pd.read_csv(path, header=None, usecols=[0, 4], names=["t", "c"])
    raw = raw[pd.to_numeric(raw["t"], errors="coerce").notna()].astype(float)
    t = raw["t"].astype("int64").values
    t = np.where(t > 10**14, t // 1000, t)
    s = pd.Series(raw["c"].values, index=pd.DatetimeIndex(pd.to_datetime(t, unit="ms")).floor("D"))
    return s[~s.index.duplicated()].sort_index()


C = {}
for f in sorted(glob.glob(os.path.join(DATA, "*.csv"))):
    s = load(f)
    if len(s) >= 200:
        C[os.path.basename(f)[:-4]] = s
C = pd.DataFrame(C).asfreq("D")
r = C / C.shift(1)
ok = r.notna().sum(axis=1) >= 5
ir = (r.mean(axis=1) - 1).where(ok).fillna(0)
I = (1 + ir).cumprod()
r28 = I / I.shift(28) - 1
vals = r28.values
pct = np.full(len(vals), np.nan)
for i in range(len(vals)):
    past = vals[:i]
    past = past[~np.isnan(past)]
    if len(past) >= 365 and not np.isnan(vals[i]):
        pct[i] = (past < vals[i]).mean()
vol20 = np.log1p(ir).rolling(20).std()
F = pd.DataFrame({"r28": r28, "r28_pct": pct, "vol20": vol20}, index=C.index).shift(1)  # lo sabido al empezar el día
out = {str(d.date()): {k: round(float(v), 6) for k, v in row.items() if pd.notna(v)} for d, row in F.iterrows()}
out = {k: v for k, v in out.items() if v}
json.dump(out, open(OUT, "w"), separators=(",", ":"))
print("días:", len(out), "primer r28_pct:", F["r28_pct"].first_valid_index())
print(F.tail(5).round(4).to_string())
