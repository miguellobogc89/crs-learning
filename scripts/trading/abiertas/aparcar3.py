from aparcar import *
import pickle
eq,cm=pickle.load(open('/tmp/lab/eqcm.pkl','rb'))
rc=eq.pct_change().fillna(0).values; c=(cm/eq).values
ret=asset_hourly("oro",eq.index)
def lazy(share,fee,buf=.1,wait=24,cush=.05):
    """Vende oro solo si a los cortos no les llega el efectivo; vuelve a comprar cuando CENTINELA lleva 'wait' horas sin nada abierto."""
    s=0.;W=1.;out=np.empty(len(c));n=0;flat=0
    for t in range(len(c)):
        W*=1+rc[t]+s*ret[t]
        flat=flat+1 if c[t]==0 else 0
        if c[t]>1-s-cush:
            tgt=max(0.,1-c[t]-cush-buf); W*=1-fee*(s-tgt); s=tgt; n+=1
        elif flat>=wait and share-s>buf:
            W*=1-fee*(share-s); s=share; n+=1
        out[t]=W
    return pd.Series(out,index=eq.index),n
print("CENTINELA x5 sola:", st(eq/eq.iloc[0]))
for fee in [0.008,0.0025]:
    for share in [0.5,0.6,0.7]:
        for wait in [24,72]:
            s,n=lazy(share,fee,wait=wait)
            print(f"comisión {fee*100:.2f} % | oro {int(share*100)} %, vende solo si falta, recompra tras {wait} h sin nada: {st(s)} (reajustes {n})")
