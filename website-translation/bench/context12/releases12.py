"""Type checks and full suites for each release step after the split. Round 12's step added. usage: releases12.py ROUND [VERSION ...]"""
import sys,re
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'context10'))
import pack10
from check9 import *
R=X/'rel10';R.mkdir(exist_ok=True)
REPO=D.parent/'VocaLume-4.7.2/repo';V=D/'validation/語境十';S=V/'分版拆分';L=V/'直播補強'
STEPS=[('4.7.3',[D.parent/'VocaLume-4.7.2/分版核對/02-live-recovery-volume.patch']),('4.7.4',[S/'03a-controls-ui2-only.patch']),
 ('4.7.5',[S/'05-player-sound-floating.patch',L/'06-live-gaps.patch',L/'07-replay-after-end.patch']),('4.7.6',[S/'04-hy-terms.patch']),
 ('web',[S/'03b-page-pair.patch',V/'birch/修補-C.patch']),
 ('web-licence',[V/'授權標示/授權標示-C.patch',V/'授權標示/封裝授權檔-未建置驗證.patch']),
 ('web12',[D/'validation/語境十二/修補-G-疊在修補-C上.patch'])]
donor=X/'bridge8/candidate-cb873696fba5';rnd=sys.argv[1];rows=[['版本','tree','驗證','狀態碼','摘要']];bad=0
done=[]
for ver,ps in STEPS:
 done+=ps;q=R/ver
 if not q.exists():
  q.mkdir();sp.run(f"git -C '{REPO}' archive 93de0433 | tar -x -C '{q}'",shell=True,check=True)
  g=lambda *a:sp.run(['git',*a],cwd=q,check=True,capture_output=True,text=True).stdout.strip()
  g('init','-q');g('add','-Af','.')
  for p in done:g('apply','--index',str(p))
  (q/'tree').write_text(g('write-tree'))
  sp.run(['cp','-RP',str(donor/'desktop-app/node_modules'),str(q/'desktop-app/node_modules')],check=True)
  for n in('home','tmp'):(q/n).mkdir()
  for n in('previous','popup-locale.mjs','ui-language.d.mts','ui-language.mjs','ui-messages.mjs'):
   if not (q/n).exists():(q/n).symlink_to((donor/n).readlink()if hasattr(Path,'readlink')else __import__('os').readlink(donor/n))
 if len(sys.argv)>2 and ver not in sys.argv[2:]:continue
 d=q/'desktop-app'
 for name,cwd,cmd in [('node',d,['node','node_modules/typescript/bin/tsc','--noEmit','-p','tsconfig.node.json']),('web',d,['node','node_modules/typescript/bin/tsc','--noEmit','-p','tsconfig.web.json']),
   ('desktop',d,['node','node_modules/vitest/vitest.mjs','run','--maxWorkers=3']),('extension',q,['node','--test','--test-concurrency=3',*sorted(str(t.relative_to(q))for t in(q/'extension/tests').glob('*.test.mjs'))])]:
  log=q/f'{rnd}-{name}.log'
  with log.open('wb')as fp:rc=sp.run(['nice','-n','10',*cmd],cwd=cwd,stdout=fp,stderr=sp.STDOUT,env=toolenv(q)).returncode
  text=re.sub(r'\x1b\[[0-9;]*m','',log.read_text(errors='replace'))
  s=' · '.join(x.strip()for x in text.splitlines()if re.search(r'(^[#ℹ] (pass|fail|skipped|tests) |^\s*(?:Tests|Test Files)\s+)',x))
  rows.append([ver,(q/'tree').read_text()[:8],name,rc,s]);bad|=rc;print(*rows[-1],flush=True)
write(D/'validation/語境十二'/f'發版路線測試-{rnd}.tsv','\n'.join('\t'.join(map(str,r))for r in rows)+'\n')
sys.exit(bool(bad))
