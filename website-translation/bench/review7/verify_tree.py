"""Offline Git proof. Only temporary indexes and objects are written."""
import sys,os,subprocess,tempfile,json,hashlib
from pathlib import Path
from checks import h,read
from paired import put

def replay(p,source,root):
 assert __debug__ and root.is_dir() and source.is_dir()
 archive=p.parents[2]
 ui=archive/'UI2'
 if not ui.is_dir():ui=archive.parent/'介面設計/全頁控制項/修補'
 plan=read(ui/'trees.json')['full'];spec=read(p/'修補核對.json')
 assert h(ui/'full.patch')==plan['sha256']==spec['sha256UI']
 assert plan['before']==spec['base'] and plan['after']==spec['uiTree']
 work=Path(tempfile.mkdtemp(prefix='site-tree-',dir=root))
 safe=dict(PATH=os.environ['PATH'],LANG='en_US.UTF-8',HOME=str(work),TMPDIR=str(work),GIT_OPTIONAL_LOCKS='0',GIT_CONFIG_NOSYSTEM='1',
   GIT_CONFIG_GLOBAL=os.devnull,GIT_INDEX_FILE=str(work/'index'),GIT_TERMINAL_PROMPT='0',GIT_NO_LAZY_FETCH='1',GIT_NO_REPLACE_OBJECTS='1')
 def git(*args):
  return subprocess.check_output(['git','-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','-c','core.autocrlf=false',*args],env=safe,cwd=source)
 objects=(source/git('rev-parse','--git-path','objects').decode().strip()).resolve()
 (work/'objects').mkdir()
 safe.update(GIT_ALTERNATE_OBJECT_DIRECTORIES=str(objects),GIT_OBJECT_DIRECTORY=str(work/'objects'))
 def apply(base,patch,relaxed=False):
  git('read-tree',base)
  for more in [['--check'],[]]:git('apply','--cached','--whitespace='+('nowarn' if relaxed else 'error'),*more,str(patch.resolve()))
  result=git('write-tree').decode().strip()
  if not relaxed:git('diff','--check',base,result)
  return result
 initial=apply(spec['base'],ui/'full.patch',True)
 assert initial==spec['uiTree']
 proof=[['起點','修補','結果 Git 樹','改動檔案數','SHA256']]
 proof.append([spec['base'],'full.patch',initial,plan['pathCount'],plan['sha256']])
 roots={'UI2':initial}
 for (a,b),delta in zip([('UI2','candidate'),('UI2','baseline'),('baseline','candidate')],spec['changes']):
  start=roots[a]
  patch=p/delta['file']
  assert h(patch)==delta['sha256']
  end=apply(start,patch)
  assert roots.setdefault(b,end)==end
  paths=set(git('diff','--no-ext-diff','--name-only','-z',start,end).decode().strip('\0').split('\0'))
  assert paths==set(delta['paths'])
  proof.append([start,patch.name,end,len(paths),h(patch)])
 for kind,tree in roots.items():
  target=p/'原始碼'/kind
  for f in target.rglob('*'):
   if f.is_file()and not f.name.startswith('.'):assert git('show',tree+':'+f.relative_to(target).as_posix())==f.read_bytes()
 keep=['extension/'+f for f in ('popup.js','popup.html','popup.css','reader/pdf.css','offscreen.js','manifest.json')]
 keep+=['desktop-app/'+f for f in ('package.json','src/main/hy-mt3-prompt.ts','src/main/live-stream.test.ts','src/renderer/components/SettingsPanel.tsx','src/renderer/components/settings-panel.css','src/renderer/components/settings/FittingSelect.tsx','src/main/window-manager.ts')]
 records=[['保持原樣的檔案','UI2 與兩個網站方案共同的 SHA256']]
 for name in keep:
  blobs=[git('show',tree+':'+name)for tree in roots.values()]
  assert len(set(blobs))==1 and blobs[0]
  records.append([name,hashlib.sha256(blobs[0]).hexdigest()])
 put(p/'比較/完整樹核對.tsv',proof)
 put(p/'比較/介面與直播檔案.tsv',records)
 print('Replayed',len(proof)-1,'patches and checked',len(records)-1,'unchanged files',roots)
if __name__=='__main__':replay(*(Path(x).resolve()for x in sys.argv[1:]))
