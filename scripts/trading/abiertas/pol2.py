# Salidas que suben el porcentaje de acierto (stop a la entrada, asegurar, funding de la moneda) frente a G v1 (15/12/2026).
from pol import *
gR=lambda p,c:(p['e0']-c)/p['dist']
def once(key,cond,act):
    def f(p,i,c,pos):
        if not p['st'].get(key) and cond(p,i,c):
            p['st'][key]=1; return act(p,c)
    return f
BEs=lambda off=.0007:(lambda p,c:('stop',p['e']*(1-off)))      # stop a la entrada (+ comisiones)
LOCK=lambda r:(lambda p,c:('stop',p['e0']-r*p['dist']))          # asegura r R
Q={}
Q['0 como ahora']=None
Q['G v1 (rojo cierra + añade 0,5R verde)']=P_['rojo cierra + añade 0.5R verde']
for th in (.5,1,2):
    Q[f'siempre: a +{th}R stop a la entrada']=once('be',lambda p,i,c,th=th:gR(p,c)>=th,BEs())
for th in (1,2):
    Q[f'siempre: a +{th}R asegura la mitad']=once('lk',lambda p,i,c,th=th:gR(p,c)>=th,LOCK(th/2))
for ft in (0,1):
    for th in (.5,1):
        Q[f'funding moneda<{ft}: a +{th}R stop a la entrada']=once('be',lambda p,i,c,th=th,ft=ft:gR(p,c)>=th and fc[p['s']][i]<ft,BEs())
    Q[f'funding moneda<{ft}: ganando, cierra']=once('cl',lambda p,i,c,ft=ft:gR(p,c)>0 and fc[p['s']][i]<ft,CL)
Q['rojo: ganando stop a la entrada, perdiendo cierra']=seq(flip(red,BE,win),flip(red,CL,los))
Q['G v1 + funding moneda<0 ganando cierra']=seq(Q['G v1 (rojo cierra + añade 0,5R verde)'],Q['funding moneda<0: ganando, cierra'])
Q['G v1 + funding moneda<0 a +0,5R stop entrada']=seq(Q['G v1 (rojo cierra + añade 0,5R verde)'],Q['funding moneda<0: a +0.5R stop a la entrada'])
if __name__=='__main__':
 rows=[]
 for n,p in Q.items():
    e,t=run(p); s=stats(e,t,n)
    s['win']=round(100*np.mean([x['pnl']>0 for x in t])); rows.append(s)
 df=pd.DataFrame(rows); df.to_pickle('pol2.pkl')
 pd.set_option('display.width',250)
 print(df[['v','dis','dis_dd','exa','exa_dd','win','n','21','22','23','24','25','26']].to_string())
