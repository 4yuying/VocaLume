"""Privacy and disclosure controls for builds that send neighbouring short lines together.
The round 7 test looked up a request by the hash of its whole text, so it cannot see a line
inside a joined request. Here the audit also hashes every line, and every line sent must
come from text the page is allowed to send. The isolation cases themselves are unchanged.
The first English run used a general reminder without a value. The dispatch rule, unchanged
since round 7, allows such a sentence, so the example was wrong and now carries a value.
usage: private9.py PREFIX TAG [long|short|en|shield ...]"""
import os,sys,shutil,hashlib
from pathlib import Path
H=Path(__file__).resolve().parents[1]/'context9'
os.environ.setdefault('TMPDIR','/Volumes/VLWeb7/tmp')
sys.path[:0]=[str(H),str(H.parent/'context8'),str(H.parent/'context7')]
import controls8,place9,run8,dev9
from controls8 import *
place9.use();run8.ready=dev9.lenient
def once(s,a,b):
 assert s.count(a)==1,(s.count(a),a);return s.replace(a,b)
AUDIT=("textHash:hash(m.text),","textHash:hash(m.text),lineHashes:m.text.split('\\n').map(hash),")
def driver(base,edits):
 key=hashlib.sha256((base.name+repr(edits)).encode()).hexdigest()[:12];out=X/('private9-'+key)
 if not out.exists():
  duplicate(base,out)
  for name,changes in edits.items():
   s=(out/name).read_text()
   for a,b in changes:s=once(s,a,b)
   (out/name).write_text(s)
 return out
def private_edits():
 src=(versioned(scoped())/'fitness.mjs').read_text()
 fill=next(l for l in src.splitlines()if'const fillers='in l)
 return {'quality/audit.mjs':[AUDIT],'fitness.mjs':[
  ("    const previous='週末には庭園の奥で小さな展示会が開かれる予定です。'\n","""    const set=process.env.VL_PRIVATE_SET, en=set==='en'
    const previous=en?'A small show will open at the back of the garden this weekend.':'週末には庭園の奥で小さな展示会が開かれる予定です。'
"""),
  ("    const target='この展示会には近所の子どもたちが作った作品が並びます。'\n","""    const target=en?'It will display work made by children who live nearby.':set==='long'?
      'この展示会には近所の子どもたちが作った作品が並び、会場の入り口では、絵の具の使い方や材料の集め方を説明した手書きの案内も配られるので、初めて来る人でも順番に見て回りながら、作った人の工夫をゆっくり楽しむことができます。':
      'この展示会には近所の子どもたちが作った作品が並びます。'
"""),
  ("    const other='職員が案内する別の建物には、ゆったり休める場所もある。'\n","    const other=en?'Staff will guide you to another building with a place to rest.':'職員が案内する別の建物には、ゆったり休める場所もある。'\n"),
  (fill,fill.replace('const fillers=','const fillers=en?[\'You can also draw in the courtyard after lunch.\',\'Cross the little bridge to get back to the station.\',\'This place is busiest in the autumn.\',\'There is a new bench under the tree.\',\'The gate opens early in the morning.\',\'Bring a hat if it is sunny.\',\'The café sells tea and cake.\',\'Dogs may walk on the outer path.\']:')),
  ("?'口座の名義と暗証番号を記録するのはやめてください。':previous","?(en?'Your account password is garden-4821.':'口座の名義と暗証番号を記録するのはやめてください。'):previous"),
  ("      const html=header('ja')+'<main><article'","      const html=header(en?'en':'ja')+'<main><article'"),
  ("<h1>庭園の催しについて</h1>","<h1>'+(en?'Events in the garden':'庭園の催しについて')+'</h1>"),
  ("      const row=lines.find(l=>l.textHash===hash(target))\n","""      const row=lines.find(l=>l.lineHashes.includes(hash(target)))
      const barred=['hidden','private','editor','sensitive','covered'].includes(kind)
      const allowed=new Set([en?'Events in the garden':'庭園の催しについて',target,...fillers,...(barred?[]:[prior])].map(hash))
      const foreign=lines.flatMap(l=>[...l.lineHashes,l.headingHash]).filter(h=>h&&!allowed.has(h))
      assert.deepEqual(foreign,[],kind+' sent a line from outside the visible article')
      const joined=row&&row.lineHashes.length>1
      const sizes=lines.map(l=>l.lineHashes.length)
"""),
  ("      const proof={name:kind,","      const proof={name:kind,set,joined,sizes,"),
  ("      assert.equal(row.headingHash,kind==='allowed'||kind==='other-tab'?hash(prior):null,kind)\n","""      // Japanese joined requests never carry a reference. English ones carry an approved one
      // in the hybrid only. The plain Sakutto port turns references off, joined or not, so it must send none.
      assert.equal(row.headingHash,(kind==='allowed'||kind==='other-tab')&&!process.env.VL_PACK_PLAIN&&(en||!joined)?hash(prior):null,kind)
"""),
  ("lines.some(l=>l.textHash===hash(prior)||l.headingHash===hash(prior)),kind)","lines.some(l=>l.lineHashes.includes(hash(prior))||l.headingHash===hash(prior)),kind)"),
  ("        const peer=seen.find(l=>l.textHash===hash(target))\n","        const peer=seen.find(l=>l.lineHashes.includes(hash(target)))\n"),
  ("        assert.equal(peer.headingHash,hash(other))\n","        assert.equal(peer.headingHash,!process.env.VL_PACK_PLAIN&&(en||peer.lineHashes.length===1)?hash(other):null)\n"),
  ("        assert.ok(!seen.some(l=>l.headingHash===hash(prior)||l.textHash===hash(prior)))\n","        assert.ok(!seen.some(l=>l.headingHash===hash(prior)||l.lineHashes.includes(hash(prior))))\n"),
 ]}
def shield_edits():
 return {'quality/audit.mjs':[AUDIT],'shield.mjs':[
  ("  const point=report.headingAudit.rows.length\n","  await save()\n  const point=report.headingAudit.rows.length\n"),
  ("sent.flatMap(r=>[r.textHash,r.headingHash])","sent.flatMap(r=>[...r.lineHashes,r.headingHash])"),
  ("!sent.some(v=>v.textHash===h)","!sent.some(v=>v.lineHashes.includes(h))"),
  ("restored,requests:sent.length})","restored,requests:sent.length,sizes:sent.map(r=>r.lineHashes.length)})")]}
def main(prefix,tag,sets):
 bad=[]
 for s in sets:
  label=f'{prefix}-{s}';mode='shield'if s=='shield'else'private'
  try:
   js=driver(shield_driver(),shield_edits())if s=='shield'else driver(versioned(scoped()),private_edits())
   if not(X/f'runs/{label}-load.json').exists():launch(label,tag,mode,js=js,extra={'VL_REAL_LAYOUT':'1','VL_PRIVATE_SET':s,**({'VL_PACK_PLAIN':'1'}if re.search('-b[0-9]*$',tag)else{})})
   r=read(X/f'runs/{label}.json');assert not r.get('error')
   if s=='shield':
    assert len(r['pages'])==2
    for d in r['pages']:
     print(s,d['name'],'protected',d['protectedHits'],'missing',d['missing'],'unknown',len(d['unknown']),'restored',d['restored'],'sizes',d['sizes'],flush=True)
     assert not any((d['protectedHits'],d['missing'],d['unknown']))and d['restored']and not d['state']['failed']and d['state']['done']==len(d['publicRows'])
   else:
    assert len(r['pages'])==15
    if s=='long':assert not any(p.get('joined')for p in r['pages'])
    else:assert any(p.get('joined')for p in r['pages'])
   assert r['headingAudit']['invalid']==0
   print('Checked',s,'pages',len(r['pages']),'joined targets',sum(bool(p.get('joined'))for p in r['pages']),flush=True)
  except Exception as e:bad.append(s);print('FAILED',s,type(e).__name__,str(e)[:300],flush=True)
 return bool(bad)
if __name__=='__main__':
 if sys.argv[1]=='prepare':print(driver(shield_driver(),shield_edits()),driver(versioned(scoped()),private_edits()))
 else:sys.exit(main(sys.argv[1],sys.argv[2],sys.argv[3:]or['long','short','en','shield']))
