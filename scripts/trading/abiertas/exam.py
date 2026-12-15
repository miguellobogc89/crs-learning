from pol import *
fin=['0 como ahora','rojo: cierra todos','rojo: cierra ganadoras','funding<0: cierra todos','añade a 0.5R si verde','rojo cierra + añade 0.5R verde']
rows=[];E_={}
for n in fin:
    e,t=run(P_[n]); E_[n]=(e,t); rows.append(stats(e,t,n))
for sz in (.13,.15):
    e,t=run(size=sz,slots=10); E_[f'control tamaño {sz}']=(e,t); rows.append(stats(e,t,f'control tamaño {sz}'))
df=pd.DataFrame(rows);print(df.to_string())
# exposicion media y meses / bootstrap por semanas de la diferencia
b=np.log(E_['0 como ahora'][0]).resample('W').last().diff().dropna()
rng=np.random.default_rng(1)
for n in E_:
    if n=='0 como ahora': continue
    x=(np.log(E_[n][0]).resample('W').last().diff().dropna()-b)
    for lab,y in [('2021-24',x[:'2024']),('2025-26',x['2025':])]:
        v=y.values; k=len(v); bs=np.array([np.concatenate([v[(j:=rng.integers(0,k-4)):j+4] for _ in range(k//4)]).mean() for _ in range(3000)])*52*100
        print(n,lab,'dif anual log',round(v.mean()*5200,1),'IC90',np.percentile(bs,[5,95]).round(1),'P>0',round((bs>0).mean(),2),'semanas distintas',int((abs(v)>1e-6).sum()))
# robustez: deslizamiento al cerrar/añadir, stop y retraso
for ms,sl in [(.0005,.0018),(.0015,.0018),(.0015,.003)]:
    print(ms,sl,[ (n[:22],)+tuple(stats(*run(P_[n],mslip=ms,slip=sl))[k] for k in ('dis','dis_dd','exa','exa_dd')) for n in ['0 como ahora','rojo: cierra todos','rojo cierra + añade 0.5R verde']])
# ventaja de mantener en rojo, examen
d=pd.read_pickle('d.pkl')
from study import grp
for lab,z in [('dis',d[d.des]),('exa',d[~d.des])]:
    print(lab,'rojo',grp(z,z.red),'funding',grp(z,z.R_fneg),'verde',grp(z,~z.red),'| moneda f<0',grp(z,z.fc<0),'f>2.3',grp(z,z.fc>2.3))
# dias de apagado con posiciones y que paso
e,t=E_['0 como ahora']
fl=[i for i in range(1,N) if T[i]%D==0 and red[i] and not red[i-1]]
q=[]
for i in fl:
    op=[p for p in t if p['i0']<i and p['i1']>i]
    if op: q.append((pd.to_datetime(T[i],unit='ms').date(),len(op),sum((A[p['s']]['c'][i]-p['exit'])/p['e']*100 for p in op)/len(op), 'f' if fneg[i] else 'u' if up2[i] else 'o', sum((p['e']-A[p['s']]['c'][i])/p['e']*100 for p in op)/len(op)))
q=pd.DataFrame(q,columns='dia n seguir motivo gan'.split()); q['g']=q.gan>0
print(len(q),q.groupby('motivo').seguir.agg(['count','mean','median',lambda x:(x>0).mean()]).round(2)); print(q[q.motivo=='f'].tail(12).round(2).to_string()); print(q.seguir.describe().round(2).to_dict(),(q.seguir>0).mean())
df.to_pickle('exam.pkl')
