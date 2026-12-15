# Réplica de CENTINELA (H v3) con velas de 1 h para estudiar qué hacer con los cortos abiertos.
# Datos: git archive origin/datos-1h | tar x -C <carpeta>; DATOS=<carpeta> python exam.py (orden: study.py, pol.py, exam.py).
import numpy as np, pandas as pd, pickle, os
H=3600_000; D=24*H
BIG=["BTC","ETH","SOL","XRP","BNB","ADA","DOGE","AVAX","LINK","DOT","LTC","TRX"]
SYMS="BTC ETH BNB SOL XRP ADA DOGE AVAX LINK DOT LTC TRX BCH ETC XLM ATOM UNI FIL NEAR AAVE ALGO VET ICP APT ARB OP INJ SUI HBAR".split()
P=os.environ.get('DATOS','datos')+'/'
def fix(x):
    x=x.astype('int64'); return np.where(x>10**14,x//1000,x)
def load():
    if os.path.exists('c.pkl'): return pickle.load(open('c.pkl','rb'))
    T=np.arange(1601510400000,1797292800000,H); out={}
    for s in SYMS:
        a=pd.read_csv(P+s+'.csv.gz',header=None,names='t o h l c v tb'.split()); a['t']=fix(a.t.values)
        a=a.drop_duplicates('t').set_index('t').reindex(T)
        f=pd.read_csv(P+s+'_f.csv.gz',header=None,names=['t','r']); f['t']=(fix(f.t.values)//H)*H
        a['f']=f.drop_duplicates('t').set_index('t').r.reindex(T)
        out[s]=a
    pickle.dump((T,out),open('c.pkl','wb')); return T,out
T,S=load(); N=len(T)
# indice diario y semaforo H v3 (todo con datos hasta la apertura del dia)
days=T[T%D==0]
O=pd.DataFrame({s:S[s].o.reindex(days) for s in SYMS})
idx=(1+(O/O.shift(1)-1).mean(axis=1).fillna(0)).cumprod()
ma20=idx.shift(1).rolling(20).mean(); ret1=idx/idx.shift(1)-1
lr=np.log(idx/idx.shift(1)).shift(1); 
vr=lr.rolling(7).std(ddof=0)/lr.rolling(60).std(ddof=0)
F=pd.DataFrame({s:S[s].f for s in SYMS})
f3=F.rolling(72,min_periods=1).sum().shift(1).reindex(days); cnt=F.notna().rolling(72).sum().shift(1).reindex(days)
fund=f3.where(cnt>=6).mean(axis=1)
below=idx<ma20
R=pd.DataFrame({'below':below,'up2':ret1>=.02,'vol':vr>=1.5,'fneg':fund<0,'vsma':idx/ma20-1,'ret1':ret1,'ret3':idx/idx.shift(3)-1,'ok':ma20.notna()&vr.notna()&fund.notna()})
R['green']=R.ok&R.below&~R.up2&~R.vol&~R.fneg
day_i=(T//D*D); G=R.green.reindex(day_i).values.astype(bool); 
RD={k:R[k].reindex(day_i).values for k in R}
A={}
for s in BIG:
    a=S[s]; w=24
    hi=a.h.rolling(w).max(); lo=a.l.rolling(w).min(); c0=a.c.shift(w-1); rng=hi-lo
    width=rng/((hi+lo)/2)*100; ent=np.minimum(a.c,lo+.2*rng); tgt=hi-.2*rng; inv=lo-.3*rng
    sig=(width>=1.5)&(width<=6)&((a.c-c0).abs()<=rng/3)&(ent>inv)&((tgt-ent)/ent*100>=.8)&(ent>=a.c)
    A[s]=dict(o=a.o.values,h=a.h.values,l=a.l.values,c=a.c.values,f=a.f.fillna(0).values,sig=sig.values,lo=lo.values,w=rng.values)
def run(policy=None,green=G,lev=3,mul=2,slip=.0018,mslip=.0005,start='2021-01-01',end='2026-12-15',rec=None,size=.10,slots=10):
    i0=int((pd.Timestamp(start).value//10**6-T[0])//H); i1=min(N,int((pd.Timestamp(end).value//10**6-T[0])//H))
    cash=1000.;pos=[];orders=[];eq=np.empty(i1-i0);trades=[];E=.0005;EN=.0002;last=1000.
    def close(p,px,i,why,frac=1.):
        nonlocal cash
        if why=='stop': px*=1+slip
        elif why!='fin': px*=1+mslip
        q=p['q']*frac;co=p['cost']*frac
        got=max(0,co+q*(p['e']-px)-q*px*E); cash+=got
        p['pnl']+=got-co; p['q']-=q;p['cost']-=co
        if frac>=.999: p['exit']=px;p['i1']=i;p['why']=why;trades.append(p)
    for i in range(i0,i1):
        keep=[]
        for p in pos:
            a=A[p['s']]; o,h,l,c=a['o'][i],a['h'][i],a['l'][i],a['c'][i]
            if o!=o: keep.append(p);continue
            x=p['q']*o*a['f'][i]; cash+=x;p['pnl']+=x
            if h>=p['stop']: close(p,max(p['stop'],o),i,'stop');continue
            p['low']=min(p['low'],l); p['stop']=min(p['stop'],p['low']+p['trail'])
            keep.append(p)
        pos=keep
        if policy:
            keep=[]
            for p in pos:
                c=A[p['s']]['c'][i]; act=policy(p,i,c,pos)
                if act is None: keep.append(p);continue
                k,v=act
                if k=='close':
                    close(p,c,i,'gestor',v)
                    if v<.999: keep.append(p)
                elif k=='stop':
                    p['stop']=min(p['stop'],v)
                    if p['stop']<=c: close(p,c,i,'gestor')
                    else: keep.append(p)
                elif k=='trail':
                    p['trail']=min(p['trail'],v); p['stop']=min(p['stop'],max(p['low']+p['trail'],c*1.0005)); keep.append(p)
                elif k=='add':
                    b=min(cash,last*size*v)
                    keep.append(p)
                    if b>=10:
                        cash-=b; px=c*(1-mslip); q=b*lev*p['qf']*(1-E)/px
                        p['e']=(p['e']*p['q']+px*q)/(p['q']+q);p['q']+=q;p['cost']+=b
                else: keep.append(p)
            pos=keep
        for od in orders:
            a=A[od['s']];h=a['h'][i]
            if h==h and h>=od['e']:
                risk=od['stop']-od['e'];dist=risk*mul;qf=1/mul
                p=dict(s=od['s'],e=od['e'],e0=od['e'],q=od['b']*lev*(1-EN)/od['e']*qf,qf=qf,cost=od['b'],c0=od['b'],stop=od['e']+dist,dist=dist,trail=od['w2']*mul,low=od['e'],i0=i,pnl=0.,st={},n0=od['b']*lev*qf)
                if h>=p['stop']: close(p,p['stop'],i,'stop')
                else: pos.append(p)
            else: cash+=od['b']
        orders=[]
        e=cash+sum(max(0,p['cost']+p['q']*(p['e']-A[p['s']]['c'][i])) for p in pos); eq[i-i0]=last=e
        if rec is not None:
            for p in pos: rec.append((id(p),i,p['s'],A[p['s']]['c'][i],p['e0'],p['stop'],p['low'],p['dist'],p['trail'],p['i0'],len(pos)))
        if green[i]:
            busy={p['s'] for p in pos};n=0
            for s in BIG:
                if len(pos)+len(orders)>=slots or n>=3: break
                a=A[s]
                if s in busy or not a['sig'][i]: continue
                b=min(cash,e*size)
                if b<10: break
                cash-=b;n+=1;orders.append(dict(s=s,e=a['c'][i],stop=a['lo'][i]+.5*a['w'][i],w2=.5*a['w'][i],b=b))
    for p in pos: close(p,A[p['s']]['c'][i1-1],i1-1,'fin')
    return pd.Series(eq,index=pd.to_datetime(T[i0:i1],unit='ms')),trades
def stats(eq,tr,lab=''):
    y=eq.groupby(eq.index.year).agg(['first','last']); yr=((y['last']/y['first'].values-1)*100).round(1)
    def seg(a,b):
        e=eq[a:b]; n=len(e)/8766; return ((e.iloc[-1]/e.iloc[0])**(1/n)-1)*100, ((e.cummax()-e)/e.cummax()).max()*100
    d,x=seg('2021','2024'),seg('2025','2026')
    return dict(v=lab,dis=round(d[0],1),dis_dd=round(d[1],1),exa=round(x[0],1),exa_dd=round(x[1],1),n=len(tr),win=round(100*np.mean([t['pnl']>0 for t in tr])),**{str(k)[2:]:v for k,v in yr.items()})
