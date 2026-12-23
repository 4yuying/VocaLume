from report import *
import math
a,q=(get('lane13-layout'+k) for k in ('bA','aQ'))
rows=[['寬度','原文標記','雙語差異px','僅譯文差異px','雙語譯文一致','僅譯文譯文一致','雙語和僅譯文連結均與 Q 一致','雙語字形重疊','原文字級','譯文字級']]
for i in range(3):
    b,c=a['pages'][i],q['pages'][i]
    for j,(r,t,u,v)in enumerate(zip(b['rows'],c['rows'],b['replaced'],c['replaced'])):
        assert r['k']==t['k']==u['k']==v['k']
        pos=b['positions'][j]
        delta=lambda l,r:max(abs(x-y)for x,y in zip(l,r))
        d=max(delta(r['box'],t['box']),delta(r['line'],t['line']))
        rows.append([b['overflow'][0],r['k'],d,delta(u['box'],v['box']),r['value']==t['value'],u['value']==v['value'],r['links']==t['links'] and u['links']==v['links'],pos.get('intersects',False),pos.get('size'),pos.get('translatedSize')])
write('位置逐項.tsv',rows)
print('position',len(rows)-1,'max change',*[max(v[k]for v in rows[1:])for k in (2,3)],'mismatches',[sum(not x[i]for x in rows[1:])for i in (4,5,6)])
