"""Source-free identification of page prompts using stored fixture hashes."""
from results import *
def readhash(k):
    return [r.split('\t')[3] for r in (X/f'runs/{k}-prompt.tsv').read_text().splitlines()]
def groups(k):
    d=get(k);p=d['pages'][3];rs=p['rows'];hashes=set(readhash(k))
    groups=[];singles=[]
    for i,row in enumerate(rs):
        for j in range(i,min(len(rs),i+8)):
            txt='\n'.join(v['orig'] for v in rs[i:j+1])
            if hashlib.sha256(txt.encode()).hexdigest() in hashes:
                if i==j:singles.append(row['k'])
                else:groups.append(row['k']+'…'+rs[j]['k'])
    return [k,len(hashes),len(readhash(k)),','.join(groups),','.join(c for c in singles if c.startswith(('nav','rail'))),max(r['ms'] for r in rs if r['k'].startswith('nav-'))]
def compare():
    keys=['dev12b-quick-c-1798019708','dev12b-quick-c-1798019796','dev12c-words-c-1798020235','dev12c-words-c-1798020856','lane13-check-words','lane13-check-quick']+['lane13-r'+str(i)+t for i in range(1,4) for t in 'PQ']
    write('分組核對.tsv',[['測次','不同請求雜湊','請求總數','長頁連續同批','導覽及側欄獨送','六個導覽均完稿ms']]+[groups(k)for k in keys])
    write('試跑原生拆分.tsv',[['測次','首段','整頁','請求筆數','第一筆收到','第一筆完成','最後收到','最後完成','原生涵蓋','原生後至完稿']]+[coldlatency(k)for k in keys[:6]])
    assert all(readhash(k)[3:9]==readhash(keys[0])[3:9]for k in keys[:4])
if __name__=='__main__':compare()
