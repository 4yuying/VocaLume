import hashlib, json, tarfile, pathlib, re, statistics, sys, unicodedata
from collections import Counter
from math import gcd
import soundfile as sf
from scipy.signal import resample_poly
from opencc import OpenCC
from pathlib import Path

if sys.argv[1] == 'prepare':
    refs = {}
    for line in Path('content.txt').read_text(encoding='utf-8').splitlines():
        columns = line.split('\t')
        if len(columns) >= 5:
            refs[columns[0]] = columns[-1]
    fixtures = json.loads(Path('e2e/yue-fixtures.json').read_text())
    entries = {item['id']: item for item in fixtures}
    Path('samples').mkdir(exist_ok=True)
    with tarfile.open('wav.tar.gz', 'r|gz') as tar:
        for member in tar:
            name = pathlib.PurePosixPath(member.name).name
            if name not in entries:
                continue
            import io
            raw = tar.extractfile(member).read()
            assert hashlib.sha256(raw).hexdigest() == entries[name]['sha256'], name
            audio, rate = sf.read(io.BytesIO(raw), always_2d=True, dtype='float32')
            d = gcd(rate, 16000)
            path = f'samples/{name}'
            sf.write(path, resample_poly(audio.mean(axis=1), 16000//d, rate//d), 16000, subtype='PCM_16')
            entries[name].update(path=path, reference=refs[name])
            if all('path' in row for row in fixtures):
                break
    assert len(fixtures) == 40 and all('reference' in row for row in fixtures)
    Path('yue-fixtures.json').write_text(json.dumps(fixtures), encoding='utf-8')
else:
    cc = OpenCC('t2s')
    def norm(t):
        return ''.join(c for c in cc.convert(unicodedata.normalize('NFKC', t).lower()) if c.isalnum())
    def words(t):
        return Counter(re.findall(r"[a-z]+(?:'[a-z]+)?",unicodedata.normalize('NFKC',t).lower()))
    def dist(a,b):
        prev=list(range(len(b)+1))
        for i,c in enumerate(a,1):
            nxt=[i]
            for j,d in enumerate(b,1):
                nxt.append(min(nxt[-1]+1,prev[j]+1,prev[j-1]+(c!=d)))
            prev=nxt
        return prev[-1]
    for mode in ('auto','yue'):
        d=json.loads(Path(f'yue-{mode}.json').read_text(encoding='utf-8'))
        assert len(d)==40
        for subset in (d,[r for r in d if r['mixed']]):
            chars=sum(len(norm(r['reference'])) for r in subset)
            errors=sum(dist(norm(r['reference']),norm(r['text'])) for r in subset)
            missing=sum((words(r['reference'])-words(r['text'])).total() for r in subset)
            total=sum(words(r['reference']).total() for r in subset)
            print(mode,len(subset),f'CER {100*errors/chars:.2f}%',f'English not matched {missing}/{total}',f'final p50 {statistics.median(r["tail"] for r in subset):.1f} ms')
