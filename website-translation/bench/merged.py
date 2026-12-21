"""Pin the 298-file local visual build. Only write to a new isolated test directory."""
import hashlib,json,os,sys,zipfile,tempfile
from pathlib import Path
def sha(blob):return hashlib.sha256(blob).hexdigest()
src=Path(sys.argv[1]).resolve()
expected=sys.argv[2]
D=Path(os.environ['D'])
W=Path(os.environ['W'])
ref=D/'release/VocaLume-4.7.1-網站翻譯.zip'
assert sha(src.read_bytes())==expected and sha(ref.read_bytes())=='f242c100844123451a29b6bac2d3bd9950b541af551aca05cbffa75552800f3d'
allow={'caption-window.css','content.css','popup.css','popup.html','popup.js','reader/content.js','reader/pdf.css','reader/popup.css','social-content.css','ui-messages-ja.mjs','ui-messages-ko.mjs','ui-messages-zh-cn.mjs','ui-messages.mjs','x-content.css'}
if len(sys.argv)>3:
 parent=json.loads((D/'validation'/(sys.argv[3]+'.json')).read_text())
 ref=Path(parent['archive'])
 assert sha(ref.read_bytes())==parent['sha256']
 allow={'caption-window.js','popup-locale.mjs','popup.js','reader/messages.js','reader/popup.mjs','translation-guards.js'}
def outside_toolbar_css(data):
 a=data.index(b':host{all:initial',data.index(b'function uiRoot()'))
 b=data.index(b'</style>',a)
 return data[:a],data[b:]
def files(z):return sorted(n for n in z.namelist() if not n.endswith('/'))
with zipfile.ZipFile(src) as z,zipfile.ZipFile(ref) as baseline:
 assert len(files(z))==len(set(files(z)))==298 and files(z)==files(baseline)
 assert json.loads(z.read('manifest.json'))['version']=='4.7.1'
 differences=[n for n in files(z) if z.read(n)!=baseline.read(n)]
 assert set(differences)<=allow,differences
 assert outside_toolbar_css(baseline.read('reader/content.js'))==outside_toolbar_css(z.read('reader/content.js'))
 target=Path(tempfile.mkdtemp(dir=W/'tmp',prefix='merged-'))/'extension'
 for n in files(z):
  assert not Path(n).is_absolute() and '..' not in Path(n).parts
  p=target/n
  p.parent.mkdir(parents=True,exist_ok=True)
  p.write_bytes(z.read(n))
  if z.getinfo(n).external_attr>>16&0o111:p.chmod(0o755)
 assert sha(src.read_bytes())==expected
 assert all((target/n).read_bytes()==z.read(n) for n in files(z))
 print(json.dumps({'archive':str(src),'sha256':expected,'baseline':sha(ref.read_bytes()),'count':len(files(z)),'different':differences,'readerLogicIdentical':True,'testPath':str(target)},indent=1,ensure_ascii=False))
