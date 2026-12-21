from lab import *
books=[];pts=[]
for line in (C/'material.tsv').read_text().splitlines():
 if line.startswith('#'):
  lang,title=line[1:].split('\t')
  books.append(dict(lang=lang,title=title,paras=[]))
 else:
  text,a,b=line.split('\t');books[-1]['paras'].append(text)
  pts.append([str(len(pts)+1),a,b])
assert len(books)==4 and [b['lang']for b in books]==['en','en','ja','ja'] and all(len(b['paras'])==9 for b in books)
assert all(text not in (C.parent/'context2/articles.json').read_text() for b in books for text in b['paras'])
assert all(text not in (C.parent/'context3/articles.json').read_text() for b in books for text in b['paras'])
assert all(text not in (C.parent/'context4/articles.json').read_text() for b in books for text in b['paras'])
save(C/'articles.json',books)
with (R/'要點.tsv').open('x')as f:f.writelines('\t'.join(x)+'\n'for x in pts)
with (R/'事前雜湊.txt').open('x')as f:
 for p in (C/'material.tsv',C/'articles.json',R/'要點.tsv',R/'評分規則.md'):f.write(sha(p)+'  '+str(p.relative_to(D))+'\n')
