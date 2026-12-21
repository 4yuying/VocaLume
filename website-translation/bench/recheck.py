"""Repeat the frozen semantic comparison, and retain all departures for manual inspection."""
from pathlib import Path
import os,json
os.chdir(Path(__file__).resolve().parents[1])
def get(run):
 d=json.loads(Path('validation/'+run+'.json').read_text())
 return d,{p['name']:p for p in d['pages']}
for engine in 'SV':
 _,original=get(engine+'3')
 top,final=get(engine+'6')
 assert not top.get('error') and not top.get('extrasError')
 count=0;diff=[]
 for key in ['hold-en','hold-ja','hold-ko','hold-fr','hold-es']:
  assert not final[key]['diff']
  for a,b in zip(original[key]['rows'],final[key]['rows']):
   assert a['orig']==b['orig'] and b['ms'] is not None
   count+=1
   if a['value']!=b['value']:diff.append((a['orig'],a['value'],b['value']))
 assert count==22
 print(engine,'保留集同文且完成',count,'次輪文字差異',len(diff))
 for row in diff:print(' ',row)
 for key in ['domain-ja','domain-en']:
  for a,b in zip(original[key]['rows'],final[key]['rows']):
   assert a['orig']==b['orig']
   if a['value']!=b['value']:print('語境案例差異',a['value'],b['value'])
 cross=final['across']
 print(engine,'跨段原位',cross['complete'],cross['html'],'還原',cross['before']==cross['restored'])
 print(engine,'清單末項',final['list']['ms'],final['list']['result'],'還原',final['list']['restored'])
 for p in [p for p in top['pages'] if p['name']=='layout']:
  assert not p['diff'] and p['metrics']['coverage']==p['metrics']['total']==13
  a,b=p['rows'],p['replaced']
  if p['state'].get('display')=='replace':a,b=b,a
  assert all(r['value']!=r['orig'] and r['lines']<=1 for r in a+b)
  print(engine,p['overflow'][0],'雙語',sum(r['lines'] for r in a),'裁切行框',[r['k'] for r in a if r['clipped']])
if 'toggle' in final:
 t=final['toggle']
 print('V6 雙頁關閉',t['disabled'],t['blocked'],'新請求',len(t['leaked']),'恢復',t['active'],t['draft']['ok'])
 print('V6 聊天',final['input'])
