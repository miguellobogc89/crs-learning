"""Semáforo con aprendizaje (13/12/2026): ¿se puede predecir mejor si la semana que viene el mercado sube?

Con los cierres diarios de ~30 monedas (archivo público de Binance, desde 2018) se construye el índice del mercado
(todas a partes iguales) y, para cada día, lo que se sabía al empezarlo: subidas y bajadas en 1-30 días, distancia a
sus medias, volatilidad, cuántas monedas están por encima de sus medias, dispersión, Bitcoin frente al resto, volumen y
presión compradora (volumen comprador agresivo). El modelo aprende «¿sube el índice en los próximos 7 días?».

Juez sin trampas (walk-forward): para predecir cada año solo se entrena con los años anteriores. Se compara con H v1,
H v2 y el «perfecto» con una medida sencilla de lo que gana un agente de cortos: cada día con cortos permitidos se
apunta lo que cayó el índice ese día (y resta lo que subió). No es CENTINELA, pero se mueve con él; lo que salga bien
aquí se confirma luego con CENTINELA en el laboratorio.

Uso: python semaforo_ml.py <carpeta con SYM.csv de velas diarias> <salida.json>
"""
import glob
import json
import math
import os
import sys

import numpy as np
import pandas as pd

DATA, OUT = sys.argv[1], sys.argv[2]
YEARS = list(range(2021, 2027))


def ts_ms(x):
    x = x.astype("int64")
    return np.where(x > 10**14, x // 1000, x)


def load(path):
    raw = pd.read_csv(path, header=None, usecols=[0, 4, 7, 10], names=["t", "c", "qv", "tbq"])
    raw = raw[pd.to_numeric(raw["t"], errors="coerce").notna()].astype(float)
    raw["t"] = ts_ms(raw["t"])
    raw = raw.drop_duplicates("t").sort_values("t")
    raw.index = pd.DatetimeIndex(pd.to_datetime(raw["t"], unit="ms")).floor("D")
    return raw[["c", "qv", "tbq"]]


def build():
    C, QV, TB = {}, {}, {}
    for f in sorted(glob.glob(os.path.join(DATA, "*.csv"))):
        s = os.path.basename(f)[:-4]
        d = load(f)
        if len(d) < 200:
            continue
        C[s], QV[s], TB[s] = d["c"], d["qv"], d["tbq"]
    C, QV, TB = pd.DataFrame(C), pd.DataFrame(QV), pd.DataFrame(TB)
    C = C.asfreq("D")
    QV, TB = QV.reindex(C.index), TB.reindex(C.index)
    r = C / C.shift(1)
    ok = r.notna().sum(axis=1) >= 5
    ir = (r.mean(axis=1) - 1).where(ok).fillna(0)  # cambio diario del índice (cierre a cierre)
    I = (1 + ir).cumprod()
    lr = np.log1p(ir)
    F = pd.DataFrame(index=C.index)
    for n in [1, 3, 7, 14, 30]:
        F[f"r{n}"] = I / I.shift(n) - 1
    for n in [10, 20, 50, 100]:
        F[f"ma{n}"] = I / I.rolling(n).mean() - 1
    F["vol20"] = lr.rolling(20).std()
    F["volr"] = lr.rolling(7).std() / lr.rolling(60).std()
    F["dd30"] = I / I.rolling(30).max() - 1
    F["up30"] = I / I.rolling(30).min() - 1
    F["dd90"] = I / I.rolling(90).max() - 1
    F["br_ma20"] = (C > C.rolling(20).mean()).where(C.notna()).mean(axis=1)
    F["br_ma50"] = (C > C.rolling(50).mean()).where(C.notna()).mean(axis=1)
    F["br_up1"] = (r > 1).where(r.notna()).mean(axis=1)
    F["br_up7"] = (C / C.shift(7) > 1).where(C.notna()).mean(axis=1)
    F["disp7"] = (C / C.shift(7)).std(axis=1)
    if "BTC" in C:
        b = C["BTC"]
        F["btc_r7"] = b / b.shift(7) - 1
        F["btc_ma50"] = b / b.rolling(50).mean() - 1
        F["btc_vs_ix30"] = (b / b.shift(30)) / (I / I.shift(30)) - 1
    q = QV.sum(axis=1, min_count=1)
    F["volu"] = q.rolling(7).mean() / q.rolling(60).mean() - 1
    tb = TB.sum(axis=1, min_count=1) / q
    F["buy7"] = tb.rolling(7).mean() - tb.rolling(60).mean()
    # Lo que se sabe al empezar el día d: todo lo de hasta el día anterior.
    X = F.shift(1).astype(float)
    # Objetivo: ¿sube el índice del día d al d+6 (7 días desde la apertura de hoy)?
    fwd = I.shift(-6) / I.shift(1) - 1
    # Medida del agente de cortos: lo que cae el índice hoy.
    short_pnl = -ir
    # H v1 y v2 como en la app.
    ma20prev = I.shift(2).rolling(20).mean()
    h1 = (I.shift(1) < ma20prev) & (ir.shift(1) < 0.02)
    sd = lambda n: lr.shift(2).rolling(n).std()  # noqa: E731  (sin contar ayer, como en el laboratorio)
    h2 = h1 & ~((sd(7) / sd(60)) >= 1.5)
    # Perfecto: etiqueta centrada ±7 días como en el laboratorio (índice a la apertura).
    op = I.shift(1)
    lab = (op.shift(-7) / op.shift(7) - 1)
    perfect = ~(lab >= 0.05)
    return X, fwd, short_pnl, h1, h2, perfect, ok, I


def fit_logit(X, y, l2=1.0, iters=400, lr=0.1):
    w = np.zeros(X.shape[1])
    b = 0.0
    n = len(y)
    for _ in range(iters):
        z = X @ w + b
        p = 1 / (1 + np.exp(-z))
        g = p - y
        w -= lr * (X.T @ g / n + l2 * w / n)
        b -= lr * g.mean()
    return w, b


def evaluate(name, allow, pnl, years):
    out = {"nombre": name, "anos": {}}
    for y in years:
        m = (pnl.index.year == y) & allow.reindex(pnl.index).fillna(False).astype(bool)
        out["anos"][y] = round(float(pnl[m].sum()) * 100, 1)
        out.setdefault("dias_pct", {})[y] = round(float(m.sum()) / max(1, int((pnl.index.year == y).sum())) * 100)
    v = list(out["anos"].values())
    out["media"] = round(float(np.mean(v)), 1)
    out["positivos"] = sum(1 for x in v if x > 0)
    return out


def main():
    X, fwd, pnl, h1, h2, perfect, ok, I = build()
    cols = list(X.columns)
    valid = X.notna().all(axis=1) & ok
    res = {"rasgos": cols, "dias": int(valid.sum()), "desde": str(X.index[valid.values.argmax()].date())}
    pnl = pnl[(pnl.index.year >= YEARS[0])]
    rows = [
        evaluate("Siempre cortos", pd.Series(True, index=pnl.index), pnl, YEARS),
        evaluate("H v1", h1, pnl, YEARS),
        evaluate("H v2", h2, pnl, YEARS),
        evaluate("Perfecto (a toro pasado)", perfect, pnl, YEARS),
    ]
    probs = pd.Series(np.nan, index=X.index)
    coefs = {}
    for y in YEARS:
        tr = valid & (X.index < pd.Timestamp(f"{y}-01-01")) & fwd.notna()
        # Sin mirar la semana que se solapa con el año a predecir.
        tr &= X.index < pd.Timestamp(f"{y}-01-01") - pd.Timedelta(days=7)
        te = valid & (X.index.year == y)
        Xt = X[tr].values
        mu, sdv = Xt.mean(0), Xt.std(0) + 1e-9
        w, b = fit_logit((Xt - mu) / sdv, (fwd[tr] > 0).astype(float).values)
        probs[te] = 1 / (1 + np.exp(-(((X[te].values - mu) / sdv) @ w + b)))
        coefs[y] = {"w": dict(zip(cols, np.round(w, 3).tolist())), "b": round(b, 3), "mu": dict(zip(cols, mu.tolist())), "sd": dict(zip(cols, sdv.tolist())), "dias_entreno": int(tr.sum())}
    # Árboles (gradient boosting) como referencia: si ganan mucho a la regresión, merece la pena algo más complejo.
    try:
        from sklearn.ensemble import HistGradientBoostingClassifier

        gb = pd.Series(np.nan, index=X.index)
        for y in YEARS:
            tr = valid & (X.index < pd.Timestamp(f"{y}-01-01") - pd.Timedelta(days=7)) & fwd.notna()
            te = valid & (X.index.year == y)
            clf = HistGradientBoostingClassifier(max_depth=3, learning_rate=0.05, max_iter=200, l2_regularization=1.0, random_state=0)
            clf.fit(X[tr].values, (fwd[tr] > 0).astype(int).values)
            gb[te] = clf.predict_proba(X[te].values)[:, 1]
        for th in [0.45, 0.5, 0.55]:
            rows.append(evaluate(f"Árboles: cortos si P(sube) < {th}", gb < th, pnl, YEARS))
            rows.append(evaluate(f"Árboles y H v2: cortos si H v2 y P(sube) < {th}", (gb < th) & h2, pnl, YEARS))
        m2 = gb.notna() & fwd.notna()
        res["acierto_arboles_pct"] = round(float(((gb[m2] >= 0.5) == (fwd[m2] > 0)).mean()) * 100, 1)
    except ImportError:
        pass
    for th in [0.4, 0.45, 0.5, 0.55, 0.6]:
        rows.append(evaluate(f"Modelo: cortos si P(sube) < {th}", probs < th, pnl, YEARS))
        rows.append(evaluate(f"Modelo y H v2: cortos si H v2 y P(sube) < {th}", (probs < th) & h2, pnl, YEARS))
    # Acierto del modelo en lo que predice (sube / no sube en 7 días).
    m = probs.notna() & fwd.notna()
    res["acierto_modelo_pct"] = round(float(((probs[m] >= 0.5) == (fwd[m] > 0)).mean()) * 100, 1)
    res["acierto_base_pct"] = round(float((fwd[m] > 0).mean()) * 100, 1)
    res["resultados"] = rows
    res["modelo_por_ano"] = coefs
    # Probabilidades de los últimos días (para comparar con lo que dice hoy la app).
    res["probs"] = {str(k.date()): round(float(v), 3) for k, v in probs.dropna().items()}
    res["ultimos"] = {str(k.date()): round(float(v), 3) for k, v in probs.dropna().tail(14).items()}
    with open(OUT, "w") as fh:
        json.dump(res, fh, ensure_ascii=False, indent=1, default=str)
    for r in rows:
        print(f"{r['nombre']:<55} media {r['media']:>7} %  positivos {r['positivos']}/6  {r['anos']}")
    print("acierto", res["acierto_modelo_pct"], "base", res["acierto_base_pct"])


if __name__ == "__main__":
    main()
