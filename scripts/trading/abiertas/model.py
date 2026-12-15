# Analizador con aprendizaje (15/12/2026): ¿predice un modelo con 27 datos cuánto conviene seguir dentro? Elegido con 2021-24, examinado con 2025-26.
import pandas as pd, numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor
d=pd.read_pickle('d.pkl')
d['holdR']=(d.c*1.0005-d.ex)/d.dist
d['mfeR']=(d.e-d.low)/d.dist; d['dstopR']=(d.stop-d.c)/d.dist
for k in ['red','R_fneg','R_up2','R_vol','R_below']: d[k]=d[k].astype(float)
F='gR mfeR back dstopR age npos reb24 r24 r6 r1 newlow vs tbr fc vol r72 b_reb24 b_r24 b_r6 b_r72 b_vs red R_fneg R_up2 R_vol R_below vsma'.split()
tr,te=d[d.des],d[~d.des]
def wk_t(y):
    g=y.groupby('wk').holdR.agg(['sum','count']); mu=g['sum'].sum()/g['count'].sum()
    se=np.sqrt(((g['sum']-mu*g['count'])**2).sum())/g['count'].sum(); return round(mu,3),round(mu/se,1),len(y)
res={}
for name,feats in [('todo',F),('solo posicion',['gR','mfeR','back','dstopR','age']),('solo estado',[f for f in F if f not in ['gR','mfeR','back','dstopR','age','npos']])]:
    m=HistGradientBoostingRegressor(max_depth=3,learning_rate=.05,max_iter=300,min_samples_leaf=200,l2_regularization=1.0,random_state=0)
    m.fit(tr[feats],tr.holdR)
    p=m.predict(te[feats]); q=pd.qcut(p,5,labels=False)
    print(name,'examen por quintil de prediccion (media holdR, t semanas):',[wk_t(te[q==k]) for k in range(5)])
    pt=m.predict(tr[feats]); qt=pd.qcut(pt,5,labels=False)
    print('   diseño:',[wk_t(tr[qt==k])[:2] for k in range(5)])
    res[name]=m
print('referencia rojo examen: si',wk_t(te[te.red==1]),'no',wk_t(te[te.red==0]))
import pickle; pickle.dump((res,F),open('models.pkl','wb'))
