from native import *
import trial
def waves():
 raw=read(D/'validation/語境三/交錯原始/2-candidate.json')
 p=raw['pages'][3]
 jobs=[next(v for v in pool.values()if v['text']==next(z['orig']for z in p['rows']if z['k']==x['id']))for x in trial.usage(raw) if x['page']==4 and x['group']]
 for i in (0,3,6,10,1,5):
  for z in [[jobs[j]for j in [9,10,11,12]],[jobs[j]for j in [10,11]]]:
   yield i,z,i
import inspect
s=inspect.getsource(run).replace('def run(','def continuous(').replace('if ordered and (offset>=delay or not raw):send()', 'if ordered and len(raw)<2 and (offset>=delay or not raw):send()')
exec(s)
for label,quant in [('wave8','q8'),('wave16','f16'),('repeat16','f16'),('repeat8','q8')]:
 if not(R/(label+'.json')).exists():continuous(base,label,waves(),quant)
 r=read(R/(label+'.json'))['jobs']
 for k in ('51','58'):
  a=[j['results'][k] for j in r if k in j['results']]
  print(label,k,len(set(z['output']for z in a)),sum('除夕'in z['output']for z in a),statistics.median(z['ms']for z in r if len(z['order'])==4),flush=True)
