"""Post-freeze experiment. Never modify the original 36 blind outputs or their marks."""
from lab import *
from variants import change
import difflib
HERE=Path(__file__).resolve().parent
def build():
 src=B/'candidate/extension';root=B/'lexicalb'
 if not root.exists():
  root.mkdir();sp.run(['cp','-cR',str(src),str(root/'extension')],check=True)
 dest=root/'extension'
 a='translation-guards.js';b='background.js'
 guard=(src/a).read_text()
 guard=change(guard,'  function inferredNames(text) {','  function inferredNames(text, japanesePage = false) {')
 guard=change(guard,"    for (const pattern of namePatterns) {\n      for (const match of text.matchAll(pattern)) {",r"""    // Keep the original text and offsets. Only the inferred-name matcher sees a boundary
    // where an ordinary Japanese compound starts. A real preceding honorific can still match.
    const scan = japanesePage ? text.replace(
      /(?<=[のながはにをとでも]|ている|ていた|した)様(?=(?:子|式|相|態|々|変わり)(?:$|[\s\p{P}がをにはでもとかのなだらる見し]))/gu,
      '\u0000'
    ) : text;
    for (const pattern of namePatterns) {
      for (const match of scan.matchAll(pattern)) {""")
 guard=change(guard,'  function nameSpans(value, glossary = []) {','  function nameSpans(value, glossary = [], japanesePage = false) {')
 guard=change(guard,' of inferredNames(text))',' of inferredNames(text, japanesePage))')
 guard=change(guard,'function protectNames(value, glossary = [], terminology = [])','function protectNames(value, glossary = [], terminology = [], japanesePage = false)')
 guard=change(guard,'spans = nameSpans(source, glossary);','spans = nameSpans(source, glossary, japanesePage);')
 bg=change((src/b).read_text(),"  const protectedText=protectNames(text,terms);","""  const japanesePage=!!pageRun && direction==='ja-zh' && !interactive && !liveCaption && !terms.length;
  const protectedText=protectNames(text,terms,[],japanesePage);""")
 patch=[]
 for f,s in [(a,guard),(b,bg)]:
  target=dest/f
  if target.read_text()!=s:
   assert sha(target)==sha(src/f)
   target.write_text(s)
  sp.run(['node','--check',str(target)],check=True,env=env())
  patch.extend(difflib.unified_diff((src/f).read_text().splitlines(True),s.splitlines(True),fromfile='a/extension/'+f,tofile='b/extension/'+f))
 # This intermediate browser-only arm is excluded from the proposed fix.
 p=B/'artifacts/extension-only.patch'
 if p.exists():assert p.read_text()==''.join(patch)
 else:p.write_text(''.join(patch))
 sp.run(['git','apply','--check','--whitespace=error',str(p)],cwd=B/'candidate',check=True,env=env())
 print('post-freeze study',sha(p))
if __name__=='__main__':build()
