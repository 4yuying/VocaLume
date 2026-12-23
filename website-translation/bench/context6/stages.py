from measure import *
def ms(x):return round(x,2)
def timing_rows(key):
 path=B/'runs'/(key+'-native.tsv')
 if not path.exists():return []
 return [(int(t)/1000,stage,int(idx),int(n),int(pair),int(calls),int(rechecks)) for t,stage,idx,n,pair,calls,rechecks in csv.reader(path.open(),delimiter='\t')]
def stages(key):
 m=read(B/'runs'/(key+'.json'))
 phase={s:t for t,s in m['phases']}
 p=m['pages'][0];start=p['start']
 basic={'設定檔驗證':phase.get('launch app',phase.get('launch browser',0))-phase.get('profile check',0),'App啟動':phase.get('companion ready',0)-phase.get('launch app',0) if m['kind']=='vl' else None,'瀏覽器啟動':phase['browser ready']-phase['launch browser'],'程序開始到首段':start-m['clock']+p['metrics']['first'],'首段完整':p['metrics']['first']}
 a=timing_rows(key)
 if not a:return basic
 f={s:t for t,s,idx,*_ in a if idx==0}; first={s:t for t,s,idx,*_ in a if idx==1};body={s:t for t,s,idx,*_ in a if idx==2}
 delta=m['headingAudit']['rows'][0]['at'];init=m['clock']+next(t for t,s in m['phases']if 'Model phase init' in s)
 assert first and body and m['headingAudit']['rows'][0]['textHash']==hashlib.sha256(p['rows'][0]['orig'].encode()).hexdigest()
 steps={'點擊到原生收到':delta-start,'收到到工作程序就緒':init-delta,'啟動解碼服務':ms(f['entry']-init),'後端':ms(f['backend']-f['entry']),'載入模型':ms(f['model']-f['backend']),'解碼器初始化':ms(f['ready']-f['model']),'自檢前等待':ms(first['receive']-f['ready']),'模型自檢':ms(first['done']-first['receive']),'自檢後派送':ms(body['receive']-first['done']),'首段輸入至首詞':ms(body['first']-body['receive']),'後續解碼':ms(body['done']-body['first']),'回傳與DOM':ms(start+p['metrics']['first']-body['done'])}
 assert abs(sum(steps.values())-p['metrics']['first'])<.4
 return dict(basic,**steps)
def timeline(key):
 r=read(B/'runs'/(key+'.json'))
 audit=r.get('headingAudit',{}).get('rows',[])
 result=[]
 native=[]
 for at,msg in r.get('phases',[]):
  if 'Model phase native-timing'not in msg:continue
  bits=msg.split('native-timing ')[1].split()
  if len(bits)!=11:continue
  idx,status,calls,paired,lane,dur,slow,margin,position,checks,changed=(bits+[0])[:11] if len(bits)==11 else (None,)*11
  if idx is None:continue
  native.append((at+r['clock'],int(calls),int(paired),int(lane),float(dur)/1000,int(checks),int(changed),int(idx)))
 raw=timing_rows(key)
 if raw:
  own={idx:t for t,stage,idx,*_ in raw if stage=='receive'}
  native=[(t,calls,pair,0,t-own[idx],checks,0,idx)for t,stage,idx,n,pair,calls,checks in raw if stage=='done']
 lastCall,lastPair=0,0
 out=[]
 for pi,p in enumerate(r['pages'][:5]):
  start=p['start'];end=start+p['metrics']['full']
  group=[row for row in native if start-3<=row[0]<=end+4 and row[-1]!=1]
  if pi==0:
   baseline=[row for row in native if row[-1]==1]
   if baseline:lastCall,lastPair=baseline[-1][1:3]
  a=[o for o in audit if start<=o['at']<=end]
  paired=max([row[2]for row in group],default=lastPair)
  calls=max([row[1]for row in group],default=lastCall)
  # Merge actual (or worker-observed) wall intervals. Do not add overlapping jobs twice.
  wall=[];uncovered=0
  for finish,_,_,_,dur,*rest in group:wall.append((max(start,finish-dur),min(end,finish)))
  cursor=start;total=0
  for first,last in sorted(wall):
   total+=max(0,last-max(first,cursor));cursor=max(cursor,last)
  out.append([key,p['name'],p['metrics']['full'],p['metrics']['first'],p['metrics']['full']-p['metrics']['first'],p['metrics']['full']-p['metrics']['body'],len(a),sum(x['group']for x in a),sum(bool(x['headingHash'])for x in a),len(group),calls-lastCall,paired-lastPair,round(100*(paired-lastPair)/max(1,calls-lastCall),1),sum(z[5] for z in group),ms(total),ms(end-start-total)])
  lastCall,lastPair=calls,paired
 return out
def stage_tables(keys,name):
 stages_all=[(k,stages(k))for k in keys]
 cols=list(dict.fromkeys(k for _,row in stages_all for k in row))
 tsv(R/(name+'冷啟動.tsv'),[['測次']+cols]+[[k]+[row.get(c,'') for c in cols] for k,row in stages_all])
 timeline_rows=[v for k in keys for v in timeline(k)]
 tsv(R/(name+'雙路.tsv'),[['測次','頁','整頁','首段','後續','標題尾段','原生請求','群組請求','帶前文','完成數','解碼步數','雙路步數','雙路占比%','獨立核對','原生忙碌','其餘時間']]+timeline_rows)
def arms():
 keys=[k.name[:-3]for k in sorted((B/'runs').glob('study-*-ok'),key=lambda p:p.stat().st_mtime)]
 if not keys:return
 cols=list(observations(keys[0]))
 rows=[['測次']+cols+['相對首個基線不同譯文數']]
 baseline=translated(read(B/'runs'/(keys[0]+'.json')))
 for k in keys:
  arm=translated(read(B/'runs'/(k+'.json')))
  assert set(arm)==set(baseline)
  different=sum(arm[v]!=baseline[v]for v in arm)
  obs=observations(k)
  rows.append([k]+list(obs.values())+[different])
  print(k,[obs[h]for h in ['英首段','英後續','日首段','日後續','長頁全文','忙碌','壓力最高']],different)
 tsv(R/'開發排程.tsv',rows)
 stage_tables(keys,'排程')
if __name__=='__main__':arms()
