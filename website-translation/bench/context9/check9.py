"""All suites for one candidate, four at a time at low priority. Logs stay in the lab tree."""
import os,sys
from pathlib import Path
import pack9
from pack9 import pack8,H
from check8 import *
from concurrent.futures import ThreadPoolExecutor
def run(flag,round):
 q=pack8.source([flag]);desktop=q/'desktop-app';ext=q/'extension'
 S=[('node',desktop,['node','node_modules/typescript/bin/tsc','--noEmit','-p','tsconfig.node.json']),
    ('web',desktop,['node','node_modules/typescript/bin/tsc','--noEmit','-p','tsconfig.web.json']),
    ('desktop',desktop,['node','node_modules/vitest/vitest.mjs','run','--maxWorkers=3']),
    ('extension',q,['node','--test','--test-concurrency=3',*sorted(str(t.relative_to(q))for t in (ext/'tests').glob('*.test.mjs'))])]
 S+=[(s,q,['node',str(Q/(s+'-tests.cjs')),str(q)])for s in ['grammar','linguistic','clause']]
 S.append(('scope',q,['node',str(N/'scope-tests.cjs'),str(q)]))
 S.append(('join',H,[sys.executable,'-B',str(H/'join/test.py')]))
 def one(item):
  test,cwd,cmd=item
  log=q/f'{round}-{test}.log'
  with log.open('xb')as fp:rc=sp.run(['nice','-n','10',*cmd],cwd=cwd,stdout=fp,stderr=sp.STDOUT,env=toolenv(q)).returncode
  text=re.sub(r'\x1b\[[0-9;]*m','',log.read_text(errors='replace'))
  st=[s.strip()for s in text.splitlines()if re.search(r'(^[#ℹ] (pass|fail|skipped|tests|cancelled) |^\s*(?:Tests|Test Files)\s+|^P(?:assed|ASS) )',s)]
  return [test,rc,sha(log),' · '.join(s for s in st if len(s)<160)]
 with ThreadPoolExecutor(3)as pool:rec=list(pool.map(one,S))
 for r in rec:print(r[0],r[1],r[3],flush=True)
 write(D/'validation/語境九/開發'/f'原始碼檢查-{flag}-{round}.tsv','\n'.join('\t'.join(map(str,r))for r in [['驗證','狀態碼','日誌 SHA256','摘要'],*rec])+'\n')
 print(q)
 sys.exit(any(r[1]for r in rec))
if __name__=='__main__':run(*sys.argv[1:])
