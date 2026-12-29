// Page decoder. Up to eight sequences share each Metal step, with separate KV IDs and cancellation.
//
// Step cost on Apple GPUs is a staircase, not a slope (M5, PLaMo 3 Q4_K_M, medians):
//   1–8 tokens 5.7–6.5 ms, 9–16 about 10 ms, 17–128 17.6–22.6 ms, 129–256 33.7–38.7 ms.
// ggml uses its small-batch kernels up to eight tokens, so eight lanes is the useful maximum. Larger
// batches pay for one block of weights per 128 tokens (32 without the tensor API), so a step never
// takes more than one block. Generating lanes always go first, and new prompts fill what is left.
//
// While no text is being written, the App may review a finished one. A tracing job reads the written
// text again, finds where the decoder hesitated between two tokens, and follows the other token until
// the wording meets the original. Scoring jobs then tell how likely a source is after each version.
// The jobs have their own sequences and never share a step with a text the reader is waiting for.
#define main reference_main
#include "plamo-metal.mm"
#undef main
#include <algorithm>
#include <chrono>
#include <deque>
#include <stdexcept>
#include <string>
#include <unistd.h>
#include <poll.h>
#include <array>
#include <map>
#include <vector>
#include <dispatch/dispatch.h>
#include <arm_neon.h>
static void require(bool good) {
    if (!good) throw std::runtime_error("invalid job, KV state or decoder failure");
}
constexpr int MAX_LANES=8, LANE_CELLS=2048, STEP_TOKENS=128;
// Every prompt block makes the lanes that are writing wait about 16 ms. While the reader watches one
// text appear (rank above zero: the opening paragraph, a selection), other prompts wait for its first
// WATCHED_TOKENS. Later the page as a whole gains more than that text loses.
constexpr int WATCHED_TOKENS=48;
// Reviewing: sequences of its own, jobs being read, output rows per step, tokens that must match for a
// version to have met the original, how much its length may differ, and the longest detour.
constexpr int REVIEW_SEATS=40, REVIEW_JOBS=16, REVIEW_ROWS=64, MEET_TOKENS=3, DETOUR=4, FORK_TOKENS=24, MAX_OPTIONS=6;
// One line per finished job is enough to see a slow lane. Never print text.
using Clock=std::chrono::steady_clock;
static long microseconds(Clock::time_point since) {
    return std::chrono::duration_cast<std::chrono::microseconds>(Clock::now()-since).count();
}
// The log of the sum of all exponentials. Values far below the best do not count at this precision.
static double normaliser(const float *x, int n, float best) {
    const float floor=best-18.0f;
    const float32x4_t low=vdupq_n_f32(floor);
    double sum=0;
    int i=0;
    for(;i+16<=n;i+=16){
        const float32x4_t a=vld1q_f32(x+i),b=vld1q_f32(x+i+4),c=vld1q_f32(x+i+8),d=vld1q_f32(x+i+12);
        const float32x4_t m=vmaxq_f32(vmaxq_f32(a,b),vmaxq_f32(c,d));
        if(vmaxvq_u32(vcgtq_f32(m,low))) for(int j=i;j<i+16;++j) if(x[j]>floor)sum+=std::exp(double(x[j]-best));
    }
    for(;i<n;++i) if(x[i]>floor)sum+=std::exp(double(x[i]-best));
    return best+std::log(sum);
}
struct Job {
    int id=-1, limit=0, rank=0;
    Tokens prompt;
    size_t header=0;
    // Review jobs: the first prompt token whose probability is wanted. A tracing job also names how
    // many versions to follow, and how close the runner-up has to be.
    size_t scored=0;
    int options=0;
    float ratio=1;
    Clock::time_point arrived;
    size_t cells() const { return prompt.size()+limit; }
};
struct Lane {
    Job job;
    int count=0, output=-1;
    // Tokens whose cells are in this sequence, in order.
    Tokens cached;
    long worst=0;
    llama_token next=0;
    bool feed=false;
    bool busy() const { return job.id>=0; }
    size_t missing() const { return job.prompt.size()-cached.size(); }
};
// One sequence of a review: a prompt being read (tracing, scoring), or a version being followed.
struct Review {
    enum Kind { none, trace, score, fork } kind=none;
    Job job;
    size_t cells=0;
    // Scoring: the sum so far. Fork: the change against the original.
    double sum=0;
    // Tracing: what each written token cost, and the close calls.
    struct Doubt { int at; float ratio; llama_token token; double chance; };
    std::vector<double> chance;
    std::vector<Doubt> doubts;
    // Fork
    int at=0, output=-1;
    Tokens text;
};
// Between steps a live fork has one token waiting to be fed. Its other
// tokens already occupy cells and must not be reserved a second time.
static constexpr size_t forkBudget(size_t cells, size_t written) {
    return cells+FORK_TOKENS-(written-1);
}
static_assert(forkBudget(100,1)==100+FORK_TOKENS && forkBudget(107,8)==forkBudget(100,1),
              "advancing a fork must not grow its original KV reservation");

struct Version { int from, to; double gain; float ratio; Tokens text; };
// A traced text whose versions are still being followed.
struct Look { Tokens text; std::vector<double> chance; int open=0; std::vector<Version> found; };
struct Row { int batch, seat; size_t at; };
struct PageDecoder {
    llama_context *ctx;
    const llama_vocab *v;
    llama_token tag, bos;
    const int lanes, seats, watched;
    const size_t cells;
    const int reviews;
    // One seat more than there are lanes, for a watched text that arrives while the page fills them.
    Lane stream[MAX_LANES+1];
    // Arrived, but every lane or the shared cache is taken.
    std::deque<Job> waiting;
    // Reviews follow the seats in sequence numbering. The last sequence keeps their common template.
    Review review[REVIEW_SEATS];
    std::map<int,Look> looks;
    std::deque<Job> unread;
    Tokens preface;
    std::vector<Row> rows;
    llama_batch batch=llama_batch_init(STEP_TOKENS,0,1);
    int calls=0, shared=0;
    ~PageDecoder(){ llama_batch_free(batch); }

    bool parse(NSDictionary *source, Job &job) {
        job.id=[source[@"id"] intValue];
        job.limit=[source[@"limit"] intValue];
        job.rank=[source[@"rank"] intValue];
        job.arrived=Clock::now();
        const int scored=[source[@"score"] intValue];
        NSString *written=[source[@"written"] isKindOfClass:NSString.class]?source[@"written"]:nil;
        const bool reading=scored>0 || written;
        require(job.id>=0 && (reading || (job.limit>0 && job.limit<=512)));
        if (llama_vocab_get_add_bos(v)) job.prompt.push_back(llama_vocab_bos(v));
        job.header=job.prompt.size();
        bool header=true;
        const int total=(int)[source[@"parts"] count];
        int seen=0;
        for (NSArray *part in source[@"parts"]) {
            if (![part isKindOfClass:NSArray.class] || part.count!=2 ||
                ![part[0] isKindOfClass:NSString.class]) return false;
            // A scoring job says how many of its last parts are to be scored.
            if (scored && seen++==total-scored) job.scored=job.prompt.size();
            if (![part[0] length]) continue;
            auto tokens=encode(v,part[0],[part[1] boolValue]);
            if(tokens.empty())return false;
            job.prompt.insert(job.prompt.end(),tokens.begin(),tokens.end());
            header=header && [part[1] boolValue];
            if(header) job.header=job.prompt.size();
        }
        if(written){
            job.scored=job.prompt.size();
            job.options=std::clamp([source[@"options"] intValue],1,MAX_OPTIONS);
            job.ratio=std::max(0.05f,[source[@"ratio"] floatValue]);
            const auto tokens=encode(v,written,false);
            job.prompt.insert(job.prompt.end(),tokens.begin(),tokens.end());
        }
        if(job.prompt.empty() || job.prompt.size()>1536 || job.cells()>LANE_CELLS)return false;
        if(reading && (!reviews || !job.scored || job.scored>=job.prompt.size() || job.prompt.size()>1024))return false;
        // Cache only the static leading template, never user text.
        if(job.header>=job.prompt.size())job.header=0;
        return true;
    }
    void trim(int s, size_t keep) {
        if(stream[s].cached.size()==keep)return;
        require(llama_memory_seq_rm(llama_get_memory(ctx),s,(int)keep,-1));
        stream[s].cached.resize(keep);
    }
    size_t reserved() const {
        size_t total=0;
        for(int s=0;s<seats;++s)total+=stream[s].busy()?stream[s].job.cells():stream[s].cached.size();
        for(int k=0;k<reviews;++k)if(review[k].kind!=Review::none)
            total+=review[k].kind==Review::fork?forkBudget(review[k].cells,review[k].text.size()):review[k].job.prompt.size();
        return total+preface.size();
    }
    // Page text never waits for room that a review holds. The App keeps the text it already has.
    bool fits(size_t wanted, size_t replaced) {
        // reserved() includes this vacant seat's template. Its replacement
        // already budgets the entire prompt, including any reusable prefix.
        while(reserved()-replaced+wanted>cells){
            int id=-1;
            for(int k=0;k<reviews && id<0;++k)if(review[k].kind!=Review::none)id=review[k].job.id;
            if(id<0)return false;
            forget(id);
        }
        return true;
    }
    // The opening words of a text that the reader watches appear.
    bool held() const {
        for(int s=0;s<seats;++s)if(stream[s].busy() && stream[s].job.rank>0 && stream[s].count<watched)return true;
        return false;
    }
    // Every admitted job can finish: its prompt and full output are reserved first. Page text takes no
    // seat during a watched text's opening words: its cells would only slow every one of those steps.
    void admit() {
        while(!waiting.empty()){
            int s=-1, busy=0;
            for(int i=0;i<seats;++i){
                if(stream[i].busy())++busy;
                else if(s<0)s=i;
            }
            if(waiting.front().rank<=0 && (busy>=lanes || held()))return;
            if(s<0 || !fits(waiting.front().cells(),stream[s].cached.size()))return;
            auto &q=stream[s];
            q.job=std::move(waiting.front()); waiting.pop_front();
            q.feed=false; q.count=0; q.worst=0;
            size_t prefix=0;
            while(prefix<q.job.header && prefix<q.cached.size() &&
                  q.cached[prefix]==q.job.prompt[prefix]) ++prefix;
            trim(s,prefix);
        }
    }
    void report(int id, const char *status, int s, long elapsed, long worst) {
        std::cout<<id<<" "<<status<<" "<<calls<<" "<<shared<<" "<<s<<" "<<elapsed<<" "<<worst<<std::endl;
    }
    void reply(int s, const char *status) {
        auto &q=stream[s];
        trim(s,std::string(status)=="done"?q.job.header:0);
        report(q.job.id,status,s,microseconds(q.job.arrived),q.worst);
        q.job=Job{};
    }
    bool idle() const {
        for (const auto &lane:stream) if (lane.busy()) return false;
        for (const auto &work:review) if (work.kind!=Review::none) return false;
        return waiting.empty() && unread.empty();
    }

    // --- Reviewing a finished text -----------------------------------------------------------------
    bool ending(llama_token token) const { return token==tag||token==bos||llama_vocab_is_eog(v,token); }
    int vacancy() const { int k=0; while(k<reviews && review[k].kind!=Review::none)++k; return k; }
    void share(int from, int to, size_t count) {
        llama_memory_seq_cp(llama_get_memory(ctx),from,seats+to,0,(int)count);
        review[to].cells=count;
    }
    void release(int k) {
        require(llama_memory_seq_rm(llama_get_memory(ctx),seats+k,-1,-1));
        review[k]=Review{};
    }
    void seatReviews() {
        int taken=0;
        for(int k=0;k<reviews;++k)taken+=review[k].kind==Review::trace || review[k].kind==Review::score;
        while(!unread.empty() && taken<REVIEW_JOBS){
            const int k=vacancy();
            if(k==reviews || reserved()+unread.front().prompt.size()>cells)return;
            auto &r=review[k];
            r.kind=unread.front().options?Review::trace:Review::score;
            r.job=std::move(unread.front()); unread.pop_front(); ++taken;
            if(r.kind==Review::score && !preface.empty() && preface.size()<r.job.scored &&
               preface.size()<=r.job.header && std::equal(preface.begin(),preface.end(),r.job.prompt.begin()))
                share(seats+reviews,k,preface.size());
        }
    }
    void put(llama_token token, size_t at, int sequence, bool sample) {
        const int b=batch.n_tokens++; require(b<STEP_TOKENS);
        batch.token[b]=token; batch.pos[b]=(llama_pos)at; batch.n_seq_id[b]=1; batch.seq_id[b][0]=sequence; batch.logits[b]=sample;
    }
    void addReviews() {
        rows.clear();
        if(!reviews)return;
        seatReviews();
        int order[REVIEW_SEATS], count=0;
        for(int k=0;k<reviews;++k)if(review[k].kind!=Review::none){review[k].output=-1;order[count++]=k;}
        if(!count)return;
        std::stable_sort(order,order+count,[&](int a,int b){return review[a].job.arrived<review[b].job.arrived;});
        for(int i=0;i<count && batch.n_tokens<STEP_TOKENS;++i){
            auto &r=review[order[i]];
            if(r.kind==Review::fork){r.output=batch.n_tokens;put(r.text.back(),r.cells++,seats+order[i],true);continue;}
            const auto &prompt=r.job.prompt;
            while(r.cells<prompt.size() && batch.n_tokens<STEP_TOKENS){
                const bool row=r.cells+1>=r.job.scored;
                if(row && (int)rows.size()>=REVIEW_ROWS)break;
                if(row)rows.push_back({batch.n_tokens,order[i],r.cells});
                put(prompt[r.cells],r.cells,seats+order[i],row);
                ++r.cells;
            }
        }
    }
    void settle(int k, int join) {
        auto look=looks.find(review[k].job.id); require(look!=looks.end());
        if(join>=0){
            const auto &f=review[k];
            double gain=f.sum;
            for(int i=f.at;i<std::min(join,(int)look->second.chance.size());++i)gain-=look->second.chance[i];
            look->second.found.push_back({f.at,std::min(join,(int)look->second.text.size()),gain,f.job.ratio,f.text});
        }
        release(k);
        if(!--look->second.open)answer(look);
    }
    // Byte offsets into the written text, and the bytes that would replace them.
    void answer(std::map<int,Look>::iterator look) {
        char part[1024];
        const auto bytes=[&](llama_token token){
            const int n=llama_token_to_piece(v,token,part,sizeof(part),0,false); require(n>=0); return n;
        };
        std::vector<int> offset{0};
        for(const auto token:look->second.text)offset.push_back(offset.back()+bytes(token));
        NSMutableArray *list=[NSMutableArray new];
        for(const auto &f:look->second.found){
            NSMutableData *text=[NSMutableData new];
            for(const auto token:f.text){ const int n=bytes(token); [text appendBytes:part length:n]; }
            [list addObject:@[@(offset[f.from]),@(offset[f.to]),@(f.gain),@(f.ratio),[text base64EncodedStringWithOptions:0]]];
        }
        NSData *data=[NSJSONSerialization dataWithJSONObject:list options:0 error:nil]; require(data!=nil);
        std::cout<<look->first<<" a"<<[data base64EncodedStringWithOptions:0].UTF8String<<std::endl;
        looks.erase(look);
    }
    void follow(int k, const float *scores) {
        auto &f=review[k];
        const int count=llama_vocab_n_tokens(v);
        float best; vDSP_Length index;
        vDSP_maxvi(scores,1,&best,&index,(vDSP_Length)count); require(std::isfinite(best));
        f.sum+=best-normaliser(scores,count,best);
        const auto &text=looks.at(f.job.id).text;
        if(ending((llama_token)index)){settle(k,(int)text.size()+1);return;}
        f.text.push_back((llama_token)index);
        const int n=(int)f.text.size();
        // A version of much the same length. Meeting far ahead would mean that something was left out.
        for(int j=std::max(f.at+1+MEET_TOKENS,f.at+n-DETOUR);n>MEET_TOKENS && j<=std::min((int)text.size(),f.at+n+DETOUR);++j){
            bool same=true;
            for(int i=1;i<=MEET_TOKENS && same;++i)same=f.text[n-i]==text[j-i];
            if(same){settle(k,j);return;}
        }
        if(n>=FORK_TOKENS)settle(k,-1);
    }
    // The text has been read. Follow its closest calls from where they happened.
    void explore(int k) {
        const Job job=review[k].job;
        auto doubts=review[k].doubts;
        std::stable_sort(doubts.begin(),doubts.end(),[](const auto &a,const auto &b){return a.ratio>b.ratio;});
        if((int)doubts.size()>job.options)doubts.resize(job.options);
        auto look=looks.emplace(job.id,Look{Tokens(job.prompt.begin()+job.scored,job.prompt.end()),review[k].chance}).first;
        for(const auto &doubt:doubts){
            const int to=vacancy();
            if(to==reviews || reserved()+forkBudget(job.scored+doubt.at,1)>cells)break;
            auto &f=review[to];
            f.kind=Review::fork; f.job.id=job.id; f.job.arrived=job.arrived; f.job.ratio=doubt.ratio;
            f.at=doubt.at; f.sum=doubt.chance; f.text={doubt.token};
            share(seats+k,to,job.scored+doubt.at);
            ++look->second.open;
        }
        release(k);
        if(!look->second.open)answer(look);
    }
    void readReviews() {
        for(int k=0;k<reviews;++k)if(review[k].kind==Review::fork && review[k].output>=0){
            const float *scores=llama_get_logits_ith(ctx,review[k].output); require(scores!=nullptr);
            review[k].output=-1;
            follow(k,scores);
        }
        if(rows.empty())return;
        struct Reading { float *scores; double chance; float ratio; llama_token best, other; };
        std::vector<Reading> readings(rows.size());
        for(size_t i=0;i<rows.size();++i){readings[i].scores=llama_get_logits_ith(ctx,rows[i].batch);require(readings[i].scores!=nullptr);}
        Reading *reading=readings.data(); const Row *row=rows.data(); const Review *all=review;
        const int count=llama_vocab_n_tokens(v);
        const std::array<llama_token,3> stops{tag,bos,llama_vocab_eos(v)};
        dispatch_apply(rows.size(),dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0),^(size_t i){
            auto &r=reading[i]; const auto &c=all[row[i].seat];
            float best,second; vDSP_Length index,other;
            vDSP_maxvi(r.scores,1,&best,&index,(vDSP_Length)count);
            const double sum=normaliser(r.scores,count,best);
            if(row[i].at+1<c.job.prompt.size())r.chance=r.scores[c.job.prompt[row[i].at+1]]-sum;
            else {
                double end=0; for(const auto stop:stops)if(stop>=0)end+=std::exp(double(r.scores[stop])-sum);
                r.chance=std::log(std::max(end,1e-12));
            }
            r.best=(llama_token)index;
            if(c.kind!=Review::trace)return;
            r.scores[index]=-INFINITY;
            vDSP_maxvi(r.scores,1,&second,&other,(vDSP_Length)count);
            r.other=(llama_token)other; r.ratio=std::exp(second-best);
        });
        for(size_t i=0;i<rows.size();++i){
            auto &r=review[rows[i].seat]; const auto &reading=readings[i];
            require(std::isfinite(reading.chance));
            if(r.kind==Review::score){r.sum+=reading.chance;continue;}
            r.chance.push_back(reading.chance);
            const size_t next=rows[i].at+1;
            // Where the text is not what the decoder would write, its tokens were split differently.
            const bool written=next<r.job.prompt.size()?reading.best==r.job.prompt[next]:ending(reading.best);
            if(written && reading.ratio>=r.job.ratio && !ending(reading.other))
                r.doubts.push_back({(int)(next-r.job.scored),reading.ratio,reading.other,reading.chance+std::log(reading.ratio)});
        }
        for(int k=0;k<reviews;++k){
            auto &r=review[k];
            if((r.kind!=Review::score && r.kind!=Review::trace) || r.cells<r.job.prompt.size())continue;
            if(r.kind==Review::trace){explore(k);continue;}
            // Only the template is kept for the next job, never user text.
            const size_t header=std::min(r.job.header,r.job.scored-1);
            if(preface.empty() && header){
                llama_memory_seq_cp(llama_get_memory(ctx),seats+k,seats+reviews,0,(int)header);
                preface.assign(r.job.prompt.begin(),r.job.prompt.begin()+header);
            }
            std::cout<<r.job.id<<" s"<<r.sum<<" "<<r.job.prompt.size()-r.job.scored<<std::endl;
            release(k);
        }
    }
    void forget(int id) {
        bool found=looks.erase(id)>0;
        for(int k=0;k<reviews;++k)if(review[k].kind!=Review::none && review[k].job.id==id){release(k);found=true;}
        for(auto job=unread.begin();job!=unread.end();++job)if(job->id==id){unread.erase(job);found=true;break;}
        if(found)report(id,"cancelled",-1,0,0);
    }
    // -----------------------------------------------------------------------------------------------

    void accept(const std::string &line) {
        NSData *data=[NSData dataWithBytes:line.data() length:line.size()];
        NSDictionary *source=[NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
        require([source isKindOfClass:NSDictionary.class]);
        const int id=[source[@"id"] intValue];
        if ([source[@"cancel"] boolValue]) {
            for(int s=0;s<seats;++s) if(stream[s].job.id==id) reply(s,"cancelled");
            for(auto job=waiting.begin();job!=waiting.end();++job) if(job->id==id){
                waiting.erase(job); report(id,"cancelled",-1,0,0); break;
            }
            forget(id);
            admit();
            return;
        }
        require(id>0);
        for(const auto &lane:stream) require(lane.job.id!=id);
        for(const auto &job:waiting) require(job.id!=id);
        require([source[@"parts"] isKindOfClass:NSArray.class]);
        Job job;
        if(!parse(source,job)){report(id,"standard",-1,0,0);return;}
        if(job.scored){unread.push_back(std::move(job));return;}
        // Something the reader is waiting for overtakes work that has not started.
        auto place=waiting.end();
        while(place!=waiting.begin() && std::prev(place)->rank<job.rank)--place;
        waiting.insert(place,std::move(job));
        admit();
    }
    void add(int s, llama_token token, bool sample) {
        const int b=batch.n_tokens++;
        require(b<STEP_TOKENS);
        auto &q=stream[s];
        batch.token[b]=token;
        batch.pos[b]=(llama_pos)q.cached.size();
        batch.n_seq_id[b]=1;
        batch.seq_id[b][0]=s;
        batch.logits[b]=sample;
        if (sample) q.output=b;
        q.cached.push_back(token);
    }
    static bool before(const Job &a, const Job &b) {
        return a.rank!=b.rank ? a.rank>b.rank : a.arrived<b.arrived;
    }
    void step() {
        batch.n_tokens=0;
        int active=0;
        int writing[MAX_LANES+1], order[MAX_LANES+1], writers=0, prompts=0;
        for(int s=0;s<seats;++s){
            auto &q=stream[s]; q.output=-1;
            if(!q.busy())continue;
            if(q.feed)writing[writers++]=s; else order[prompts++]=s;
        }
        const auto first=[&](int a,int b){ return before(stream[a].job,stream[b].job); };
        std::stable_sort(writing,writing+writers,first);
        std::stable_sort(order,order+prompts,first);
        // Every lane that is already writing advances in every step. Only a watched text in the
        // extra seat makes the newest page text pause.
        for(int i=0;i<std::min(writers,lanes);++i){++active;add(writing[i],stream[writing[i]].next,true);}
        bool block=!held();
        for(int i=0;i<prompts && batch.n_tokens<STEP_TOKENS;++i){
            const int s=order[i];
            auto &q=stream[s];
            // The rest of a block that a watched prompt needs anyway is free for the page.
            block=block || q.job.rank>0;
            if(!block)break;
            ++active;
            const auto end=std::min(q.job.prompt.size(),q.cached.size()+size_t(STEP_TOKENS-batch.n_tokens));
            for(auto at=q.cached.size();at<end;++at)add(s,q.job.prompt[at],at+1==q.job.prompt.size());
        }
        const bool reviewing=!batch.n_tokens;
        if(reviewing && waiting.empty())addReviews();
        if(!batch.n_tokens){
            if(idle())return;
            // Every active lane or review can advance. If only queued jobs
            // remain, idle templates can still occupy the space they need.
            // Reclaim them once instead of spinning on poll(..., 0).
            bool freed=false;
            for(int s=0;s<seats;++s)if(!stream[s].busy() && !stream[s].cached.empty()){
                trim(s,0);
                freed=true;
            }
            require(freed);
            admit();
            return;
        }
        const auto t=Clock::now();
        require(llama_decode(ctx,batch)==0);
        ++calls; shared+=(active>=2);
        const auto count=(vDSP_Length)llama_vocab_n_tokens(v);
        for(int s=0;s<seats;++s){
            auto &q=stream[s]; if(q.output<0)continue;
            auto *scores=llama_get_logits_ith(ctx,q.output); require(scores!=nullptr);
            float best; vDSP_Length index;
            vDSP_maxvi(scores,1,&best,&index,count);
            require(std::isfinite(best));
            q.worst=std::max(q.worst,microseconds(t));
            q.next=(llama_token)index; q.feed=true;
            if(ending(q.next)){reply(s,"done");continue;}
            char part[1024];
            const int n=llama_token_to_piece(v,q.next,part,sizeof(part),0,false); require(n>=0);
            if(n>0){
                NSData *piece=[NSData dataWithBytes:part length:n];
                std::cout<<q.job.id<<" t"<<[piece base64EncodedStringWithOptions:0].UTF8String<<std::endl;
            }
            if(++q.count>=q.job.limit)reply(s,"limit");
        }
        if(reviewing)readReviews();
        admit();
    }
};
int main(int argc,char **argv){
    @autoreleasepool {
        if(argc!=4)return 1;
        ggml_backend_load_all_from_path(argv[2]);
        if(!ggml_backend_dev_by_type(GGML_BACKEND_DEVICE_TYPE_GPU))return 2;
        llama_backend_init();
        auto mp=llama_model_default_params();mp.n_gpu_layers=99;
        auto *model=llama_model_load_from_file(argv[1],mp);
        if(!model||llama_model_n_layer(model)!=16)return 3;
        auto *v=llama_model_get_vocab(model);
        auto tag=encode(v,@"<|plamo:tag|>",true),bos=encode(v,@"<|plamo:bos|>",true);
        if(tag.size()!=1||bos.size()!=1)return 4;
        const char *requested=std::getenv("VL_PAGE_LANES");
        int lanes=std::clamp(requested?std::atoi(requested):2,2,MAX_LANES);
        auto cp=llama_context_default_params();
        cp.kv_unified=true;
        cp.n_batch=cp.n_ubatch=STEP_TOKENS;cp.n_threads=cp.n_threads_batch=1;
        cp.flash_attn_type=LLAMA_FLASH_ATTN_TYPE_ENABLED;
        if(std::string(argv[3])=="q8")cp.type_k=cp.type_v=GGML_TYPE_Q8_0;
        llama_context *ctx=nullptr;
        // The lanes share one cache of at most five full lanes. Page text rarely needs a quarter of
        // one, and admit() holds back a job that would not fit. Never advertise a lane unless its
        // reservation succeeded: a smaller machine still opens the original two-lane context.
        for(;;lanes=lanes>4?4:2){
            cp.n_seq_max=lanes>2?lanes+1+REVIEW_SEATS+1:lanes;cp.n_ctx=LANE_CELLS*std::min(lanes,5);
            ctx=llama_init_from_model(model,cp);
            if(ctx && llama_n_ctx(ctx)>=cp.n_ctx)break;
            if(ctx)llama_free(ctx);
            ctx=nullptr;
            if(lanes==2)return 5;
        }
        int rc=0;
        try {
            const char *hold=std::getenv("VL_PAGE_WATCHED");
            PageDecoder decoder{ctx,v,tag[0],bos[0],lanes,lanes>2?lanes+1:lanes,hold?std::atoi(hold):WATCHED_TOKENS,cp.n_ctx,lanes>2?REVIEW_SEATS:0};
            std::string input;
            if(lanes>2)std::cout<<"ready ready 0 0 "<<lanes<<std::endl;
            else std::cout<<"ready"<<std::endl;
            // After an idle spell, a title and its first paragraph arrive a moment apart. One short
            // wait lets them share the first prompt block, which costs the same as either alone.
            bool gather=false;
            int fullBlocks=0;
            while(true){
                @autoreleasepool {
                    const bool idle=decoder.idle();
                    pollfd fd{STDIN_FILENO,POLLIN,0};
                    int ready=poll(&fd,1,idle?-1:gather?2:0);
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
                            decoder.accept(input.substr(0,i)); input.erase(0,i+1);
                        }
                        require(input.size()<262144);
                        if(idle)gather=true;
                        // A cancel can be just behind a 64 KiB request. On a full
                        // read, poll again without waiting before launching Metal.
                        // Bound the drain so sustained traffic cannot stall writers.
                        if(n==sizeof(block))++fullBlocks;
                        if(fullBlocks<5 && (gather || n==sizeof(block)))continue;
                    }
                    fullBlocks=0;
                    gather=false;
                    if(!decoder.idle())decoder.step();
                }
            }
        }catch(const std::exception& e){std::cerr<<e.what()<<std::endl;rc=7;}
        llama_free(ctx);llama_model_free(model);llama_backend_free();
        return rc;
    }
}
