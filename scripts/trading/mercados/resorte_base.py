import pandas as pd, numpy as np
def load(n):
    x=pd.read_csv(f"/tmp/sp/{n}.csv",parse_dates=["Date"]).set_index("Date").Close.astype(float).dropna()
    return x[~x.index.duplicated()]
COST=0.001  # 0,05 % comisión + 0,05 % deslizamiento por lado
def sim(c, on, fin=0.0, lev=1.0, add_at=None):
    """on: decidido con el cierre de ayer; se cobra el movimiento de hoy. fin: coste anual de financiación (perpetuo)."""
    r=c.pct_change().fillna(0); on=on.shift(1).fillna(False).astype(bool)
    eq=1.0; out=[]; prev=False; mult=lev; gain=1.0
    for d in c.index:
        o=on[d]
        if o and not prev: eq*=1-COST*lev; mult=lev; gain=1.0
        if not o and prev: eq*=1-COST*mult
        if o:
            eq*=1+mult*r[d]-mult*fin/252; gain*=1+r[d]
            if add_at and mult==lev and gain-1>=add_at: mult=lev+1; eq*=1-COST
        prev=o; out.append(eq)
    return pd.Series(out,index=c.index)
def stats(s):
    yrs=(s.index[-1]-s.index[0]).days/365.25
    cagr=s.iloc[-1]**(1/yrs)-1; dd=(s/s.cummax()-1).min()
    return f"{cagr*100:5.1f}%/año caída {dd*100:5.0f}%"
PER=[("1995-2004","1995","2004"),("2005-2014","2005","2014"),("2015-2026","2015","2026")]
def report(name,c,on,**kw):
    cells=[]
    for lab,a,b in PER:
        cc=c.loc[a:b]
        if len(cc)<300: cells.append(" "*26); continue
        cells.append(stats(sim(cc,on.reindex(cc.index).fillna(False),**kw)))
    print(f"  {name:34s} | "+" | ".join(cells))
def rules(c):
    ma=lambda n:c.rolling(n).mean()
    ret7=c/c.shift(5)-1   # una semana bursátil = 5 sesiones
    fuerte=(c>ma(20))&(ret7>0)
    ataque=(c>ma(50))&(c>ma(200))&(c>c.shift(10))
    return {"siempre dentro":pd.Series(True,index=c.index),
            "TRAMOS (fuerte + ataque)":fuerte&ataque,
            "solo fuerte (MA20 + semana)":fuerte,
            "solo ataque (MA50/200)":ataque,
            "sobre MA200":c>ma(200),
            "fuerte con MA10":(c>ma(10))&(ret7>0)&ataque,
            "fuerte con MA50":(c>ma(50))&(ret7>0)&ataque}
if __name__=="__main__":
    print(" "*38+"| "+" | ".join(f"{p[0]:26s}" for p in PER))
    for n in ["sp500","nasdaq","dax","eurostoxx","nikkei","ibex","ftse"]:
        c=load(n); print(n.upper())
        for k,on in rules(c).items(): report(k,c,on)
