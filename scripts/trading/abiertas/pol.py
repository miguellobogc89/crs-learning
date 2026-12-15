from sim import *
from study import fe
fc={s:fe[s]['fc'].values for s in BIG}
red=~G; fneg=RD['fneg'].astype(bool); up2=RD['up2'].astype(bool)
def flip(mask,act,cond=lambda p,c:True):
    def f(p,i,c,pos):
        if mask[i] and not p['st'].get('r') :
            p['st']['r']=1
            if cond(p,c): return act(p,c)
        elif not mask[i]: p['st'].pop('r',None)
    return f
win=lambda p,c:c<p['e']; los=lambda p,c:c>=p['e']
CL=lambda p,c:('close',1.); HF=lambda p,c:('close',.5); BE=lambda p,c:('stop',p['e']*(1-.0007)) if c<p['e']*(1-.003) else None
TR=lambda k:(lambda p,c:('trail',p['trail']*k))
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
P_={'0 como ahora':None}
for n,m in [('rojo',red),('funding<0',fneg),('subio 2%',up2)]:
    P_[n+': cierra todos']=flip(m,CL); P_[n+': cierra ganadoras']=flip(m,CL,win); P_[n+': cierra perdedoras']=flip(m,CL,los)
    P_[n+': cierra mitad']=flip(m,HF); P_[n+': stop a mitad distancia']=flip(m,TR(.5)); P_[n+': stop a la entrada']=flip(m,BE)
cf=lambda th:(lambda p,i,c,pos:('close',1.) if fc[p['s']][i]<th else None)
P_['moneda funding<0: cierra']=cf(0); P_['moneda funding<-1: cierra']=cf(-1)
g_=lambda p,i:G[i]
for r in (.5,1.): 
    P_[f'añade a {r}R si verde']=add(g_,1,r); P_[f'añade media a {r}R si verde']=add(g_,.5,r)
    P_[f'añade a {r}R si verde y funding moneda alto']=add(lambda p,i:G[i] and fc[p['s']][i]>2.3,1,r)
P_['añade a 0.5R siempre']=add(lambda p,i:True,1,.5)
for r in (.5,1.):
  P_[f'funding<0 cierra + añade {r}R verde']=seq(flip(fneg,CL),add(g_,1,r))
  P_[f'funding<0 cierra + añade media {r}R verde']=seq(flip(fneg,CL),add(g_,.5,r))
  P_[f'rojo cierra + añade {r}R verde']=seq(flip(red,CL),add(g_,1,r))
if __name__=='__main__':
    rows=[stats(*run(p),lab=n) for n,p in P_.items()]
    df=pd.DataFrame(rows); df.to_pickle('pol.pkl')
    df['ratio']=(df.dis/df.dis_dd).round(2)
    print(df[['v','dis','dis_dd','ratio','21','22','23','24','n','win']].to_string())
