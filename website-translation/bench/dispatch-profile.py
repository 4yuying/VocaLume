"""Produce a single optional patch in memory from the frozen extension."""
from pathlib import Path
import sys,difflib,hashlib
d=Path(__file__).resolve().parents[1]
p='extension/background.js'
orig=(d/'直連候選/release'/p).read_text()
changes=[
('async function localTranslation(text,direction,timeout=60000,glossary=[],liveCaption=false,interactive=false,onPreview,pageRun){\n const epoch=translationEpoch;\n const configured=await settings();checkTranslation(epoch);',
 'async function localTranslation(text,direction,timeout=60000,glossary=[],liveCaption=false,interactive=false,onPreview,pageRun,readerProfile){\n const epoch=translationEpoch;\n const configured=readerProfile??await settings();checkTranslation(epoch);'),
('async function translateSingle(text,direction,priority=false,configured,glossary=[],onPreview,pageRun){',
 'async function translateSingle(text,direction,priority=false,configured,glossary=[],onPreview,pageRun,readerProfile){'),
('localTranslation(text,direction,LOCAL_LOAD_MS,terms,false,priority,onPreview,pageRun);',
 'localTranslation(text,direction,LOCAL_LOAD_MS,terms,false,priority,onPreview,pageRun,readerProfile);'),
('  // A Latin prose paragraph often exceeds the chat budget.',
 '''  // Use the same writing preferences as this reader request's cache key.
  // Keep the snapshot local to this job, without copying provider settings.
  const readerProfile=reading&&!priority&&configured.speechMode==='desktop'
   ?{writingStyle:configured.writingStyle,writingQuality:configured.writingQuality}:undefined;
  // A Latin prose paragraph often exceeds the chat budget.'''),
('LOCAL_LOAD_MS,glossary,false,priority,onPreview,typeof reading==="string"?reading:undefined);',
 'LOCAL_LOAD_MS,glossary,false,priority,onPreview,typeof reading==="string"?reading:undefined,readerProfile);'),
('translateSingle(part,direction,priority,configured,glossary,show,typeof reading==="string"?reading:undefined);',
 'translateSingle(part,direction,priority,configured,glossary,show,typeof reading==="string"?reading:undefined,readerProfile);')]
new=orig
for before,after in changes:
 assert new.count(before)==1
 new=new.replace(before,after)
diff='diff --git a/'+p+' b/'+p+'\n'+''.join(difflib.unified_diff(orig.splitlines(True),new.splitlines(True),'a/'+p,'b/'+p))
if sys.argv[1:]==['test']:
 assert (d/'修訂/增量/直連候選-單次讀取網頁設定.patch').read_text()==diff
 sys.stdout.write(new)
else:sys.stdout.write(diff)
