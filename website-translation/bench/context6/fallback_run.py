"""Non-scored regression of one independent fix. Never launch blind questions for tuning."""
from lab import *
from fallback import freeze,out,root
from external_round import home_env
from functional import runner
from post_case import wire
def single_interrupt():
 # Keep the paired test unchanged. A single decoder must never emit a
 # paired batch. Exercise the same two tabs, cancellation and SPA change.
 original=runner()
 direct=(original/'direct-check.mjs').read_text()
 wait=next(s for s in direct.splitlines()if 'for(let i=0;i<600' in s)
 direct=direct.replace(wait,'').replace('assert.ok(report.shared)','assert.equal(report.shared,false)')
 check=(original/'fitness.mjs').read_text().replace('assert.ok(report.shared&&report.noReplay','assert.ok(!report.shared&&report.noReplay')
 sub=B/('single-'+hashlib.sha256((direct+check).encode()).hexdigest()[:12])
 if not sub.exists():
  shutil.copytree(original,sub)
  (sub/'direct-check.mjs').write_text(direct)
  (sub/'fitness.mjs').write_text(check)
 assert (sub/'direct-check.mjs').read_text()==direct and (sub/'fitness.mjs').read_text()==check
 return sub
def collect(which):
 solo=which not in ('paired','interrupt');phase='coverage' if which in ['paired','solo']else which
 js=harness()if phase=='coverage'else runner()
 if which=='interruptSingle':
  phase='interrupt';js=single_interrupt()
 for i in range(5):
  key='devlex-fallback-'+which+'-v'+str(i)
  path=B/'runs'/(key+'.json')
  ok=B/'runs'/(key+'-ok')
  if ok.exists():
   assert ok.read_text()==sha(path)
   return key,read(path)
  if not path.exists()and not path.with_suffix('.log').exists():break
 else:raise RuntimeError('Check previous attempts')
 opt=home_env()
 if solo:opt['VL_PAGE_PAIR']='0'
 if phase=='layout':opt['VL_REAL_LAYOUT']='1'
 r=run(key,'fallback',phase,app='fallrun',inputs=C/'additional.json',strict=False,extra=opt,runner=js)
 if phase=='coverage':
  assert len(r['pages'])==6
  for pg in r['pages']:
   m=pg['metrics']
   assert not pg['diff']and m['coverage']==m['total']==len(pg['rows'])
   assert all(row['value']and row['ms']is not None and row['lines']<=1 and not row['value'].endswith('…')and not row['clipped']for row in pg['rows'])
  assert len(r['pages'][3]['rows'])==44
  jp=[x for x in r['pages'][2]['rows']if x['prose']]
  inputs={obs['textHash']for obs in r['headingAudit']['rows']}
  assert len(jp)==9 and all(hashlib.sha256(s.encode()).hexdigest()in inputs for s in wire('fallback'))
  print(key,'residual kana',sum(bool(re.search('[ぁ-ヿ]',re.sub('田中様|木村様|高橋さん','',x['value'])))for x in jp),'long',r['pages'][3]['metrics']['coverage'],flush=True)
 ok.write_text(sha(path))
 print('Verified receipt',key,flush=True)
 return key,r
if __name__=='__main__':
 check();freeze()
 modes=['solo','paired','private','compat','interrupt','interruptSingle','scroll','layout']
 tasks=sys.argv[1:]or modes
 for mode in tasks:
  assert mode in modes
  collect(mode)
