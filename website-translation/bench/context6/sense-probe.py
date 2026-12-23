from direct import *
def with_terms(src,lang,context,glossary):
 out=parts(src,lang,context)
 at=3 if context else 1
 data=[[TAG+'glossary',True]]
 for k,v in glossary:
  assert k in src
  data+=[['<|plamo:index|>',True],[k,False],['<|plamo:item|>',True],[v,False]]
 return out[:at]+data+out[at:]
def probe(key):
 a=article_set()
 pool=[(a[3]['paras'][6],'ja',a[3]['paras'][0],[('返し','歸還')]),
       (a[3]['paras'][7],'ja',a[3]['paras'][0],[('返す','歸還')]),
       ('傘を借りたら、どこに返せばよいのでしょうか。','ja','駅前で傘の貸し出しを始めました。',[('返せ','歸還')]),
       ('翌週までに返す必要があるので忘れないでください。','ja','図書室に並ぶ絵本は無料で借りることができる。',[('返す','歸還')]),
       ('傷んだ器具を返却する時はひと言添えてください。','ja','運動用具は窓口で借りることができる。',[('返却','歸還')]),
       (a[0]['paras'][5],'en',a[0]['paras'][0],[('cast','演員')]),
       ('Both members of the cast stayed after the show.','en','They appeared at the theatre yesterday.',[('cast','演員')]),
       ('The cast only gets a few days to rehearse.','en','His next film is a dark comedy.',[('cast','演員')])]
 out=[]
 with Model('ntiming',key) as m:
  for i,(s,l,c,g) in enumerate(pool):
   for label,pr in [('solo',parts(s,l)),('context',parts(s,l,c)),('glossary',with_terms(s,l,'',g)),('both',with_terms(s,l,c,g))]:
    r=m.batch([pr])[0]
    assert r['status']=='done'
    out.append([i+1,label,s,r['value']])
 tsv(R/(key+'.tsv'),[['題','方案','原文','譯文']]+out)
if __name__=='__main__':probe('sense-probe')
