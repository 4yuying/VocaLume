// Page pilot. Use the exact local tokenizer, with separate KV IDs and cancellation.
#define main reference_main
#include "plamo-metal.mm"
#undef main
#include "plamo-words.h"
#include <chrono>
#include <stdexcept>
#include <string>
#include <unistd.h>
#include <poll.h>
#include <thread>
static void require(bool good) {
    if (!good) throw std::runtime_error("invalid job, KV state or decoder failure");
}
static Tokens encode(const PlamoWords &words, NSString *value, bool special) {
    NSData *data=[value dataUsingEncoding:NSUTF8StringEncoding];
    if(!data.length || data.length>65536)return {};
    Tokens ids;
    if(!words.encode({(const char *)data.bytes,data.length},special,ids))return {};
    return ids;
}
struct Lane {
    int id=-1, limit=0, count=0, output=-1;

    Tokens cached, prompt;
    size_t header=0;
    std::chrono::steady_clock::time_point start;
    long worst=0;
    float minMargin=INFINITY;
    int marginAt=0;
    int checks=0, changed=0;
    Tokens replay;
    size_t cursor=0, verified=0;
    bool verify=false;
    llama_token original=0;

    llama_token next=0;
    bool feed=false;
};
struct PageDecoder {
    llama_context *ctx;
    const PlamoWords &words;
    llama_token tag, bos;

    const int lanes;
    Lane stream[4];
    llama_batch batch=llama_batch_init(512,0,1);
    ~PageDecoder(){ llama_batch_free(batch); }
    bool start(int s, NSDictionary *job) {
        Lane &q=stream[s];
        q.id=[job[@"id"] intValue];
        q.limit=[job[@"limit"] intValue];

        require(q.id>=0 && q.limit>0 && q.limit<=512);
        q.feed=false; q.count=0;
        q.start=std::chrono::steady_clock::now(); q.worst=0;
        q.verify=false; q.verified=0; q.replay.clear();
        q.checks=q.changed=0; q.minMargin=INFINITY; q.marginAt=0;
        q.prompt.clear();
        if (words.addBos) q.prompt.push_back(words.bos);
        q.header=q.prompt.size();
        bool header=true;
        for (NSArray *part in job[@"parts"]) {
            if (![part isKindOfClass:NSArray.class] || part.count!=2 ||
                ![part[0] isKindOfClass:NSString.class]) return false;
            if (![part[0] length]) continue;
            auto tokens=encode(words,part[0],[part[1] boolValue]);
            if(tokens.empty())return false;
            q.prompt.insert(q.prompt.end(),tokens.begin(),tokens.end());
            header=header && [part[1] boolValue];
            if(header) q.header=q.prompt.size();
        }
        if(q.prompt.empty() || q.prompt.size()>1536 || q.prompt.size()+q.limit>2048)return false;
        // Cache only the static leading template, never user text.
        if(q.header>=q.prompt.size())q.header=0;
        size_t prefix=0;
        while(prefix<q.header && prefix<q.cached.size() &&
              q.cached[prefix]==q.prompt[prefix]) ++prefix;
        require(llama_memory_seq_rm(llama_get_memory(ctx),s,(int)prefix,-1));
        q.cached.resize(prefix);
        return true;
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
    int calls=0, shared=0;
    void reply(int s,const char *status) {
        auto &q=stream[s];
        size_t keep=std::string(status)=="done"?q.header:0;
        require(llama_memory_seq_rm(llama_get_memory(ctx),s,(int)keep,-1));
        q.cached.resize(keep);
        q.prompt.clear();
        q.replay.clear();
        auto elapsed=std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now()-q.start).count();
        std::cout<<q.id<<" "<<status<<" "<<calls<<" "<<shared<<" "<<s<<" "<<elapsed<<" "<<q.worst<<" "<<q.minMargin<<" "<<q.marginAt<<" "<<q.checks<<" "<<q.changed<<std::endl;
        q.id=-1;
    }
    bool idle() const {
        for (const auto &lane:stream) if (lane.id>=0) return false;
        return true;
    }
    void accept(const std::string &line) {
        NSData *data=[NSData dataWithBytes:line.data() length:line.size()];
        NSDictionary *job=[NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
        require([job isKindOfClass:NSDictionary.class]);
        int id=[job[@"id"] intValue];
        if ([job[@"cancel"] boolValue]) {
            for(int s=0;s<lanes;++s) if(stream[s].id==id) reply(s,"cancelled");
            return;
        }
        require(id>0);
        int s=-1;
        for(int i=0;i<lanes;++i){
            require(stream[i].id!=id);
            if(s<0 && stream[i].id<0)s=i;
        }
        require(s>=0);
        const auto &parts=job[@"parts"];
        require([parts isKindOfClass:NSArray.class]);
        if(!start(s,job))reply(s,"standard");
    }
    void step() {
        batch.n_tokens=0;
        int check=-1;
        bool prefill=false;
        for(int s=0;s<lanes;++s) {
            auto &q=stream[s];
            if(q.id<0)continue;
            if(q.verify){check=s;break;}
            if(!q.feed)prefill=true;
        }
        int active=0;
        for(int s=0;s<lanes;++s){
            auto &q=stream[s]; q.output=-1;
            // Only combine ready inputs. Each token still has one sequence ID.
            // With a verifier in flight, a fresh prompt must wait for that lane.
            if(q.id<0 || batch.n_tokens>=512 ||
               (check>=0 ? s!=check : prefill && q.feed))continue;
            ++active;
            if(q.verify){
                // Preserve already emitted text. Replay this lane only, never
                // decode the other lane against these tokens.
                require(q.cursor<q.replay.size());
                // Recompute confirmed tokens together in this lane only. Leave
                // the last token as a separate, serial scoring step. Never
                // sample from the replayed prefix. Return to poll between
                // chunks to keep cancellation bounded.
                const size_t remaining=q.replay.size()-q.cursor;
                const size_t n=remaining>1 ? std::min<size_t>(32,remaining-1) : 1;
                for(size_t i=0;i<n;++i){
                    const auto token=q.replay[q.cursor++];
                    add(s,token,q.cursor==q.replay.size());
                }
            }
            else if(q.feed)add(s,q.next,true);
            else{
                auto end=std::min(q.prompt.size(),q.cached.size()+size_t(512-batch.n_tokens));
                // Fill the static template and the literal prompt in a single prefill.
                for(auto i=q.cached.size();i<end;++i)add(s,q.prompt[i],i+1==q.prompt.size());
            }
        }
        const auto t=std::chrono::steady_clock::now();
        require(batch.n_tokens>0 && llama_decode(ctx,batch)==0);
        ++calls; shared+=(active>=2);
        for(int s=0;s<lanes;++s){
            auto &q=stream[s]; if(q.output<0)continue;
            auto *scores=llama_get_logits_ith(ctx,q.output); require(scores!=nullptr);
            float best; vDSP_Length index;
            vDSP_maxvi(scores,1,&best,&index,words.size());
            require(std::isfinite(best));
            long micros=std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now()-t).count();
            q.worst=std::max(q.worst,micros);
            float left=-INFINITY, right=-INFINITY;
            auto count=(vDSP_Length)words.size();
            if(index) vDSP_maxv(scores,1,&left,index);
            if(index+1<count) vDSP_maxv(scores+index+1,1,&right,count-index-1);
            float margin=best-std::max(left,right);
            if(margin<q.minMargin){q.minMargin=margin;q.marginAt=q.count;}
            // On a close decision, replay the generated prefix serially,
            // one token at a time. Keep earlier validated KV positions and
            // check only before a token is emitted, never after it.
            // A logit difference of 0.04 means the two predicted
            // probabilities are within roughly 4% of each other.
            if(active>=2 && margin<0.04f){
                // The first token can now be a low-margin decision too. Rebuild
                // the entire original prompt in isolation in that case. Its
                // length must never count towards the generated-token cursor.
                size_t offset=q.feed ? q.prompt.size()+q.verified : 0;
                require(offset<q.cached.size());
                if(q.feed)require(q.cached.back()==q.next);
                else require(!q.count && !q.verified && q.cached==q.prompt);
                q.verify=true;
                q.original=(llama_token)index;
                ++q.checks;
                q.replay.assign(q.cached.begin()+offset,q.cached.end());
                q.cursor=0;
                q.cached.resize(offset);
                require(llama_memory_seq_rm(llama_get_memory(ctx),s,(int)offset,-1));
                continue;
            }
            if(q.verify) {
                q.changed+=(q.original!=(llama_token)index);
                if(q.feed)q.verified+=q.replay.size();
                q.replay.clear();
            }
            q.verify=false;
            q.next=(llama_token)index; q.feed=true;
            if(q.next==tag||q.next==bos||words.ends(q.next)){reply(s,"done");continue;}
            std::string part; require(words.piece(q.next,part));
            if(!part.empty()){
                NSData *piece=[NSData dataWithBytes:part.data() length:part.size()];
                std::cout<<q.id<<" t"<<[piece base64EncodedStringWithOptions:0].UTF8String<<std::endl;
            }
            if(++q.count>=q.limit)reply(s,"limit");
        }
    }
};
int main(int argc,char **argv){
    @autoreleasepool {
        if(argc!=4)return 1;
        // Read the word table beside the GPU set-up. The model itself then loads without one.
        std::unique_ptr<PlamoWords> table;
        std::thread reader([&]{table=PlamoWords::open(argv[1]);});
        struct Join{std::thread &t;~Join(){if(t.joinable())t.join();}} join{reader};
        ggml_backend_load_all_from_path(argv[2]);
        if(!ggml_backend_dev_by_type(GGML_BACKEND_DEVICE_TYPE_GPU))return 2;
        llama_backend_init();
        auto mp=llama_model_default_params();mp.n_gpu_layers=99;
        llama_model_kv_override plain[2]={};
        plain[0].tag=LLAMA_KV_OVERRIDE_TYPE_STR;
        std::strcpy(plain[0].key,"tokenizer.ggml.model");std::strcpy(plain[0].val_str,"no_vocab");
        mp.kv_overrides=plain;
        auto *model=llama_model_load_from_file(argv[1],mp);
        if(!model||llama_model_n_layer(model)!=16)return 3;
        auto *v=llama_model_get_vocab(model);
        reader.join();
        if(!table||(int64_t)table->size()!=llama_vocab_n_tokens(v))return 4;
        auto tag=encode(*table,@"<|plamo:tag|>",true),bos=encode(*table,@"<|plamo:bos|>",true);
        if(tag.size()!=1||bos.size()!=1)return 4;
        auto cp=llama_context_default_params();
        const char *requested=std::getenv("VL_PAGE_LANES");
        const int lanes=requested && std::string(requested)=="4" ? 4 :
                        requested && std::string(requested)=="3" ? 3 : 2;
        cp.n_ctx=2048*lanes;cp.n_seq_max=lanes;cp.kv_unified=true;
        cp.n_batch=cp.n_ubatch=512;cp.n_threads=cp.n_threads_batch=1;
        cp.flash_attn_type=LLAMA_FLASH_ATTN_TYPE_ENABLED;
        if(std::string(argv[3])=="q8")cp.type_k=cp.type_v=GGML_TYPE_Q8_0;
        auto *ctx=llama_init_from_model(model,cp);
        if(!ctx||llama_n_ctx(ctx)<cp.n_ctx)return 5;
        int rc=0;
        try {
            PageDecoder trial{ctx,*table,tag[0],bos[0],lanes};
            std::string input;
            if(lanes>2)std::cout<<"ready ready 0 0 "<<lanes<<std::endl;
            else std::cout<<"ready"<<std::endl;
            while(true){
                @autoreleasepool {
                    pollfd fd{STDIN_FILENO,POLLIN,0};
                    int ready=poll(&fd,1,trial.idle()?-1:0);
                    if(ready<0&&errno==EINTR)continue;
                    require(ready>=0);
                    if(ready>0){
                        char block[16384];
                        ssize_t n=read(STDIN_FILENO,block,sizeof(block));
                        if(!n)break;
                        if(n<0 && (errno==EAGAIN||errno==EINTR))continue;
                        require(n>0);
                        input.append(block,n);
                        while(true){
                            auto i=input.find('\n'); if(i==std::string::npos)break;
                            trial.accept(input.substr(0,i)); input.erase(0,i+1);
                        }
                        require(input.size()<262144);
                    }
                    if(!trial.idle())trial.step();
                }
            }
        }catch(const std::exception& e){std::cerr<<e.what()<<std::endl;rc=7;}
        llama_free(ctx);llama_model_free(model);llama_backend_free();
        return rc;
    }
}
