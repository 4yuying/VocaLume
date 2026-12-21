"""Resolve only the passive post-run verbatim reader on the public long fixture, before collecting any timing."""
import trial as t
from trial import *
work=Path(speedlink.read_text())
scope=work/'observer'
original=read(bundle)
assert sha(bundle)==read(work/'before.json')['frozen']
assert all(sha(work/k)==v for k,v in original['timing'].items())
fixture=W/'upstream/bench/pages/long-article.html'
assert fixture.read_text().count('data-bench-id=')==44 and not fixture.read_text().count('data-k=')
record=R/'交錯觀測修正.json'
if not record.exists():
 assert not list(work.glob('*.log'))
 scope.mkdir();(scope/'quality').mkdir()
 for k in original['timing']:shutil.copyfile(work/k,scope/k)
 target=scope/'suites.mjs';s=target.read_text()
 selector="const verbatim=await p.evaluate(()=>[...document.querySelectorAll('[data-k]')]"
 assert s.count(selector)==1
 target.write_text(s.replace(selector,selector.replace('[data-k]','[data-k],[data-bench-id]')))
 subprocess.run(['node','--check',str(target)],check=True)
 save(record,dict(date=time.time(),changes='Read verbatim after completion via same selector as timed observation. No changes to timing, launch, measurements or blind.',started=0,fixture=sha(fixture),script=sha(Path(__file__)),order=sha(work/'order.json'),before=original['timing'],after={k:sha(scope/k) for k in original['timing']}))
proof=read(record)
assert proof['script']==sha(Path(__file__)) and proof['order']==sha(work/'order.json') and proof['fixture']==sha(fixture)
assert all(sha(scope/k)==v for k,v in proof['after'].items())
assert (scope/'suites.mjs').read_text().replace("const verbatim=await p.evaluate(()=>[...document.querySelectorAll('[data-k],[data-bench-id]')]","const verbatim=await p.evaluate(()=>[...document.querySelectorAll('[data-k]')]")==(work/'suites.mjs').read_text()
code=inspect.getsource(t.run)
assert code.count("str(work/'run.mjs')")==1
exec(code.replace("str(work/'run.mjs')","str(work/'observer/run.mjs')"),t.__dict__)
t.main('timing')
