"""Read only geometry collected by the real DOM harness. Pixel units."""
from measure import *
from trial import mapping
def summarize(choices,label):
 overview=[['對照','寬度','雙語位置數','有譯文','保留原文','原譯並列或分行','字形重疊','雙語裁切','重複譯行','同列','同列最小間隔','換行最小間隔','替換非空','替換裁切','版寬超出','輸入內容原樣','還原差異','跨段選取全部','跨段選取還原']]
 overview[0][17]='跨段選取兩段均在原位'
 overview[0].extend(['跨段選取兩段均在浮窗','跨段選取完整','實際起始模式','切換後模式'])
 rows=[['版本','寬度','位置','原文','譯文','原文仍在','第二譯行','裁切','佈局','間隔 px','字形相交','起點縮排 px','原字級','譯字級','替換','替換裁切','原連結數','換後連結數']]
 for arm,key in choices:
  r=read(B/'runs'/(key+'.json'))
  assert len(r['pages'])==4 and r['pages'][-1]['name']=='across' and not r.get('error')
  cross=r['pages'][-1];name=mapping.get(arm,arm)
  popup=any('selection' in str(t[1]).split() and len([line for line in str(t[-1]).splitlines()if re.search('[一-鿿]',line)])>=2 for t in cross.get('popup',[]))
  for w,p in zip([320,390,1140],r['pages'][:3]):
   a=p['rows'];g=p['positions'];b=p['replaced']
   assert len(a)==len(g)==len(b)==13 and p['overflow'][1]==w
   assert len(set(x['k']for x in a))==13
   inline=[x['gap']for x in g if x.get('inline')]
   below=[x['gap']for x in g if x['parallel'] and not x['inline']]
   overview.append([name,w,len(a),sum(bool(x['value'])for x in a),sum(x['orig']==x['source']for x in a),sum(x['parallel']for x in g),
    sum(bool(x.get('intersects'))for x in g),sum(bool(x['clipped'])for x in a),sum(x['lines']>1 for x in a),len(inline),min(inline,default=''),min(below,default=''),
    sum(bool(x['value'])for x in b),sum(bool(x['clipped'])for x in b),p['overflow'][0]-p['overflow'][1],p['overflow'][2]=='Do not edit my draft.',len(p['diff']),bool(cross.get('complete')),cross['before']==cross['restored']])
   overview[-1].extend([popup,bool(cross.get('complete')) or popup,p['initial'].get('display','雙語指令'),p.get('swapped',{}).get('display','')])
   for x,y,z in zip(a,g,b):
    assert x['k']==y['k']==z['k']
    rows.append([name,w,x['k'],x['orig'],x['value'],x['orig']==x['source'],x['lines']>1,bool(x['clipped']),'同列' if y.get('inline') else '換行' if y['parallel'] else '未並列',y.get('gap',''),y.get('intersects',''),y.get('indent',''),y.get('size',''),y.get('translatedSize',''),z['value'],bool(z['clipped']),len(x['links']),len(z['links'])])
 tsv(R/(label+'版位總表.tsv'),overview);tsv(R/(label+'版位逐項.tsv'),rows)
 for r in overview[1:]:print(r)
if __name__=='__main__':
 summarize([s.split(':',1)for s in sys.argv[2:]],sys.argv[1])
