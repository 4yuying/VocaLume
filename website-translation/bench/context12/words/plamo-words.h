// PLaMo 3 word table and tokenizer. The rules follow llama.cpp (MIT), src/llama-vocab.cpp at the
// revision build-plamo-metal.cjs pins: llm_tokenizer_plamo2, tokenizer_st_partition, token_to_piece.
// llama.cpp spells out and sorts every suffix of every word at each start, about 0.4 to 0.7 seconds.
// Encoding only asks which words begin at a position, so a hash of whole words gives the same tokens.
#pragma once
#include "llama.h"
#include "gguf.h"
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <string>
#include <string_view>
#include <vector>
class PlamoWords {
    using Text=std::vector<uint32_t>;
    struct File{gguf_context *g;~File(){if(g)gguf_free(g);}};
    struct Slot{uint64_t hash=0;int32_t id=-1;};
    std::unique_ptr<File> file;
    std::vector<const char *> words;
    std::vector<int32_t> value;
    std::vector<uint8_t> kind;
    std::vector<bool> stop;
    std::vector<int32_t> special;
    std::vector<Slot> slots;
    std::vector<uint64_t> lengths;
    int32_t bytes[256];
    size_t longest=0;
    static constexpr int32_t invalid=-20000000, unknown=-10000000;
    static constexpr uint64_t seed=1469598103934665603ull;
    static uint64_t mix(uint64_t h,uint32_t c){h=(h^c)*1099511628211ull;return h^(h>>29);}
    static int width(uint32_t c){return 1+(c>=0x80)+(c>=0x800)+(c>=0x10000);}
    static bool read(std::string_view s,Text &out){
        for(size_t i=0;i<s.size();){
            const uint8_t a=(uint8_t)s[i];
            const int n=a<0x80?1:a>=0xC2&&a<0xE0?2:a>=0xE0&&a<0xF0?3:a>=0xF0&&a<0xF5?4:0;
            if(!n||i+n>s.size())return false;
            uint32_t c=n==1?a:a&(0x7F>>n);
            for(int k=1;k<n;++k){const uint8_t b=(uint8_t)s[i+k];if((b&0xC0)!=0x80)return false;c=c<<6|(b&0x3F);}
            out.push_back(c);i+=n;
        }
        return true;
    }
    static bool space(uint32_t c){
        return (c>=9&&c<=13)||c==0x20||c==0x85||c==0xA0||c==0x1680||(c>=0x2000&&c<=0x200A)||
               c==0x2028||c==0x2029||c==0x202F||c==0x205F||c==0x3000;
    }
    static int byteValue(const char *w){
        if(std::strlen(w)!=6||std::strncmp(w,"<0x",3)||w[5]!='>'||!std::isxdigit((uint8_t)w[3])||!std::isxdigit((uint8_t)w[4]))return -1;
        const char hex[3]={w[3],w[4],0};return (int)std::strtol(hex,nullptr,16);
    }
    int32_t find(uint64_t h,const char *at,size_t size)const{
        for(size_t k=h&(slots.size()-1);slots[k].id>=0;k=(k+1)&(slots.size()-1))
            if(slots[k].hash==h&&!std::strncmp(words[slots[k].id],at,size)&&!words[slots[k].id][size])return slots[k].id;
        return -1;
    }
    // Best path from the end. Longer words are tried first and win a tie, as in the original.
    void segment(const uint32_t *c,size_t n,std::vector<llama_token> &out)const{
        if(!n)return;
        struct Step{int64_t cost;int32_t length,id;};
        std::vector<Step> best(n+1);best[n]={0,0,-1};
        std::string raw;std::vector<size_t> at(n+1);
        for(size_t i=0;i<n;++i){
            at[i]=raw.size();const uint32_t v=c[i];const int w=width(v);
            if(w==1)raw+=(char)v;
            else for(int k=0;k<w;++k)raw+=(char)(k?0x80|((v>>(6*(w-1-k)))&0x3F):((0xF00>>w)&0xFF)|(v>>(6*(w-1))));
        }
        at[n]=raw.size();
        std::vector<uint64_t> prefix(longest+1);
        for(size_t i=n;i-->0;){
            const size_t most=std::min(longest,n-i);
            uint64_t h=seed;
            for(size_t k=1;k<=most;++k)prefix[k]=h=mix(h,c[i+k-1]);
            Step now{int64_t(1)<<60,0,0};
            for(size_t k=most;k;--k){
                if(!(lengths[k/64]>>(k%64)&1))continue;
                const int32_t id=find(prefix[k],raw.data()+at[i],at[i+k]-at[i]);
                if(id<0||value[id]<=invalid)continue;
                const int64_t cost=best[i+k].cost-value[id];
                if(cost<now.cost)now={cost,(int32_t)k,id};
            }
            if(best[i+1].cost-unknown<now.cost)now={best[i+1].cost-unknown,1,-1};
            best[i]=now;
        }
        for(size_t i=0;i<n;i+=best[i].length){
            if(best[i].id>=0)out.push_back(best[i].id);
            else for(size_t k=at[i];k<at[i+1];++k)out.push_back(bytes[(uint8_t)raw[k]]);
        }
    }
    bool plain(std::string_view s,std::vector<llama_token> &out)const{
        Text c;if(!read(s,c))return false;
        const size_t n=c.size();std::vector<bool> cut(n+1);
        static constexpr uint32_t open[]={'<','|','p','l','a','m','o',':'};
        for(size_t i=0;i+8<=n;){
            if(!std::equal(open,open+8,c.begin()+i)){++i;continue;}
            size_t j=i+8;
            while(j<n&&j-(i+8)<64&&c[j]!='|'&&(c[j]<0x1C||c[j]>0x1F)&&!space(c[j]))++j;
            if(j+1<n&&c[j]=='|'&&c[j+1]=='>'){cut[i]=cut[j+2]=true;i=j+2;}else ++i;
        }
        for(size_t i=0;i<n;){
            size_t run=1;while(i+run<n&&c[i+run]==c[i]&&!cut[i+run])++run;
            if((c[i]!='\n'&&run>=4)||(c[i]==' '&&run>=2))cut[i]=cut[i+run]=true;
            i+=run;
        }
        size_t from=0;
        for(size_t to=0;to<=n;++to){
            const bool mark=to<n&&c[to]==0xEE00;
            if(to==n||cut[to]||mark){segment(c.data()+from,to-from,out);from=to+mark;}
        }
        return true;
    }
    int32_t number(const char *key,int32_t fallback)const{
        const int64_t k=gguf_find_key(file->g,key);
        if(k<0)return fallback;
        const auto t=gguf_get_kv_type(file->g,k);
        const int64_t v=t==GGUF_TYPE_UINT32?gguf_get_val_u32(file->g,k):t==GGUF_TYPE_INT32?gguf_get_val_i32(file->g,k):-1;
        return v>=0&&v<(int64_t)words.size()?(int32_t)v:fallback;
    }
public:
    int32_t bos=1;
    bool addBos=false;
    // Any surprise in the file returns null. The caller then uses the standard decoder.
    static std::unique_ptr<PlamoWords> open(const char *path){
        std::unique_ptr<PlamoWords> v(new PlamoWords);
        v->file.reset(new File{gguf_init_from_file(path,{true,nullptr})});
        auto *g=v->file->g;if(!g)return nullptr;
        const int64_t model=gguf_find_key(g,"tokenizer.ggml.model"),list=gguf_find_key(g,"tokenizer.ggml.tokens"),
            score=gguf_find_key(g,"tokenizer.ggml.scores"),type=gguf_find_key(g,"tokenizer.ggml.token_type");
        if(model<0||gguf_get_kv_type(g,model)!=GGUF_TYPE_STRING||std::strcmp(gguf_get_val_str(g,model),"plamo3")||
           list<0||score<0||type<0||gguf_get_kv_type(g,list)!=GGUF_TYPE_ARRAY||gguf_get_arr_type(g,list)!=GGUF_TYPE_STRING||
           gguf_get_kv_type(g,score)!=GGUF_TYPE_ARRAY||gguf_get_arr_type(g,score)!=GGUF_TYPE_FLOAT32||
           gguf_get_kv_type(g,type)!=GGUF_TYPE_ARRAY||gguf_get_arr_type(g,type)!=GGUF_TYPE_INT32)return nullptr;
        const size_t n=gguf_get_arr_n(g,list);
        if(n<4||n>4000000||gguf_get_arr_n(g,score)!=n||gguf_get_arr_n(g,type)!=n)return nullptr;
        const auto *scores=(const float *)gguf_get_arr_data(g,score);const auto *types=(const int32_t *)gguf_get_arr_data(g,type);
        v->words.resize(n);v->value.resize(n);v->kind.resize(n);v->stop.resize(n);
        size_t size=1;while(size<n*2)size*=2;
        v->slots.resize(size);std::fill_n(v->bytes,256,-1);
        Text c;std::vector<size_t> widths(n);
        for(size_t i=0;i<n;++i){
            const char *w=v->words[i]=gguf_get_arr_str(g,list,i);v->kind[i]=(uint8_t)types[i];
            if(!*w)return nullptr;
            const double scaled=std::round(scores[i]*1e4);
            v->value[i]=std::isfinite(scores[i])?(int32_t)scaled:invalid;
            if(v->value[i]==unknown)return nullptr;
            if(types[i]==LLAMA_TOKEN_TYPE_BYTE){const int b=byteValue(w);if(b<0)return nullptr;v->bytes[b]=(int32_t)i;continue;}
            c.clear();if(!read(w,c))return nullptr;
            uint64_t h=seed;for(auto p:c)h=mix(h,p);
            widths[i]=c.size();v->longest=std::max(v->longest,c.size());
            size_t k=h&(size-1);while(v->slots[k].id>=0)k=(k+1)&(size-1);
            v->slots[k]={h,(int32_t)i};
        }
        for(auto b:v->bytes)if(b<0)return nullptr;
        v->lengths.resize(v->longest/64+1);
        for(auto w:widths)if(w)v->lengths[w/64]|=uint64_t(1)<<(w%64);
        v->bos=v->number("tokenizer.ggml.bos_token_id",1);
        const int64_t add=gguf_find_key(g,"tokenizer.ggml.add_bos_token");
        v->addBos=add>=0&&gguf_get_kv_type(g,add)==GGUF_TYPE_BOOL&&gguf_get_val_bool(g,add);
        v->stop[v->number("tokenizer.ggml.eos_token_id",2)]=true;
        for(auto key:{"tokenizer.ggml.eot_token_id","tokenizer.ggml.eom_token_id"}){const int32_t id=v->number(key,-1);if(id>=0)v->stop[id]=true;}
        for(size_t i=0;i<n;++i)if(!std::strcmp(v->words[i],"<|plamo:file_separator|>"))v->stop[i]=true;
        for(size_t i=0;i<n;++i)if(types[i]==LLAMA_TOKEN_TYPE_CONTROL||types[i]==LLAMA_TOKEN_TYPE_USER_DEFINED||types[i]==LLAMA_TOKEN_TYPE_UNKNOWN)v->special.push_back((int32_t)i);
        std::stable_sort(v->special.begin(),v->special.end(),[&](int32_t a,int32_t b){return std::strlen(v->words[a])>std::strlen(v->words[b]);});
        return v;
    }
    size_t size()const{return words.size();}
    bool ends(llama_token id)const{return id>=0&&(size_t)id<size()&&stop[id];}
    // Control and unknown words print nothing. A byte word prints its byte.
    bool piece(llama_token id,std::string &out)const{
        if(id<0||(size_t)id>=size())return false;
        out.clear();
        if(kind[id]==LLAMA_TOKEN_TYPE_CONTROL||kind[id]==LLAMA_TOKEN_TYPE_UNKNOWN)return true;
        if(kind[id]==LLAMA_TOKEN_TYPE_BYTE)out.assign(1,(char)byteValue(words[id]));
        else out=words[id];
        return true;
    }
    bool encode(std::string_view text,bool parse,std::vector<llama_token> &out)const{
        struct Part{std::string_view text;int32_t id;};
        std::vector<Part> parts{{text,-1}},next;
        for(const int32_t id:special){
            if(!parse&&kind[id]!=LLAMA_TOKEN_TYPE_USER_DEFINED)continue;
            const std::string_view w=words[id];
            bool found=false;
            for(auto &p:parts)if(p.id<0&&p.text.find(w)!=p.text.npos){found=true;break;}
            if(!found)continue;
            next.clear();
            for(auto &p:parts){
                if(p.id>=0){next.push_back(p);continue;}
                auto rest=p.text;
                for(size_t at;(at=rest.find(w))!=rest.npos;rest.remove_prefix(at+w.size())){
                    if(at)next.push_back({rest.substr(0,at),-1});
                    next.push_back({{},id});
                }
                if(!rest.empty())next.push_back({rest,-1});
            }
            parts.swap(next);
        }
        for(auto &p:parts)if(p.id>=0)out.push_back(p.id);else if(!plain(p.text,out))return false;
        return true;
    }
};
