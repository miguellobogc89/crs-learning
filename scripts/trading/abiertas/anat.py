# Anatomía de las operaciones de CENTINELA: cuánto llegan a ganar, cuánto devuelven y de dónde sale el beneficio (15/12/2026).
from sim import *
rec=[];e,tr=run(rec=rec)
d=pd.DataFrame(rec,columns='id i s c e stop low dist trail i0 npos'.split())
g=d.groupby('id').agg(e=('e','first'),dist=('dist','first'),low=('low','min'),i0=('i0','first'),s=('s','first'))
ex={id(t):t for t in tr}
g['exit']=[ex[k]['exit'] for k in g.index]; g['why']=[ex[k]['why'] for k in g.index]; g['pnl']=[ex[k]['pnl'] for k in g.index]
g['i1']=[ex[k]['i1'] for k in g.index]
g['mfeR']=(g.e-g.low)/g.dist; g['finR']=(g.e-g.exit)/g.dist; g['give']=g.mfeR-g.finR
g['yr']=pd.to_datetime(T[g.i0],unit='ms').year; g['h']=g.i1-g.i0
g['red_exit']=[not G[min(i,N-1)] for i in g.i1]
print('n',len(g),'gana',round((g.pnl>0).mean()*100),'%')
for th in [0.25,.5,1,2,3]:
    m=g.mfeR>=th; print(f'llegaron a +{th}R: {m.mean()*100:.0f}%  de esas acabaron perdiendo: {(g.pnl[m]<=0).mean()*100:.0f}%  final medio {g.finR[m].mean():.2f}R')
print('R final medio',round(g.finR.mean(),3),'max medio',round(g.mfeR.mean(),2),'devuelto medio',round(g.give.mean(),2))
print(g.finR.describe(percentiles=[.1,.25,.5,.75,.9]).round(2).to_dict())
print('horas mediana',g.h.median(), 'ganadoras',g.h[g.pnl>0].median(),'perdedoras',g.h[g.pnl<=0].median())
# contribucion: cuanto del beneficio viene de las grandes
s=g.sort_values('finR',ascending=False); tot=g.finR.sum()
for k in [10,25,50,100]: print(f'top {k} operaciones = {s.finR.iloc[:k].sum()/tot*100:.0f}% del total en R')
print('por año', g.groupby('yr').agg(n=('pnl','size'),win=('pnl',lambda x:(x>0).mean()*100),R=('finR','mean'),mfe=('mfeR','mean')).round(2).to_string())
g.to_pickle('g.pkl')
