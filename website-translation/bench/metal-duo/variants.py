from pathlib import Path
import subprocess
p=Path('probe.mm').read_text()
p=p.replace('struct Trial {','struct Trial {\n    bool deviceSampling=false;')
# Keep aggregate initialization order.
p=p.replace('struct Trial {\n    bool deviceSampling=false;','struct Trial {').replace('    Lane stream[2];','    bool deviceSampling=false;\n    Lane stream[2];')
i=p.index('                    auto *scores=');j=p.index('                    bool stop=',i)
p=p[:i]+'''                    if (deviceSampling) {
                        q.next=llama_get_sampled_token_ith(ctx,q.output);
                        require(q.next>=0 && q.next<llama_vocab_n_tokens(v));
                    } else {
'''+''.join('    '+l for l in p[i:j].splitlines(True)).replace(' q.feed=true;','')+'''                    }
                    q.feed=true;
'''+p[j:]
p=p.replace('if(argc!=4)','if(argc!=5)').replace('auto cp=llama_context_default_params();','''auto cp=llama_context_default_params();
        const std::string mode=argv[4];
        if (mode=="unified") cp.kv_unified=true;
        llama_sampler *sampler=nullptr;
        llama_sampler_seq_config cfg{};
        if (mode=="sample") {
            if(n!=1)return 8;
            sampler=llama_sampler_chain_init(llama_sampler_chain_default_params());
            llama_sampler_chain_add(sampler,llama_sampler_init_greedy());
            cfg.seq_id=0; cfg.sampler=sampler;
            cp.n_samplers=1; cp.samplers=&cfg;
        }''').replace('cp.n_threads_batch=1;', 'cp.n_threads_batch=(mode=="threads"?2:1);')
p=p.replace('Trial trial{ctx,v,n,tag[0],bos[0]};','Trial trial{ctx,v,n,tag[0],bos[0],mode=="sample"};').replace('llama_free(ctx); llama_model_free(model);','llama_free(ctx); if (sampler) llama_sampler_free(sampler); llama_model_free(model);')
Path('variant.mm').write_text(p)
src=Path('run.py').read_text().replace("prefix='duo-'","prefix='config-'").replace("Path('last')","Path('last-config')")
src=src.replace("for index,lane in enumerate([1,2,2,1]):","""for index,mode in enumerate(sys.argv[1:]):
 assert mode in ['base','sample','threads','unified']
 lane=2 if mode=='unified' else 1""").replace("label=str(index+1)+'x'+str(lane)","label=str(index+1)+'-'+mode")
src=src.replace("'./duo-probe'","'./variant'").replace('str(lane)],text=True','str(lane),mode],text=True').replace('  assert proc.returncode==0, (label,proc.returncode)','  if proc.returncode!=0:\n   print("failed",label,proc.returncode,flush=True);continue')
# A missing backend sampler can reject a job before all input has been consumed.
src=src.replace('  proc.stdin.write(payload);proc.stdin.close()',"""  try:proc.stdin.write(payload);proc.stdin.close()
  except BrokenPipeError:pass""")
Path('config-run.py').write_text(src)
build=next(x for x in Path('prepare.sh').read_text().splitlines() if x.startswith('xcrun '))
subprocess.run(build.replace('probe.mm -o duo-probe','variant.mm -o variant').split(),check=True)
