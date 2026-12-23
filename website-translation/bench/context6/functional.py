from lab import *
def runner():
 raw=harness()
 name=hashlib.sha256(b''.join(t.read_bytes()for t in sorted((C/'controls').glob('*.mjs')))).hexdigest()[:10]
 path=B/('controls-'+name)
 if not path.exists():
  shutil.copytree(raw,path)
  s=(path/'suites.mjs').read_text()
  key="  if(mode==='blind'){"
  assert s.count(key)==1
  s=s.replace(key,"""  if(['compat','scroll','private','interrupt'].includes(mode)){
   const {exercise}=await import('./fitness.mjs')
   return exercise({report,open,wait,worker,save,out,api,vl})
  }
"""+key)
  (path/'suites.mjs').write_text(s)
  for t in (C/'controls').glob('*.mjs'):shutil.copyfile(t,path/t.name)
 return path
def exercise(arm,app,mark,modes):
 for mode in modes:
  label='check-'+mark+'-'+mode
  done=B/'runs'/(label+'-ok')
  if done.exists():continue
  try:
   r=run(label,arm,mode,app=app,strict=False,extra={'VL_REAL_LAYOUT':'1',**({'SHOTS':'1'} if mode=='layout' else {})},runner=runner())
   print(label,[(p['name'],p.get('metrics',{}).get('coverage')) for p in r['pages']],flush=True)
   done.write_text('passed harness')
  except Exception as e:print(label,str(e),flush=True)
if __name__=='__main__':
 check()
 arm,app,mark,*modes=sys.argv[1:]
 exercise(arm,app,mark,modes or ['layout','private','compat','interrupt','scroll'])
