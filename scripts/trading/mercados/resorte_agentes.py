from resorte_base import load, PER
import pandas as pd, numpy as np
COST=0.001
def run(c, e, fin=0.05, gold=None):
    """e: exposición decidida con el cierre de ayer (0 = fuera, 1 = todo, 2 = x2...). fin: coste anual de lo prestado.
    gold: si se da, lo que no está invertido (1-e cuando e<1) va al oro."""
    r=c.pct_change().fillna(0); e=e.shift(1).fillna(0).clip(0,4)
    turn=e.diff().abs().fillna(e)
    g=gold.pct_change().reindex(c.index).fillna(0) if gold is not None else 0
    daily=e*r - fin*(e-1).clip(lower=0)/252 - COST*turn + ((1-e).clip(lower=0)*g if gold is not None else 0)
    return (1+daily).cumprod()
def st(s):
    yrs=(s.index[-1]-s.index[0]).days/365.25; return (s.iloc[-1]**(1/yrs)-1)*100, (s/s.cummax()-1).min()*100
def rep(name,c,e,**kw):
    cells=[]; tot=[]
    for lab,a,b in PER:
        cc=c.loc[a:b]
        if len(cc)<300: cells.append(" "*20); continue
        cg,dd=st(run(cc,e.reindex(cc.index).fillna(0),**{k:(v.loc[a:b] if isinstance(v,pd.Series) else v) for k,v in kw.items()}))
        cells.append(f"{cg:5.1f}% ({dd:4.0f}%)")
    print(f"  {name:44s} | "+" | ".join(cells))
def agents(c):
    ma=lambda n:c.rolling(n).mean(); lr=np.log(c).diff()
    vol=lr.rolling(20).std()*np.sqrt(252)
    A={}
    A["comprar y aguantar x1"]=pd.Series(1.0,index=c.index)
    A["comprar y aguantar x2"]=pd.Series(2.0,index=c.index)
    for n in [100,150,200,250]:
        A[f"x2 sobre MA{n}, fuera debajo"]=((c>ma(n))*2.0)
    A["x1 sobre MA200, fuera debajo"]=((c>ma(200))*1.0)
    for t in [0.12,0.15,0.20]:
        A[f"volatilidad objetivo {int(t*100)} % (máx x2)"]=(t/vol).clip(0,2)
    A["vol. objetivo 15 % y fuera bajo MA200"]=(0.15/vol).clip(0,2)*(c>ma(200))
    return A
if __name__=="__main__":
    import sys
    fin=float(sys.argv[1]) if len(sys.argv)>1 else 0.05
    oro=load("oro")
    print(f"coste de lo prestado {fin*100:.0f} %/año"+" "*12+"| "+" | ".join(f"{p[0]:20s}" for p in PER))
    for n in ["sp500","nasdaq"]:
        c=load(n); print(n.upper())
        for k,e in agents(c).items(): rep(k,c,e,fin=fin)
        ma200=c.rolling(200).mean()
        rep("x2 sobre MA200; debajo, en oro",c,(c>ma200)*2.0,fin=fin,gold=oro.reindex(c.index).ffill())
