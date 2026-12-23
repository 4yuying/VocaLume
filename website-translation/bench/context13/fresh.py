from trial13 import *
from final13 import TAGS
import secrets
FP=P/'新文章'
rules="""四篇新寫的合成短文，各九段。標題不計分。每段兩項，各一分，僅主詞、動作、數量、否定、時序及條件清楚保留才給該點，允許同義改寫與語境明確的省略。另計自然度一分，繁體中文可直讀，無嚴重搭配、重複、殘句或非必要外文。單純數字或事實誤譯不扣自然度。空白、原文照抄或無法辨識得零。同文同分。
逐列以獨立亂序隱去三組名稱，同一 AI 擬題及評閱，沒有獨立人工判讀，語氣風格也可能讓評閱者推測來源。為這次的小樣本查核，不能估計真實使用的準確率。評分前只讀亂序表，不依輸出更改程式、題目與分數。"""
def freeze():
    a=[];pts=[]
    for l in (H/'fresh.txt').read_text().splitlines():
        if l.startswith('#'):
            lang,title=l[1:].split('|')
            a.append(dict(title=title,lang=lang,paras=[]))
        else:
            s,c,d=l.split('|');a[-1]['paras'].append(s);pts.append([s,c,d])
    assert [len(v['paras']) for v in a]==[9]*4
    z.save(FP/'文章.json',a);z.save(FP/'要點.json',pts);z.write(FP/'規則.md',rules+'\n')
    z.save(FP/'測前封存.json',{str(p.name):sha(p)for p in [H/'fresh.txt',H/'fresh.py',FP/'文章.json',FP/'要點.json',FP/'規則.md',X/TAGS['A']/'extension/reader/content.js',X/TAGS['A']/z.binfile,X/TAGS['A']/z.A/'app.asar',z.W/'sak.zip']})
def run():
    verify();freeze()
    data={};entries=[]
    for name in 'AQS':
        for attempt in range(1,3):
            k='lane13-new'+name+str(attempt)
            try:
                if not (X/f'runs/{k}-load.json').exists():
                    run8.ready=gate
                    run8.launch(k,TAGS[name],'blind',FP/'文章.json',False,False,'f16',None,profile12.harness12())
                r=read(X/f'runs/{k}.json')
                if r.get('error') and not r['pages']:continue
                break
            except Exception:
                if (X/f'runs/{k}.json').exists() and read(X/f'runs/{k}.json')['pages']:raise
        else:raise RuntimeError('Preflight failed')
        run8.check(r,name=='S','blind');z.fixture_check(r,'blind')
        data[name]=[(x['orig'],x['value'])for p in r['pages']for x in p['rows'][1:]]
        entries.append(k)
    keyfile=X/'runs/lane13-newkey.json'
    if not keyfile.exists():
        z.save(keyfile,dict(runs=entries,key=[''.join(secrets.SystemRandom().sample('AQS',3))for i in range(36)]))
    keys=read(keyfile)
    assert keys['runs']==entries
    for i,(s,c,d)in enumerate(read(FP/'要點.json')):
        assert all(a[i][0]==s for a in data.values())
    z.tsv(FP/'匿名表.tsv',[[i+1,s,c,d,*[data[a][i][1]for a in keys['key'][i]]]for i,(s,c,d)in enumerate(read(FP/'要點.json'))])
if __name__=='__main__':
    freeze()
    if 'run'in sys.argv:
        for _ in range(350):
            if (X/'runs/lane13-f3Q-load.json').exists() and read(X/'runs/lane13-f3Q-load.json')['status']==0:break
            time.sleep(3)
        else:raise SystemExit('No final run')
        run()
