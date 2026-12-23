"""Create a review-only source delta, never a shipping extension or model."""
from results import *
import subprocess
ROOT=X/TAGS['A']
def bundle():
    b=X/TAGS['Q']
    files=['extension/reader/content.js','extension/reader/vendor/NOTICE.md','extension/reader/vendor/SAKUTTO-LICENSE.txt']
    orig={str(p.relative_to(b)):sha(p)for p in (b/'extension').rglob('*')if p.is_file()}
    final={str(p.relative_to(ROOT)):sha(p)for p in (ROOT/'extension').rglob('*')if p.is_file()}
    assert set(k for k in orig.keys()|final.keys()if orig.get(k)!=final.get(k))==set(files)
    patch=''
    for f in files:
        path=b/f
        old=path.read_text()if path.exists()else''
        new=(ROOT/f).read_text()
        patch+='diff --git a/'+f+' b/'+f+'\n'+('' if path.exists() else 'new file mode 100644\n')
        patch+=''.join(difflib.unified_diff(old.splitlines(True),new.splitlines(True),'a/'+f if path.exists() else '/dev/null','b/'+f))
        z.write(P/'原始碼'/f,new)
    diff=P/'移植合併增量-僅供研究.patch'
    z.write(diff,patch)
    for path in [b,X/'bridge8'/(b/'source-project').read_text(),ROOT]:
        subprocess.run(['git','apply','--check',*(['--reverse']if path==ROOT else []),str(diff)],cwd=path,check=True)
    write('實測擴充檔案.tsv',[['相對路徑','Q SHA256','A SHA256']]+[[f,orig.get(f),final.get(f)]for f in sorted(final)])
    archive=read(z.W/'sak/manifest.json')
    assert archive['version']=='1.15.2'
    with z.zipfile.ZipFile(z.W/'sak.zip') as zp:
        names=[f for f in zp.namelist()if not f.endswith('/')]
        assert all(hashlib.sha256(zp.read(f)).hexdigest()==sha(z.W/'sak'/f)for f in names)
    proof={'Sakutto Chrome ZIP':sha(z.W/'sak.zip'),'Sakutto files':len(names),'model':z.modelsha,'app.asar':sha(ROOT/z.A/'app.asar'),'plamo-page':sha(ROOT/z.binfile),'app':str((ROOT/'VocaLume.app').resolve()),'extension':str(ROOT/'extension'),'Q':str(b/'extension'),'delta':sha(diff),'files':len(final),'before and after checks':'passed','VocaLume':read(ROOT/'extension/manifest.json')['version']}
    z.save(P/'版本及雜湊.json',proof)
    print(proof)
def evidence():
    runs=[['測次','狀態','壓力峰值','其他推論','設定負載 SHA256','原始 DOM SHA256','原生時間 SHA256','提示稽核 SHA256']]
    for f in sorted((X/'runs').glob('lane13-*-load.json')):
        k=f.name[:-10];d=read(f)
        files=[f,X/f'runs/{k}.json',X/f'runs/{k}-native.tsv',X/f'runs/{k}-prompt.tsv']
        runs.append([k,d['status'],max((v[2]for v in d['during']),default=''),max((v[3]for v in d['during']),default=''),*[sha(p) if p.exists() else '' for p in files]])
    write('測次雜湊.tsv',runs)
    rows=[['階段','項目','測試','通過','失敗','略過','檔案 SHA256']]
    import re
    for label,suffix in [('P 缺工作流程與腳本',''),('P 缺套件鎖檔','-b'),('P','-c'),('A','-d')]:
        for name in ['reader','extension']:
            file=X/('port13-source'+suffix)/(name+'.log')
            stats=[re.search('ℹ '+k+r' (\d+)',file.read_text())[1]for k in ['tests','pass','fail','skipped']]
            rows.append([label,name,*stats,sha(file)])
    write('離線回歸.tsv',rows)
if __name__=='__main__':
    if 'build'in sys.argv:bundle()
    if 'finish'in sys.argv:evidence()
