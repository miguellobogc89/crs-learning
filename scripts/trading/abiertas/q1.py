# Qué distingue al 20 % de horas en que el analizador desaconseja seguir dentro (15/12/2026).
import pandas as pd,numpy as np,pickle
exec(open('model.py').read().split('res={}')[0])
res,F=pickle.load(open('models.pkl','rb')); m=res['todo']
for lab,z in [('diseño',tr),('examen',te)]:
    p=m.predict(z[F]); low=p<=np.quantile(p,.2)
    a=z[low][F].median(); b=z[~low][F].median()
    print(lab, pd.DataFrame({'peor20':a,'resto':b}).round(2).T.to_string())
from sklearn.inspection import permutation_importance
r=permutation_importance(m,te[F].sample(5000,random_state=0),te.holdR.sample(5000,random_state=0),n_repeats=3,random_state=0)
print(sorted(zip(r.importances_mean.round(4),F),reverse=True)[:10])
