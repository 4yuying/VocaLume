from variants import *
scripts=B/'desktop-app/scripts'
headers=W/'metal-duo/headers'
def instrument(s):
 ready='if(lanes>2)std::cout' if 'if(lanes>2)std::cout' in s else 'std::cout<<"ready"<<std::endl;'
 s=change(s,'static void require(bool good) {','#include "time.inc"\nstatic void require(bool good) {')
 for token,mark in [('ggml_backend_load_all_from_path(argv[2]);','openTiming();'),('auto mp=llama_model_default_params();','stamp("backend");'),('auto *v=llama_model_get_vocab(model);','stamp("model");'),('auto *ctx=llama_init_from_model(model,cp);','stamp("context-start");'),('int rc=0;','stamp("context-end");'),(ready,'stamp("ready");'),('q.limit=[job[@"limit"] intValue];','stamp("receive",q.id);'),('std::cout<<q.id<<" "<<status','stamp(status,q.id,q.count,shared,calls,q.checks);'),('if(q.next==tag||','if(q.count==0)stamp("first",q.id,q.prompt.size(),shared,calls,q.checks);\n            if(timingLog && q.id<=3)std::fflush(timingLog);')]:
  s=change(s,token,mark+'\n        '+token)
 s=change(s,'llama_free(ctx);llama_model_free(model);','if(timingLog)std::fclose(timingLog);\n        llama_free(ctx);llama_model_free(model);')
 s=change(s,'q.id=-1;','if(timingLog)std::fflush(timingLog);\n        q.id=-1;')
 return s
def variant(tag):
 s=(scripts/'plamo-page.mm').read_text()
 if tag in ('wide3','wide4'):
  from wide_ts import cpp
  s=cpp(s,int(tag[-1]))
 if tag in ('three','four','threeflat','fourflat'):
  from wide import lanes
  s=lanes(s,3 if tag.startswith('three') else 4)
 if tag in ('flat','both','threeflat','fourflat'):
  s=change(s,'                if(q.cached.size()<q.header)end=std::min(end,q.header);','                // Fill a changed template and its literal payload in one call.')
 if tag in ('batch128','batch256'):
  n=tag[5:]
  s=change(s,'cp.n_batch=cp.n_ubatch=512;','cp.n_batch=512;cp.n_ubatch='+n+';')
 if tag in ('async','both'):
  s=change(s,'        int rc=0;','        std::ios::sync_with_stdio(false);\n        int rc=0;')
 if tag=='splitkv':s=change(s,'cp.kv_unified=true;','cp.kv_unified=false;')
 if tag=='packed':
  s=change(s,'            if(q.id<0 || (prep>=0 && prep!=s))continue;',"""            // Feed both prompts only up to (but excluding) their final scoring token.
            // Verification, the scoring pass and single pending tokens are still isolated.
            if(q.id<0)continue;
            const bool together=prep>=0 && !stream[0].feed && !stream[1].feed &&
              !stream[0].verify && !stream[1].verify && stream[0].id>=0 && stream[1].id>=0 &&
              stream[0].cached.size()+1<stream[0].prompt.size() && stream[1].cached.size()+1<stream[1].prompt.size();
            if(prep>=0 && prep!=s && !together)continue;""")
  s=change(s,"                if(q.cached.size()<q.header)end=std::min(end,q.header);","""                if(together)end=std::min(q.prompt.size()-1,q.cached.size()+256);
                else if(q.cached.size()<q.header)end=std::min(end,q.header);""")
 return s
def build(tag,measure=True):
 root=B/'build'/(tag+('' if measure else '-plain'))
 root.mkdir(exist_ok=True);dest=root/'plamo-page'
 src=root/'plamo-page.mm'
 s=variant(tag)
 if measure:
  s=instrument(s); shutil.copyfile(C/'time.inc',root/'time.inc')
 if src.exists():assert src.read_text()==s
 else:src.write_text(s)
 if dest.exists():return dest
 cache=B/'build/clang';cache.mkdir(exist_ok=True)
 rpath='@executable_path/../../app.asar.unpacked/node_modules/@node-llama-cpp/mac-arm64-metal/bins/mac-arm64-metal'
 cmd=['xcrun','clang++','-O3','-std=c++17','-fobjc-arc','-target','arm64-apple-macos14.0','-framework','Accelerate','-framework','Foundation','-I'+str(scripts),'-I'+str(headers/'include'),'-I'+str(headers/'ggml/include'),'-L'+str(lib),'-lllama.metal.v0.9.0','-lggml-base','-lggml.metal.v0.9.0','-Wl,-rpath,'+rpath,str(src),'-o',str(dest)]
 with (root/'compile.log').open('w')as log:sp.run(cmd,stdout=log,stderr=sp.STDOUT,check=True,env=dict(env(),HOME=str(B/'home'),CFFIXED_USER_HOME=str(B/'home'),CLANG_MODULE_CACHE_PATH=str(cache)))
 return dest
def install(which,tag,measure=True,original='base'):
 out=clone(which,original)
 exe=build(tag,measure)
 if sha(out/helper)!=sha(exe):
  assert sha(out/helper)==sha(B/original/helper)
  shutil.copyfile(exe,out/helper)
 print(which,sha(out/helper)[:14],flush=True)
 return out
if __name__=='__main__':
 for name in sys.argv[1:]:install('n'+name,name)
