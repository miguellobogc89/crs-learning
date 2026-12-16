"""Nota del SEMÁFORO (16/12/2026): copia exacta de lib/trading/semaforo-score.ts para los estudios.

Cada mañana: día normal = media del movimiento absoluto del índice en los 60 días anteriores (lo ya sabido, mínimo 5);
estimación = −normal (Bajista), +normal (Alcista) o 0 (Lateral). Al terminar el día: error = |real − estimación|;
acierto si error ≤ día normal.

Uso como módulo: score(states, moves) con dos pandas.Series diarias alineadas:
- states: «flojo» | «lateral» | «fuerte» decidido al empezar cada día;
- moves: lo que se movió el índice ese día (cierre del día / cierre del anterior − 1).
"""
import numpy as np
import pandas as pd

WINDOW = 60
MIN_DAYS = 5


def score(states: pd.Series, moves: pd.Series) -> pd.DataFrame:
    # Lo que se sabe la mañana del día d: movimientos hasta d-1.
    normal = moves.abs().shift(1).rolling(WINDOW, min_periods=MIN_DAYS).mean()
    est = np.where(states == "flojo", -normal, np.where(states == "fuerte", normal, 0.0))
    est = pd.Series(est, index=states.index).where(normal.notna())
    err = (moves - est).abs()
    hit = (err <= normal).where(err.notna() & normal.notna())
    return pd.DataFrame({"state": states, "normal": normal, "est": est, "real": moves, "err": err, "hit": hit})


def summary(df: pd.DataFrame) -> dict:
    d = df.dropna(subset=["err"])
    return {"dias": int(len(d)), "dentro": round(float(d.hit.mean()) * 100, 1) if len(d) else None, "error_medio": round(float(d.err.mean()) * 100, 2) if len(d) else None}
