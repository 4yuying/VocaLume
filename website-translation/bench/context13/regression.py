"""Run the original local tests on a disposable source clone with the same extension."""
from trial13 import *
import subprocess as sp
def main():
    root=X/('ui-e8-port13-anchor' if 'anchor'in sys.argv else TAGS['P'])
    origin=X/'bridge8'/(root/'source-project').read_text()
    roll=X/('port13-source-'+sys.argv[1])
    assert sys.argv[1].isalnum()
    assert not roll.exists()
    roll.mkdir()
    (roll/'desktop-app').mkdir()
    for name in ['extension','.github','scripts','ui-language.mjs','ui-messages.mjs','iphone-app','website','youtube-pwa','desktop-app/scripts','desktop-app/package.json','desktop-app/package-lock.json','desktop-app/resources/mlx-whisper-bridge.py','desktop-app/src','docs','LICENSE','README.md','CHANGELOG.md','popup-locale.mjs']:
        entry=(root if name=='extension' else origin)/name
        if entry.exists():
            (roll/name).parent.mkdir(exist_ok=True,parents=True)
            z.duplicate(entry,roll/name)
    for name in ['tmp','home']:(roll/name).mkdir()
    env=dict(z.env(roll/'home'),READER=str(roll/'extension/reader/content.js'),TMPDIR=str(roll/'tmp'),EXT=str(roll/'extension'),LAB=str(roll),CI='1',BUILD=str(roll/'desktop-app'),NPM_CONFIG_OFFLINE='true')
    suites=[('reader', ['node','--test',str(H/'port.test.mjs'),str(H.parent/'context10/names.test.mjs')]),
        ('extension',['node','--test','--test-concurrency=2',*sorted(str(t.relative_to(roll))for t in (roll/'extension/tests').glob('*.test.mjs'))])]
    for name,cmd in suites:
        log=roll/(name+'.log')
        with log.open('xb')as fp:rc=sp.run(cmd,env=env,cwd=roll,stdout=fp,stderr=sp.STDOUT).returncode
        print(name,rc,sha(log),flush=True)
        print('\n'.join(line[:150]for line in log.read_text(errors='replace').splitlines() if line.startswith(('ℹ ','✖ ','not ok ','# pass','# fail','# skipped')))[-1000:])
if __name__=='__main__':main()
