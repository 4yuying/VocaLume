"""Small follow-ups for a parallel colour redesign already based on the initial web patch."""
from pathlib import Path
import difflib,os,subprocess
os.chdir(Path(__file__).resolve().parents[1])
root=Path(os.environ.get('W','/Volumes/VLWeb471'))/'early/preRestore'
def write(name,rels):
 p=Path(name+'.patch')
 with p.open('w') as out:
  for path in rels:
   rel='extension/'+path
   out.write('diff --git a/'+rel+' b/'+rel+'\n')
   old=(root/rel).read_text()
   new=(Path('source')/rel).read_text()
   if path=='reader/content.js':
    x=old.index('    const glossary = T.readingTerms')
    y=new.index('    const figure = !!owner')
    left=old[:x]+new[y:new.index('    const key = JSON.stringify([direction, local, source, glossary]')]+old[old.index('    const key = JSON.stringify([direction, local, source, glossary]'):]
    if name.endswith('跨段還原增量'):new=new.replace(new[y:new.index('    const key = JSON.stringify([direction, local, source, glossary]')],old[x:old.index('    const key = JSON.stringify([direction, local, source, glossary]')])
    else:new=left
   out.writelines(difflib.unified_diff(old.splitlines(True),new.splitlines(True),'a/'+rel,'b/'+rel))
 subprocess.run(['git','-C',str(root),'apply','--check',str(p.resolve())],check=True)
write('網站翻譯-跨段還原增量',['reader/content.js'])
write('網站翻譯-圖說增量',['reader/content.js','reader/text-tools.js','tests/reader.test.mjs'])
