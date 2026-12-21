// Offline only. Reuse tokenizer from a read-only copy of the local 4.7.1 helper.
#define main reference_main
#include "base.mm"
#undef main
#include <chrono>
#include <stdexcept>
#include <set>
#include <string>
using Clock = std::chrono::steady_clock;
static double elapsed(Clock::time_point start) {
    return std::chrono::duration<double,std::milli>(Clock::now()-start).count();
}
static void require(bool good) {
    if (!good) throw std::runtime_error("invalid job, KV state or decoder failure");
}
struct Lane {
    int id=-1, limit=0, stopAt=-1, count=0, output=-1, reuse=0;
    double begin=0, first=-1;
    Tokens cached, prompt;
    std::string bytes;
    llama_token next=0;
    bool feed=false;
};
struct Trial {
    llama_context *ctx;
    const llama_vocab *v;
    int lanes;
    llama_token tag, bos;
    Lane stream[2];
    llama_batch batch=llama_batch_init(512,0,1);
    ~Trial(){ llama_batch_free(batch); }
    void start(int s, NSDictionary *job, double begin) {
        Lane &q=stream[s];
        q.id=[job[@"id"] intValue];
        q.limit=[job[@"limit"] intValue];
        q.stopAt=[job[@"cancelAfter"] intValue];
        require(q.id>=0 && q.limit>0 && q.limit<=512);
        q.begin=begin; q.first=-1; q.feed=false; q.count=0;
        q.prompt.clear(); q.bytes.clear();
        if (llama_vocab_get_add_bos(v)) q.prompt.push_back(llama_vocab_bos(v));
        for (NSArray *part in job[@"parts"]) {
            if (![part[0] length]) continue;
            auto tokens=encode(v,part[0],[part[1] boolValue]);
            require(!tokens.empty());
            q.prompt.insert(q.prompt.end(),tokens.begin(),tokens.end());
        }
        require(!q.prompt.empty() && q.prompt.size()<=1536 && q.prompt.size()+q.limit<=2048);
        size_t prefix=0;
        while(prefix+1<q.prompt.size() && prefix<q.cached.size() &&
              q.cached[prefix]==q.prompt[prefix]) ++prefix;
        require(llama_memory_seq_rm(llama_get_memory(ctx),s,(int)prefix,-1));
        q.cached.resize(prefix); q.reuse=(int)prefix;
    }
    void add(int s, llama_token token, bool sample) {
        int b=batch.n_tokens++;
        require(b<512);
        auto &q=stream[s];
        batch.token[b]=token;
        batch.pos[b]=(llama_pos)q.cached.size();
        batch.n_seq_id[b]=1;
        batch.seq_id[b][0]=s;
        batch.logits[b]=sample;
        if (sample) q.output=b;
        q.cached.push_back(token);
    }
    NSDictionary *run(NSDictionary *request) {
        NSArray *jobs=request[@"jobs"];
        require(jobs.count>0 && jobs.count<=128);
        std::set<int> seen;
        for (NSDictionary *j in jobs) require(seen.insert([j[@"id"] intValue]).second);
        const bool firstAlone=[request[@"firstAlone"] boolValue];
        int pending=0, finished=0, steps=0, dual=0, prompts=0, mixed=0, tokens=0;
        double promptMs=0, genMs=0, mixedMs=0;
        NSMutableArray *rows=[NSMutableArray array];
        auto t0=Clock::now();
        while(finished<(int)jobs.count) {
            @autoreleasepool {
                int active=0, prefilling=0;
                batch.n_tokens=0;
                for (int s=0;s<lanes;s++) {
                    auto &q=stream[s];
                    q.output=-1;
                    if (q.id<0 && pending<(int)jobs.count && (!firstAlone || !s || finished))
                        start(s,jobs[pending++],elapsed(t0));
                    if (q.id<0) continue;
                    ++active;
                    if (q.feed) add(s,q.next,true);
                    else {
                        ++prefilling;
                        const auto end=std::min(q.prompt.size(),q.cached.size()+512/lanes);
                        for (auto i=q.cached.size();i<end;++i) add(s,q.prompt[i],i+1==q.prompt.size());
                    }
                }
                require(active && batch.n_tokens);
                ++steps; dual+=(active==2); tokens+=batch.n_tokens;
                auto stepStart=Clock::now();
                // Exactly one decoder invocation with disjoint position and sequence IDs.
                require(llama_decode(ctx,batch)==0);
                for (int s=0;s<lanes;++s) {
                    auto &q=stream[s];
                    if (q.output<0) continue;
                    auto *scores=llama_get_logits_ith(ctx,q.output);
                    require(scores!=nullptr);
                    float best; vDSP_Length index;
                    vDSP_maxvi(scores,1,&best,&index,llama_vocab_n_tokens(v));
                    require(std::isfinite(best));
                    q.next=(llama_token)index; q.feed=true;
                    bool stop=q.next==tag||q.next==bos||llama_vocab_is_eog(v,q.next);
                    if (!stop) {
                        char part[1024];
                        int n=llama_token_to_piece(v,q.next,part,sizeof(part),0,false);
                        require(n>=0);
                        q.bytes.append(part,n);
                        if (q.first<0) q.first=elapsed(t0);
                        ++q.count;
                    }
                    bool cancel=q.stopAt>0&&q.count>=q.stopAt;
                    if (!stop && !cancel && q.count<q.limit) continue;
                    NSString *status=cancel?@"cancel":(stop?@"done":@"limit");
                    NSData *value=stop&&!cancel?[NSData dataWithBytes:q.bytes.data() length:q.bytes.size()]:[NSData data];
                    [rows addObject:@{@"id":@(q.id),@"lane":@(s),@"start":@(q.begin),@"first":@(q.first),
                        @"end":@(elapsed(t0)),@"status":status,@"tokens":@(q.count),@"prefix":@(q.reuse),
                        @"prompt":@(q.prompt.size()),@"data":[value base64EncodedStringWithOptions:0]}];
                    if (!stop || cancel) {
                        require(llama_memory_seq_rm(llama_get_memory(ctx),s,0,-1));
                        q.cached.clear();
                    }
                    ++finished; q.id=-1;
                }
                if (prefilling==active) {++prompts; promptMs+=elapsed(stepStart);}
                else if (prefilling) {++mixed; mixedMs+=elapsed(stepStart);}
                else genMs+=elapsed(stepStart);
            }
        }
        return @{@"ms":@(elapsed(t0)),@"rows":rows,@"calls":@(steps),@"dual":@(dual),
                 @"prefill":@(prompts),@"mixed":@(mixed),@"tokens":@(tokens),@"prefillMs":@(promptMs),
                 @"mixedMs":@(mixedMs),@"genMs":@(genMs),@"perSeq":@(llama_n_ctx_seq(ctx))};
    }
};
int main(int argc,char **argv) {
    @autoreleasepool {
        if(argc!=4) return 1;
        int n=atoi(argv[3]); if(n!=1&&n!=2) return 2;
        ggml_backend_load_all_from_path(argv[2]);
        if(!ggml_backend_dev_by_type(GGML_BACKEND_DEVICE_TYPE_GPU)) return 3;
        llama_backend_init();
        auto mp=llama_model_default_params(); mp.n_gpu_layers=99;
        auto *model=llama_model_load_from_file(argv[1],mp);
        if(!model||llama_model_n_layer(model)!=16)return 4;
        auto *v=llama_model_get_vocab(model);
        auto tag=encode(v,@"<|plamo:tag|>",true), bos=encode(v,@"<|plamo:bos|>",true);
        if(tag.size()!=1||bos.size()!=1)return 5;
        auto cp=llama_context_default_params();
        cp.n_ctx=2048*n; cp.n_seq_max=n; cp.n_batch=cp.n_ubatch=512;
        cp.n_threads=cp.n_threads_batch=1; cp.flash_attn_type=LLAMA_FLASH_ATTN_TYPE_ENABLED;
        cp.type_k=cp.type_v=GGML_TYPE_Q8_0;
        auto *ctx=llama_init_from_model(model,cp);
        if(!ctx||llama_n_ctx_seq(ctx)<2048)return 6;
        int rc=0;
        try {
            Trial trial{ctx,v,n,tag[0],bos[0]};
            std::string line;
            while(std::getline(std::cin,line)) {
                @autoreleasepool {
                    NSData *data=[NSData dataWithBytes:line.data() length:line.size()];
                    id job=[NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
                    require([job isKindOfClass:NSDictionary.class]);
                    NSData *result=[NSJSONSerialization dataWithJSONObject:trial.run(job) options:0 error:nil];
                    require(result!=nil);
                    std::cout.write((const char *)result.bytes,result.length)<<std::endl;
                }
            }
        }catch(const std::exception& e) {std::cerr<<e.what()<<std::endl;rc=7;}
        llama_free(ctx); llama_model_free(model); llama_backend_free();
        return rc;
    }
}
