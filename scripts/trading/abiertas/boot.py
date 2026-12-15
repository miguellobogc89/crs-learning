# Bootstrap por semanas: G v1 frente a apostar lo mismo sin aumentar y frente a como ahora (15/12/2026).
import pol3
from pol import *
RR=pol3.R
def wl(p,kw): e,t=run(p,**kw); return np.log(e).resample('W').last().diff().dropna()
a=wl(*RR['G v1']); rng=np.random.default_rng(1)
for n in ['control: rojo cierra, tamaño 0.13 sin añadir','control: rojo cierra, tamaño 0.16 sin añadir','0 como ahora']:
    b=wl(*RR[n]); x=a-b
    for lab,y in [('2021-24',x[:'2024']),('2025-26',x['2025':])]:
        v=y.values;k=len(v); bs=np.array([np.concatenate([v[(j:=rng.integers(0,k-4)):j+4] for _ in range(k//4)]).mean() for _ in range(3000)])*52*100
        print('G v1 menos',n[:30],lab,'dif anual',round(v.mean()*5200,1),'IC90',np.percentile(bs,[5,95]).round(1),'P>0',round((bs>0).mean(),2))
