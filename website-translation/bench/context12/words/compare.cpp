#include "plamo-words.h"
#include <chrono>
#include <fstream>
#include <iostream>
#include <iterator>
#include <random>
static double ms(){return std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count();}
int main(int c,char **a){
 llama_log_set([](ggml_log_level,const char*,void*){},nullptr);
 double t=ms();auto w=PlamoWords::open(a[1]);std::cout<<"own table ms "<<ms()-t<<"\n";if(!w)return 2;
 static ggml_backend_dev_t none[]={nullptr};auto p=llama_model_default_params();p.vocab_only=true;p.devices=none;
 t=ms();auto *m=llama_model_load_from_file(a[1],p);std::cout<<"library table ms "<<ms()-t<<"\n";auto *v=llama_model_get_vocab(m);
 long bad=0,texts=0,toks=0;const int n=llama_vocab_n_tokens(v);
 auto fail=[&](const std::string &k,const std::string &s){if(++bad<12)std::cout<<"DIFF "<<k<<" "<<s.substr(0,120)<<"\n";};
 if((int)w->size()!=n||w->bos!=llama_vocab_bos(v)||w->addBos!=llama_vocab_get_add_bos(v))fail("header","");
 int stops=0;
 for(int i=0;i<n;++i){char b[1024];int k=llama_token_to_piece(v,i,b,1024,0,false);std::string s;
  if(!w->piece(i,s)||k<0||s!=std::string(b,k))fail("piece",std::to_string(i)+" "+llama_vocab_get_text(v,i));
  stops+=llama_vocab_is_eog(v,i);if(w->ends(i)!=llama_vocab_is_eog(v,i))fail("end",llama_vocab_get_text(v,i));}
 std::vector<llama_token> x,y;
 auto test=[&](const std::string &s){for(bool sp:{false,true}){x.clear();bool ok=w->encode(s,sp,x);y.resize(s.size()+16);
  int k=llama_tokenize(v,s.data(),(int)s.size(),y.data(),(int)y.size(),false,sp);y.resize(std::max(k,0));++texts;toks+=k;if(!ok||x!=y)fail(sp?"special":"plain",s);}};
 std::vector<std::string> all;for(int i=0;i<n;++i)all.push_back(llama_vocab_get_text(v,i));
 for(auto &s:all)test(s);
 std::cout<<"tokens "<<n<<" ends "<<stops<<" done\n"<<std::flush;
 for(int f=2;f<c;++f){std::ifstream in(a[f]);std::string l;while(std::getline(in,l))if(l.size()<20000)test(l);}
 std::cout<<"files done "<<texts<<"\n"<<std::flush;
 std::mt19937 r(12);auto cp=[&](uint32_t u){std::string s;if(u<0x80)s+=(char)u;else if(u<0x800){s+=(char)(0xC0|u>>6);s+=(char)(0x80|(u&63));}else if(u<0x10000){s+=(char)(0xE0|u>>12);s+=(char)(0x80|(u>>6&63));s+=(char)(0x80|(u&63));}else{s+=(char)(0xF0|u>>18);s+=(char)(0x80|(u>>12&63));s+=(char)(0x80|(u>>6&63));s+=(char)(0x80|(u&63));}return s;};
 for(uint32_t u=1;u<0x30000;++u)if(u<0xD800||u>0xDFFF)test("a"+cp(u)+"<|plamo:"+cp(u)+"x|>"+cp(u));
 const char *odd[]={"<|plamo:","|>","<|plamo:op|>","    ","  ","\n\n\n\n\n","。。。。。","wwwww","\xEE\xB8\x80","\xEF\xBB\xBF","\t","\r\n","<0x41>","---------","👩‍👩‍👧","が","　　　　"};
 for(int i=0;i<300000;++i){std::string s;int k=1+r()%14;while(k--){int q=r()%10;if(q<6)s+=all[r()%n];else if(q<8)s+=odd[r()%17];else{uint32_t u=1+r()%0x1FFFF;if(u<0xD800||u>0xDFFF)s+=cp(u);}}test(s);}
 std::cout<<"encodings "<<texts<<" tokens "<<toks<<" different "<<bad<<"\n";return bad!=0;}
