"""Verify every resulting byte in an empty directory. Never edit an existing repo."""
import pathlib,os,sys,json,hashlib,subprocess,tempfile
P=pathlib.Path
def h(f):return hashlib.sha256(f.read_bytes()).hexdigest()
def verify(local):
 spec=json.loads((local/'修補核對.json').read_text())
 products=['UI2','baseline','candidate']
 groups=[{f.relative_to(root).as_posix():f.read_bytes()for f in root.rglob('*')if f.is_file() and not f.name.startswith('.')}for root in [local/'原始碼'/name for name in products]]
 assert len(spec['changes'])==3
 for (a,b),change in zip([(0,2),(0,1),(1,2)],spec['changes']):
  src,dst=groups[a],groups[b]
  patch=local/change['file']
  assert h(patch)==change['sha256']
  assert set(change['paths'])=={k for k in src.keys()|dst.keys() if src.get(k)!=dst.get(k)}
  root=P(tempfile.mkdtemp(prefix='web7-check-'))
  for n,t in src.items():
   file=root/n;file.parent.mkdir(parents=True,exist_ok=True);file.write_bytes(t)
  env={'PATH':os.environ['PATH'],'HOME':str(root),'GIT_CONFIG_GLOBAL':os.devnull,'GIT_CONFIG_NOSYSTEM':'1','GIT_TERMINAL_PROMPT':'0'}
  for flags in [['--check'],[]]:
   subprocess.run(['git','-C',str(root),'-c','core.hooksPath='+os.devnull,'apply','--whitespace=error',*flags,str(patch.resolve())],env=env,check=True)
  actual={f.relative_to(root).as_posix():f.read_bytes()for f in root.rglob('*')if f.is_file()}
  assert actual==dst,change['file']
  print('OK',change['file'],len(change['paths']),change['sha256'])
if __name__=='__main__':verify(P(sys.argv[1]).resolve())
