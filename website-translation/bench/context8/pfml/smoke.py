"""Lightweight, offline checks with no scratch files or browser profiles."""
from pathlib import Path
import json, subprocess, sys
from transform import apply, HERE
project = HERE.parents[2]
ui = Path(sys.argv[1] if len(sys.argv)>1 else '/Volumes/VLWeb7/ui2/work')
baseline = project / 'validation/語境七/maple/原始碼/candidate'
assert baseline.is_dir()
for context in (True,False):
    files = {f.relative_to(baseline).as_posix():f.read_text() for f in baseline.rglob('*')
             if f.is_file() and not f.name.startswith('.')}
    applied = apply(files,context)
    subprocess.run(['node',str(HERE/'smoke.cjs'),str(ui),'with' if context else 'without'],
                   input=json.dumps(applied,ensure_ascii=False),text=True,check=True)
