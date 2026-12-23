"""Run local suites in a disposable tree. Never use a user's browser or model."""
from pack8 import *
from build7 import toolenv
def check(name,round,*flags):
 assert re.fullmatch('[a-z0-9-]+',round)
 if name=='dev':
  p=Z/'開發'
  q=source(list(flags))
 else:
  assert not flags
  p=Study(name).P
  info=read(p/'修補核對.json');q=source(info['flags'])
  for file in (p/'原始碼/candidate').rglob('*'):
   if file.is_file()and not file.name.startswith('.'):assert sha(file)==sha(q/file.relative_to(p/'原始碼/candidate'))
 print('Match',q.name,flush=True)
 cmd=lambda tool,main:['node','node_modules/typescript/bin/tsc','--noEmit','-p','tsconfig.'+tool+'.json','--tsBuildInfoFile','../'+main+'.tsbuildinfo']
 desktop=q/'desktop-app';ext=q/'extension'
 suites=[('node',desktop,cmd('node','node')),('web',desktop,cmd('web','web')),('desktop',desktop,['node','node_modules/vitest/vitest.mjs','run','--maxWorkers=2']),('extension',q,['node','--test','--test-concurrency=2',*sorted(str(t.relative_to(q))for t in (ext/'tests').glob('*.test.mjs'))])]
 suites.extend((s,q,['node',str(Q/(s+'-tests.cjs')),str(q)])for s in ['grammar','linguistic','clause'])
 suites.append(('scope',q,['node',str(N/'scope-tests.cjs'),str(q)]))
 if (N/'link-tests.cjs').exists():suites.append(('context',q,['node',str(N/'link-tests.cjs'),str(q)]))
 if name=='dev':
  suites=[suites[0],('pagejobs',desktop,['node','node_modules/vitest/vitest.mjs','run','--maxWorkers=2','src/main/page-pair.test.ts','src/main/companion-scheduler.test.ts','src/main/extension-companion.test.ts'])]
 rec=[]
 for test,cwd,command in suites:
  log=q/(round+'-'+test+'.log')
  print('Testing',test,flush=True)
  if (q/(round+'-'+test+'-state')).is_file():
   rc=int((q/(round+'-'+test+'-state')).read_text())
  else:
   with log.open('xb')as fp:
    proc=sp.run(command,cwd=cwd,stdout=fp,stderr=sp.STDOUT,env=toolenv(q))
    rc=proc.returncode
   write(q/(round+'-'+test+'-state'),str(rc))
  text=re.sub(r'\x1b\[[0-9;]*m','',log.read_text(errors='replace'))
  status=[s.strip() for s in text.splitlines() if re.search(r'(^[#ℹ] (pass|fail|duration_ms|skipped|tests|cancelled|todo) |^\s*(?:Tests|Test Files)\s+|^Passed \d+)',s)]
  status=[s for s in status if len(s)<160 and '/'not in s]
  rec.append([test,rc,sha(log),' · '.join(status)])
  print(test,rc,*status[-8:],flush=True)
 tsv(p/('原始碼檢查-'+round+'.tsv'),[['驗證','狀態碼','日誌 SHA256','摘要'],*rec])
 if any(r[1]for r in rec):sys.exit(1)
if __name__=='__main__':check(*sys.argv[1:])
