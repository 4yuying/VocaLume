"""A single fresh browser when startup stopped before any measured page. All inputs byte-checked."""
from installed import *
wd=Path(pointer.read_text());orig=wd/'timing';fresh=wd/'timing-recovery'
assert not (installed/'核對完畢.json').exists() and not fresh.exists()
sealed=installed/'事前清單.json';info=read(sealed)
assert read(wd/'sealed.json')['hash']==sha(sealed) and info['identity']==identity() and info['attrs']==attributes()
assert [tuple(x)for x in info['sak']]==sakfiles()
assert all(sha(wd/'extension'/p)==v for p,v in info['extension'].items())
assert sha(C/'installed.py')==info['script'] and sha(C/'trial.py')==info['trial']
failed=orig/'3-sak.log';stalled=orig/'3-sak.json'
assert 'browser ready'not in failed.read_text()
if stalled.exists():
 a=read(stalled)
 assert not a['pages']and not a['network']and len(a['phases'])==3
 shutil.copyfile(stalled,installed/'第三輪啟動未進頁.json')
shutil.copyfile(failed,installed/'第三輪啟動未進頁.log')
for j in ['1-vl','2-vl','3-vl','1-sak','2-sak']:
 r=read(orig/(j+'.json'))
 assert not r.get('error') and len(r['pages'])==6
fresh.mkdir();(fresh/'quality').mkdir()
for mode in ('timing','blind'):
 for n,h in info['runners'][mode].items():
  assert sha(wd/mode/n)==h
  if mode=='timing':
   shutil.copyfile(wd/mode/n,fresh/n)
   assert sha(fresh/n)==h
t.base=delivery
code=inspect.getsource(t.run)
assert code.count("str(where/'extension')")==1
exec(code.replace("str(where/'extension')","str(work.parent/'extension')"),t.__dict__)
r=t.run(fresh,'3-sak','sak','timing')
print('第三輪補齊',len(r['pages']),sum(bool(x[2])for x in r['activity']),flush=True)
r=t.run(wd/'blind','replay','vl','blind')
assert len(r['pages'])==4
assert info['identity']==identity() and info['attrs']==attributes()
assert all(sha(wd/'extension'/p)==v for p,v in info['extension'].items())
assert [tuple(x)for x in info['sak']]==sakfiles()
results={str(p.relative_to(wd)):sha(p)for p in wd.rglob('*.json') if p.parent in (orig,wd/'blind')and p!=stalled}
results['timing-recovery/3-sak.json']=sha(fresh/'3-sak.json')
save(installed/'核對完畢.json',{'at':datetime.now().isoformat(),'identity':info['identity'],'attrs':attributes(),'zipFiles':298,'sourceCheck':sha(sealed),'results':results,'supplement':sha(Path(__file__)),'startup':sha(failed)})
print('交付檔案核對完成，重播一次。')
