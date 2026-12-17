# RESORTE (17/12/2026): aguantar el índice + x1 extra en los rebotes (RSI de 2 sesiones). Datos: rama datos-sp en /tmp/sp.
from resorte_agentes import *
from resorte_rebote import rsi
import sys
def reb(c, th, mult):
    r=rsi(c); m5=c.rolling(5).mean(); m200=c.rolling(200).mean(); hold=False; out=[]
    for d in c.index:
        if not hold and r[d]<th and c[d]>m200[d]: hold=True
        elif hold and c[d]>m5[d]: hold=False
        out.append(mult if hold else 0.0)
    return pd.Series(out,index=c.index)
for fin in [0.05,0.08]:
    print(f"\ncoste de lo prestado {fin*100:.0f} %/año"+" "*12+"| "+" | ".join(f"{p[0]:20s}" for p in PER))
    for n in ["sp500","nasdaq","dax","eurostoxx","nikkei","ibex","ftse"]:
        c=load(n); print(n.upper()); base=pd.Series(1.0,index=c.index)
        rep("comprar y aguantar x1",c,base,fin=fin)
        for th in [5,10,20]:
            for m in [1,2]:
                rep(f"x1 siempre + x{m} extra en rebote (RSI2<{th})",c,base+reb(c,th,m),fin=fin)
        if fin==0.05:
            e=reb(c,10,1); print(f"    días al año en rebote (RSI2<10): {e.loc['2005':].gt(0).mean()*252:.0f}")
