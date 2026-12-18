from aparcar import *
import pickle
eq,cm,tr=run_cm(GV1,lev=5); pickle.dump((eq,cm),open('/tmp/lab/eqcm.pkl','wb'))
for n in ["oro","sp500","nasdaq"]:
    d=daily(n).loc["2020-12-31":]; y=d.groupby(d.index.year).last(); print(n, ((y/y.shift(1)-1)*100).round(0).dropna().to_dict())
c=(cm/eq); print("horas con comprometido >25 %:", int((c>.25).sum()), "de", len(c))
def overlay2(eq,cm,ret,openm,share=.7,band=.1,fee=.008,cushion=.05):
    rc=eq.pct_change().fillna(0).values; E=eq.values; c=cm.values/E; s=0.;W=1.;out=np.empty(len(E));n=0;paid=0
    for t in range(len(E)):
        W*=1+rc[t]+s*ret[t]; tgt=max(0.,min(share,1-c[t]-cushion))
        if abs(s-tgt)>band and (tgt>s or openm[t]): paid+=fee*abs(s-tgt); W*=1-fee*abs(s-tgt); s=tgt; n+=1
        out[t]=W
    return pd.Series(out,index=eq.index),n,paid
for fee in [0.008,0.0025,0]:
    for lab,nm,op in [("oro","oro","oro_paxg"),("S&P","sp500","sp500"),("Nasdaq","nasdaq","nasdaq")]:
        s,n,paid=overlay2(eq,cm,asset_hourly(nm,eq.index),market_open(eq.index,op),fee=fee)
        print(f"comisión {fee*100:.2f} % | {lab:7s}: {st(s)}  (reajustes {n}, comisiones {paid*100:.0f} % del capital acumulado)")
