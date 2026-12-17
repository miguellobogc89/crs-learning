from resorte_base import *
def rsi(c,n=2):
    d=c.diff(); up=d.clip(lower=0).ewm(alpha=1/n).mean(); dn=(-d.clip(upper=0)).ewm(alpha=1/n).mean(); return 100-100/(1+up/dn)
def revrules(c):
    ma=lambda n:c.rolling(n).mean(); out={}
    for th in [5,10,20]:
        # compra tras una caída fuerte a corto plazo (RSI2 bajo) con tendencia de fondo alcista; sale al recuperar la MA5
        st=pd.Series(False,index=c.index); r=rsi(c); m5=ma(5); m200=ma(200); hold=False
        for d in c.index:
            if not hold and r[d]<th and c[d]>m200[d]: hold=True
            elif hold and c[d]>m5[d]: hold=False
            st[d]=hold
        out[f"rebote: RSI2<{th} y sobre MA200"]=st
    st=pd.Series(False,index=c.index); dd=c/c.rolling(10).max()-1; hold=False; n=0
    for d in c.index:
        if not hold and dd[d]<-0.05: hold=True; n=0
        elif hold: n+=1
        if hold and n>=10: hold=False
        st[d]=hold
    out["rebote: cae 5 % en 10 días, 10 sesiones"]=st
    return out
print(" "*38+"| "+" | ".join(f"{p[0]:26s}" for p in PER))
for n in ["sp500","nasdaq","dax","eurostoxx","nikkei","ibex","ftse"]:
    c=load(n); print(n.upper()); report("siempre dentro",c,pd.Series(True,index=c.index))
    for k,on in revrules(c).items(): report(k,c,on)
