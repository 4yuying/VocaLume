from pathlib import Path
import difflib,os,subprocess
os.chdir(Path(__file__).resolve().parents[1])
name='extension/reader/content.js'
root=Path(os.environ.get('W','/Volumes/VLWeb471'))/'early/preScreen'
patch=Path('網站翻譯-首屏增量.patch')
old=(root/name).read_text()
new=(Path('source')/name).read_text()
patch.write_text('diff --git a/'+name+' b/'+name+'\n'+''.join(difflib.unified_diff(old.splitlines(True),new.splitlines(True),'a/'+name,'b/'+name)))
subprocess.run(['git','-C',str(root),'apply','--check',str(patch.resolve())],check=True)
