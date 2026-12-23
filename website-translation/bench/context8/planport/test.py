"""Offline, CPU-only planner tests run in memory. No model or profile is needed."""
import json
from pathlib import Path
import subprocess
import sys
from transform import apply, HERE, TEXT, CONTENT, BACK, CLIENT

path = HERE.parents[2] / 'validation/語境七/maple/原始碼/candidate'
files = {k: (path / k).read_text() for k in (TEXT,CONTENT,BACK,CLIENT)}
standalone = apply(dict(files), batch=False)
labels = apply(dict(files))
body = apply(dict(files), body=True)
for name, values in [('split',standalone), ('labels',labels), ('paragraphs',body)]:
    for key in files:
        typ = 'module' if key in (BACK,CLIENT) else 'commonjs'
        subprocess.run(['node','--input-type='+typ,'--check'],input=values[key],text=True,check=True)
    if name == 'split':
        assert values[BACK] == files[BACK] and values[CLIENT] == files[CLIENT]
        assert 'reader-local-lines' not in values[CONTENT]
    else:
        assert 'reader-local-lines' in values[CONTENT] and 'reader-local-lines' in values[CLIENT]
    print(name, 'syntax and scope verified', flush=True)
assert labels[CONTENT] != body[CONTENT]
assert all(labels[k]==body[k] for k in [BACK,CLIENT])
subprocess.run(['node','--disable-warning=ExperimentalWarning',str(HERE/'test.cjs')],
               input=json.dumps(dict(text=body[TEXT], js=body[CONTENT], labels=labels[CONTENT], background=body[BACK], client=body[CLIENT]),ensure_ascii=False),
               text=True,check=True)
