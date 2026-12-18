# ¿Dónde aparcar el dinero que CENTINELA no usa? Oro frente a S&P 500 y Nasdaq (18/12/2026).
# Uso: git archive origin/datos-1h | tar x -C <carpeta>; datos-sp en /tmp/sp; DATOS=<carpeta> python aparcar.py
import inspect, re, numpy as np, pandas as pd
import sim
from sim import *
red=~G
def flip(mask,act):
    def f(p,i,c,pos):
        if mask[i] and not p['st'].get('r'): p['st']['r']=1; return act(p,c)
        elif not mask[i]: p['st'].pop('r',None)
    return f
def add(cond,k=1.,armR=.5,mx=1):
    def f(p,i,c,pos):
        if p['st'].get('a',0)<mx and cond(p,i) and (p['e0']-c)/p['dist']>=armR*(p['st'].get('a',0)+1):
            p['st']['a']=p['st'].get('a',0)+1; return ('add',k)
    return f
def seq(*fs):
    def f(p,i,c,pos):
        for g in fs:
            r=g(p,i,c,pos)
            if r: return r
    return f
GV1=seq(flip(red,lambda p,c:('close',1.)),add(lambda p,i:G[i],1,.5))
# run() con lo comprometido (márgenes de las posiciones y órdenes) hora a hora
src=inspect.getsource(sim.run).replace("def run(","def run_cm(")
src=src.replace("eq=np.empty(i1-i0);","eq=np.empty(i1-i0);cm=np.zeros(i1-i0);")
src=src.replace("eq[i-i0]=last=e","eq[i-i0]=last=e; cm[i-i0]=sum(p['cost'] for p in pos)+sum(o['b'] for o in orders)")
src=src.replace("return pd.Series(eq,index=pd.to_datetime(T[i0:i1],unit='ms')),trades","ix=pd.to_datetime(T[i0:i1],unit='ms'); return pd.Series(eq,index=ix),pd.Series(cm,index=ix),trades")
exec(src,sim.__dict__); run_cm=sim.run_cm
def daily(n):
    x=pd.read_csv(f"/tmp/sp/{n}.csv",parse_dates=["Date"]).set_index("Date").Close.astype(float).dropna()
    return x[~x.index.duplicated()]
def asset_hourly(n, ix):
    d=daily(n); r=d.pct_change().fillna(0)
    # el movimiento de cada sesión se cobra a las 00:00 UTC del día siguiente
    r.index=r.index.normalize()+pd.Timedelta(days=1)
    return r.reindex(ix).fillna(0).values
def market_open(ix, n):
    if n=="oro_paxg": return np.ones(len(ix),bool)          # PAXG: 24/7
    wd=ix.weekday<5; h=ix.hour+ix.minute/60
    return wd&(h>=14.5)&(h<21)
def overlay(eq,cm,ret,openm,share=.7,band=.1,fee=.008,cushion=.05):
    rc=eq.pct_change().fillna(0).values; E=eq.values; c=cm.values/E
    s=0.;W=1.;out=np.empty(len(E));short=0
    for t in range(len(E)):
        W*=1+rc[t]+s*ret[t]
        tgt=max(0.,min(share,1-c[t]-cushion))
        if abs(s-tgt)>band:
            if tgt<s and not openm[t]:
                if c[t]>1-s: short+=1          # los cortos no caben y no se puede vender la reserva
            else: W*=1-fee*abs(s-tgt); s=tgt
        out[t]=W
    return pd.Series(out,index=eq.index),short
def st(s):
    y=s.groupby(s.index.year).agg(['first','last']); yr=((y['last']/y['first'].values-1)*100).round(0)
    dd=((s.cummax()-s)/s.cummax()).max()*100
    return f"×{s.iloc[-1]/s.iloc[0]:5.1f}  caída {dd:4.0f}%  | "+"  ".join(f"{k}:{v:+.0f}%" for k,v in yr.items())
if __name__=="__main__":
    eq,cm,tr=run_cm(GV1,lev=5)
    print(f"CENTINELA x5 sola:                  {st(eq/eq.iloc[0])}   (comprometido medio {100*(cm/eq).mean():.0f} %, máximo {100*(cm/eq).max():.0f} %)")
    for lab,n,openn in [("oro (PAXG, 24/7)","oro","oro_paxg"),("S&P 500 (horario de bolsa)","sp500","sp500"),("Nasdaq (horario de bolsa)","nasdaq","nasdaq"),("S&P 500 si fuera 24/7","sp500","oro_paxg")]:
        ret=asset_hourly(n,eq.index); s,short=overlay(eq,cm,ret,market_open(eq.index,openn))
        print(f"+ 70 % en {lab:26s}: {st(s)}   (horas sin poder vender cuando hacía falta: {short})")
