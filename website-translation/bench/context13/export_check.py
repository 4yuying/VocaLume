"""Evidence archive and lightweight reproducibility checks."""
from results import *
import urllib.parse,re
def audit():
    files=list(P.rglob('*'))
    for path in files:
        if not path.is_file()or path.suffix!='.md':continue
        for name in re.findall(r'\]\(([^)]+)\)',path.read_text()):
            if name.startswith(('https:', '#')):continue
            assert (path.parent/urllib.parse.unquote(name.split('#')[0])).resolve().exists(),(path,name)
    for f in [*(H.glob('*.py'))]:compile(f.read_text(),str(f),'exec')
    tab=list(csv.reader((P/'實測擴充檔案.tsv').open(),delimiter='\t'))[1:]
    assert len(tab)==538
    a=X/TAGS['A'];q=X/TAGS['Q']
    assert all(sha(a/f)==digest for f,old,digest in tab)
    assert all(sha(q/f)==old for f,old,digest in tab if old)
    assert all(sha((X/'port13-source-d')/f)==digest for f,old,digest in tab)
    assert sha(a/'extension/reader/vendor/SAKUTTO-LICENSE.txt')==sha(H/'SAKUTTO-LICENSE.txt')
    assert sha(a/'extension/reader/content.js')==read(P/'新文章/測前封存.json')['content.js']
    assert all(sha(P/'新文章'/k)==v for k,v in read(P/'新文章/評分封存.json').items())
    print('links, python, both measured trees, test copy, frozen hashes verified')
def seal():
    audit()
    todo=[p for folder in (H,P) for p in sorted(folder.rglob('*')) if p.is_file() and p.name!='SHA256SUMS.txt' and not p.name.startswith('.')and '__pycache__' not in p.parts]
    z.write(P/'SHA256SUMS.txt',''.join(sha(p)+'  '+str(p.relative_to(D))+'\n' for p in todo))
    print(len(todo),sha(P/'SHA256SUMS.txt'))
if __name__=='__main__':seal()if 'seal'in sys.argv else audit()
