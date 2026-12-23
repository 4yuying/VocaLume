from desktop import *
def verify(tag,phase,tests):
 root=B/'build'/('desktop-'+tag)
 e=dict(env(),HOME=str(root/'home'),CFFIXED_USER_HOME=str(root/'home'),TMPDIR=str(root/'tmp'),CI='1',NPM_CONFIG_OFFLINE='true',npm_config_cache=str(root/'tmp/npm'))
 cmd=['node','node_modules/vitest/vitest.mjs','run','--maxWorkers=1',*tests]
 with (root/(phase+'.log')).open('w')as f:sp.run(cmd,env=e,cwd=root/'desktop-app',check=True,stdout=f,stderr=sp.STDOUT)
if __name__=='__main__':
 tag=sys.argv[1]
 assert tag in ['sense','final','wide3','wide4','sensewide3','sensewide4']
 args=dict(short=True,selftest=True,other=tag)
 prepare(tag,**args)
 verify(tag,'test-local',['src/main/page-sense.test.ts','src/main/page-capacity.test.ts','src/main/page-pair.test.ts','src/main/plamo-3-prompt.test.ts','src/main/extension-companion.test.ts','src/main/worker-pool.test.ts'])
 build(tag,**args)
 install_desktop('u'+tag,tag)
