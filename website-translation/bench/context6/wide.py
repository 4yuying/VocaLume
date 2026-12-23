from variants import change
# Isolated diagnostic, never enable a third request in an old helper.
def lanes(s,k):
 assert k in (3,4)
 s=change(s,'    Lane stream[2];',f'    static constexpr int lanes={k};\n    Lane stream[lanes];')
 s=change(s,'    bool idle() const {return stream[0].id<0 && stream[1].id<0;}','''    bool idle() const {
        for (const auto &lane:stream) if (lane.id>=0) return false;
        return true;
    }''')
 s=change(s,'''        require(id>0 && stream[0].id!=id && stream[1].id!=id);
        int s=stream[0].id<0 ? 0 : 1;
        require(stream[s].id<0);''','''        require(id>0);
        int s=-1;
        for(int i=0;i<lanes;++i){
            require(stream[i].id!=id);
            if(s<0 && stream[i].id<0)s=i;
        }
        require(s>=0);''')
 s=s.replace('s<2;++s','s<lanes;++s').replace('active==2','active>=2')
 s=change(s,'cp.n_ctx=4096;cp.n_seq_max=2;',f'cp.n_ctx={2048*k};cp.n_seq_max={k};')
 s=change(s,'llama_n_ctx(ctx)<4096',f'llama_n_ctx(ctx)<{2048*k}')
 assert 's<2;' not in s and 'stream[1]' not in s
 return s
