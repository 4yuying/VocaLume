"""Apply exactly once to a fresh isolated APFS clone, generating a standalone diff for review."""
from helper import *
import difflib
target=q/'choice'
def step():
 assert not target.exists()
 for run in ('base','quick','reverse','control'):assert (R/(run+'.json')).exists()
 assert (R/'原生取消.json').exists()
 subprocess.run(['cp','-cR',q/'product',target],check=True)
 diff=[]
 def delta(a,b,name):
  diff.extend(difflib.unified_diff(a.splitlines(True),b.splitlines(True),fromfile='a/'+name,tofile='b/'+name))
 def change(p,x,y):
  s=p.read_text();assert s.count(x)==1,x
  p.write_text(s.replace(x,y))
 ext=target/'extension/reader'
 tools=ext/'text-tools.js';content=ext/'content.js'
 old=tools.read_text()
 remove=old[old.index('    // Use one short, visible, plain-text editorial heading'):old.index('\n  }\n\n  function readerParts')]
 change(tools,remove,"""    if (direction === 'ja-zh' && /(?:さん|ちゃん|くん|様|氏|さま|住所|番号|口座|連絡先|本名|氏名|秘密|鍵|勤務先)/u.test(original)) return '';
    return previousExcerpt(original, direction);""")
 change(tools,'  function articleHeading(',(C/'prose.inc').read_text()+'  function articleHeading(')
 change(tools,'previousExcerpt, articleHeading, readerParts,','previousExcerpt, articleHeading, refersBack, fluentProse, readerParts,')
 delta(old,tools.read_text(),'extension/reader/text-tools.js')
 old=content.read_text()
 change(content,"!priority && direction === 'en-zh' && owner?.matches('main > article > p')","!priority &&\n      (direction === 'en-zh' || (direction === 'ja-zh' && T.refersBack(source))) && owner?.matches('main > article > p')")
 change(content,'    return memo.get(key);',"""    // Apply only after the engine has validated every part. Keep the memo
    // and interactive/selection requests independent of the display style.
    const task = memo.get(key);
    if (!owner || page.mode !== 'bilingual' || priority || prose || !settings.desktop || settings.target !== 'zh' ||
        settings.glossary.length || glossary.length || !owner.matches('main > article > p') ||
        source.length > (direction === 'ja-zh' ? 230 : 420) ||
        owner.closest('[role],[aria-live],[contenteditable],aside,nav,footer,blockquote,[class*="chat" i],[class*="comment" i],[itemprop="comment"]') ||
        !['en-zh','ja-zh'].includes(direction)) return task;
    return task.then(value => {
      if (generation !== epoch || !extensionOn || !owner.isConnected || page.run !== run ||
          location.href !== page.route) throw new Error('cancelled');
      if (settings.glossary.length || owner.firstChild?.nodeType !== 3 || owner.firstChild.nodeValue.trim() !== source ||
          [...owner.childNodes].slice(1).some(n => n.nodeType !== 1 || !n.matches('span.vlr-tr[data-vlr]'))) return value;
      return T.fluentProse(value, source, direction);
    });""")
 delta(old,content.read_text(),'extension/reader/content.js')
 for p in [tools,content]:subprocess.run(['node','--check',p],check=True)
 if 'quick' in sys.argv:
  a=(native/'plamo-page.mm').read_text()
  b=(q/'plamo-page.mm').read_text().replace('one token at a time. Keep earlier validated KV positions and','scoring just the last token. Keep validated KV positions and')
  delta(a,b,'desktop-app/scripts/plamo-page.mm')
  shutil.copyfile(q/'compiled',target/binary)
  assert sha(q/'compiled')==sha(target/binary)
 (R/'獨立研究.patch').write_text(''.join(diff))
 subprocess.run(['git','apply','--check',R/'獨立研究.patch'],cwd=prior,check=True)
if __name__=='__main__':step()
