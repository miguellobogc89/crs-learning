from sim import *
rec=[];e,tr=run(rec=rec)
ex={id(t):(t['exit']*(1),t['i1'],t['why']) for t in tr}
d=pd.DataFrame(rec,columns='id i s c e stop low dist trail i0 npos'.split())
d['ex']=d.id.map(lambda k:ex[k][0]); 
# ventaja de mantener (en % del precio) frente a cerrar ahora a mercado
d['hold']=((d.c*1.0005-d.ex)/d.e*100)
d['t']=pd.to_datetime(T[d.i],unit='ms'); d['des']=d.t<'2025'
d['gain']=(d.e-d.c)/d.e*100; d['gR']=(d.e-d.c)/d.dist; d['mfe']=(d.e-d.low)/d.e*100
d['dstop']=(d.stop/d.c-1)*100; d['age']=d.i-d.i0
d['back']=np.where(d.mfe>0.3,(d.c-d.low)/(d.e-d.low),np.nan)
fe={}
for s in BIG:
    a=S[s]; x=pd.DataFrame(index=range(N))
    c=a.c.reset_index(drop=True);h=a.h.reset_index(drop=True);l=a.l.reset_index(drop=True);v=a.v.reset_index(drop=True);tb=a.tb.reset_index(drop=True)
    x['reb24']=(c/l.rolling(24).min()-1)*100; x['r24']=(c/c.shift(24)-1)*100; x['r6']=(c/c.shift(6)-1)*100; x['r1']=(c/c.shift(1)-1)*100
    x['newlow']=(l.rolling(6).min()<=l.rolling(72).min()).astype(float); x['vs']=v.rolling(6).mean()/v.rolling(168).mean()
    x['tbr']=tb.rolling(6).sum()/v.rolling(6).sum(); x['fc']=a.f.fillna(0).reset_index(drop=True).rolling(24).sum()*1e4
    x['vol']=np.log(c/c.shift(1)).rolling(24).std()*100; x['r72']=(c/c.shift(72)-1)*100
    fe[s]=x
for k in fe['BTC'].columns:
    d[k]=np.nan
    for s in BIG:
        m=d.s==s; d.loc[m,k]=fe[s][k].values[d.i[m]]
for k in ['reb24','r24','r6','r72','vs']: d['b_'+k]=fe['BTC'][k].values[d.i]
d['red']=~G[d.i]
for k in ['fneg','up2','vol','below']: d['R_'+k]=RD[k][d.i].astype(bool)
d['vsma']=RD['vsma'][d.i].astype(float)*100
d['wk']=d.t.dt.strftime('%G%V')
d.to_pickle('d.pkl')
def grp(x,m):
    # media con error agrupado por semana
    y=x[m]; 
    if len(y)<50: return None
    g=y.groupby('wk').hold.agg(['sum','count']); mu=g['sum'].sum()/g['count'].sum()
    se=np.sqrt(((g['sum']-mu*g['count'])**2).sum())/g['count'].sum()
    return round(mu,2),round(mu/se,1),y.id.nunique(),len(g)
if __name__=='__main__':
    z=d[d.des]; print('todas',grp(z,z.c>0))
    for k in ['red','R_fneg','R_up2','R_vol']: print(k,'si',grp(z,z[k]),'no',grp(z,~z[k]))
    print('sobre ma20',grp(z,~z.R_below))
    for k in 'gain gR mfe back dstop age npos reb24 r24 r6 r1 newlow vs tbr fc vol r72 b_reb24 b_r24 b_r6 b_r72 b_vs vsma'.split():
        try: q=pd.qcut(z[k],5,duplicates='drop')
        except Exception as e_: continue
        print(k,' | '.join(f"{iv.left:.2f}..{iv.right:.2f}: {grp(z,q==iv)[:2] if grp(z,q==iv) else None}" for iv in q.cat.categories))
