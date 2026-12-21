"""Validate installed app numeric trace, derive intervals, preserve failures."""
from pathlib import Path
import json,sys
from datetime import datetime,timezone,timedelta
root=Path(__file__).resolve().parents[1]/'validation'/'安裝副本時序'
def numeric(obj):
 if isinstance(obj,dict):return all(numeric(x) for x in obj.values())
 if isinstance(obj,list):return all(numeric(x) for x in obj)
 return obj is None or type(obj) in (int,float)
rows=[]
for f in sorted(root.glob('[0-9][0-9].json')):
 r=json.loads(f.read_text());assert numeric(r)
 if 'panel' in r:continue
 if not r.get('ok'):
  print(f.stem,r.get('stage'),r.get('fault'),'incomplete',file=sys.stderr);continue
 assert (r['exit'],r['stage'],r['direct'],r['attempts'],r['starts'],r['coldOK'])==(0,7,1,0,1,1)
 assert len(r['flow'])==8 and len(r['passes'])==2
 for i,expected in enumerate([2,9,9,6,6,None,None,44]):
  row=r['flow'][i]
  if expected:assert row[1:3]==[expected,expected] and row[6:]==[0,0]
  else:assert row[2]==1
 for trace in r['passes']:
  t=trace['command'];dom=trace['dom'];s=trace['summary']
  assert trace['accepted']==1 and not trace['faults']
  assert s['firstFull']==dom['firstFull']-t and s['firstFull']==s['lastFull']
  assert all(row[3] and not row[5] for row in trace['coverage'])
  if trace['number']==2:
   assert len(trace['coverage'])==44
   assert r['flow'][-1][4]==max(row[2] for row in trace['coverage'] if row[1])
   assert r['flow'][-1][5]==max(row[2] for row in trace['coverage'])
  stamp=datetime.fromtimestamp(t/1e3,timezone(timedelta(hours=8))).strftime('%H:%M:%S.%f')[:-3]
  rows.append([f.stem, trace['number'],stamp,t-trace['start'],trace['ack']-t,s['firstBlock'],s['leadBlock'],s['worker'],s['app'],s['nativeStartEstimate'],s['nativeDurationUs']/1000,s['nativeReceipt'],s['preview'],s['firstFull'],dom['frames']-t,dom.get('atFrame','NA'),len(trace['worker']),len(trace['socket']),len(trace['native']),len(trace['coverage']),sum(q[1]for q in trace['coverage']),max((n[-1] for n in r['load']),default=0)])
print('輪次\t場景1冷2長\t指令時間台北\t測試起點至指令\t確認\t首次標記\t首段標記\t背景收到\tApp收到\t原生起點估計\t原生耗時\t完成日誌\t首段暫譯\t首段完成\t二次畫格\t當時可見\t背景件數\tApp件數\t原生日誌數\t完成區塊\t原首屏區塊\t同輪其他程序樣本峰值')
for row in rows:print(*row,sep='\t')
