"""Independent browser and reader checks. Do not use live accounts or pages."""
from lab import *
def cases(web):
 assert web in ('candidate','mixed','article','heading','protect','safe','lexicalb','lexicalc')
 home=B/'home'; ext=B/web/'extension'
 e=dict(env(),HOME=str(home),CFFIXED_USER_HOME=str(home),VL_EXTENSION=str(ext),CI='1')
 def run_one(cmd,dest):
  log=B/'logs'/dest
  if not log.exists():
   with log.open('x')as f:sp.run(cmd,env=e,cwd=B,stdout=f,stderr=sp.STDOUT,check=True)
  if dest.startswith('grid-'):assert 'privacy controls' in log.read_text()
  else:assert 'fail 0' in log.read_text()
  print(dest,log.read_text()[-185:],flush=True)
 run_one(['node','--test',str(C/'localization.test.mjs')],'localization-'+web+'.log')
 # No production tree is modified in order to supply the relative test imports.
 test=B/('test-reader-'+web)
 if not test.exists():
  sp.run(['cp','-cR',str(ext),str(test)],check=True)
  if not (test/'tests').is_dir():sp.run(['cp','-cR',str(B/'extension/tests'),str(test/'tests')],check=True)
 workflows=B/'.github/workflows';workflows.mkdir(parents=True,exist_ok=True)
 workflow=workflows/'beta.yml';source=W/'study4/.github/workflows/beta.yml'
 if not workflow.exists():shutil.copyfile(source,workflow)
 assert sha(source)==sha(workflow)
 names=['page-group','page-language','page-translation','reader','reader-shortcut','taiwan-chinese','text-toggle','translation-cancel','translation-guards','translation-policy','youtube-glossary']
 run_one(['node','--test','--test-concurrency=1',*[str(test/'tests'/(x+'.test.mjs'))for x in names]],'reader-full-'+web+'.log')
 js=B/'privacy-final.mjs'
 if not js.exists():shutil.copyfile(C/'privacy.mjs',js)
 assert sha(js)==sha(C/'privacy.mjs')
 run_one(['node',str(js),web,str(B/'runs'/('privacy-grid-'+web+'.json'))],'grid-'+web+'.log')
 assert all(x['pass']for x in read(B/'runs'/('privacy-grid-'+web+'.json')))
if __name__=='__main__':cases(sys.argv[1])
