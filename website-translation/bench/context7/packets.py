"""Experimental Metal prompt work. Keep a distinct KV sequence for each paragraph.
No wait for other callers. Serial low-confidence replay always wins the next step."""
from recovery import *
from build7 import engine
def prompts(src):
 src=replace(src,"""        int prep=-1;
        for(int s=0;s<lanes;++s)if(stream[s].id>=0 && (!stream[s].feed||stream[s].verify)){prep=s;break;}""","""        int check=-1;
        bool prefill=false;
        for(int s=0;s<lanes;++s) {
            auto &q=stream[s];
            if(q.id<0)continue;
            if(q.verify){check=s;break;}
            if(!q.feed)prefill=true;
        }""")
 src=replace(src,'            if(q.id<0 || (prep>=0 && prep!=s))continue;',"""            // Only combine ready inputs. Each token still has one sequence ID.
            // With a verifier in flight, a fresh prompt must wait for that lane.
            if(q.id<0 || batch.n_tokens>=512 ||
               (check>=0 ? s!=check : prefill && q.feed))continue;""")
 src=replace(src,'                auto end=std::min(q.prompt.size(),q.cached.size()+512);',
    '                auto end=std::min(q.prompt.size(),q.cached.size()+size_t(512-batch.n_tokens));')
 src=replace(src,"""                size_t offset=q.prompt.size()+q.verified;
                require(q.feed && offset<q.cached.size() && q.cached.back()==q.next);""","""                // The first token can now be a low-margin decision too. Rebuild
                // the entire original prompt in isolation in that case. Its
                // length must never count towards the generated-token cursor.
                size_t offset=q.feed ? q.prompt.size()+q.verified : 0;
                require(offset<q.cached.size());
                if(q.feed)require(q.cached.back()==q.next);
                else require(!q.count && !q.verified && q.cached==q.prompt);""")
 src=replace(src,'                q.verified+=q.replay.size();','                if(q.feed)q.verified+=q.replay.size();')
 return src
def raw(split=False,flat=True,pack=True,n=4):
 src=engine((X/'source/desktop-app/scripts/plamo-page.mm').read_text(),n,flat)
 if split:src=replace(src,'cp.kv_unified=true;','cp.kv_unified=false;')
 if pack:src=prompts(src)
 return src
def create(tag,split=False,flat=True,pack=True,web=None):
 return runtime(tag,'four',web or selected(),raw(split,flat,pack))
if __name__=='__main__':
 for tag in sys.argv[1:]:
  opts={'pack4':{},'pack4split':{'split':True},'pack4head':{'flat':False},'oneflat':{'pack':False},'onesplit':{'pack':False,'split':True}}
  create(tag,**opts[tag])
