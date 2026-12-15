# Variantes de aumentar (varias veces, con funding) y controles de solo apostar más, sin aumentar (15/12/2026).
from pol2 import Q, once, gR, BEs
from pol import *
R={}
R['0 como ahora']=(None,{})
R['G v1']=(Q['G v1 (rojo cierra + añade 0,5R verde)'],{})
for mx,arm in [(2,.5),(3,.5),(2,1.)]:
    R[f'rojo cierra + añade hasta {mx} veces cada {arm}R verde']=(seq(flip(red,CL),add(g_,1,arm,mx)),{})
R['rojo cierra + añade 0,5R verde si funding moneda>0']=(seq(flip(red,CL),add(lambda p,i:G[i] and fc[p['s']][i]>0,1,.5)),{})
R['rojo cierra + añade 0,5R verde si funding moneda>2,3']=(seq(flip(red,CL),add(lambda p,i:G[i] and fc[p['s']][i]>2.3,1,.5)),{})
R['rojo cierra + añade 0,5R verde y a +1R stop entrada']=(seq(flip(red,CL),add(g_,1,.5),once('be',lambda p,i,c:gR(p,c)>=1,BEs())),{})
for sz in (.13,.16,.20):
    R[f'control: rojo cierra, tamaño {sz:.2f} sin añadir']=(flip(red,CL),{'size':sz})
if __name__=='__main__':
 rows=[]
 for n,(p,kw) in R.items():
    e,t=run(p,**kw); s=stats(e,t,n); s['ratio_dis']=round(s['dis']/s['dis_dd'],2); s['ratio_exa']=round(s['exa']/s['exa_dd'],2); rows.append(s)
 df=pd.DataFrame(rows)
 pd.set_option('display.width',250)
 print(df[['v','dis','dis_dd','ratio_dis','exa','exa_dd','ratio_exa','win','25','26']].to_string())
