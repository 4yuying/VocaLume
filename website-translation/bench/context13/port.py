"""Copy a research build, port Sakutto 1.15.2's selection scheduler and icon placement.
MIT, Copyright (c) 2026 jammaru. See SAKUTTO-LICENSE.txt.
No changes to underlying apps or upstream worktrees.
"""
from pathlib import Path
import subprocess as sp, hashlib, difflib, textwrap, sys
H=Path(__file__).resolve().parent
OUT=H.parents[1]/'validation/語境十三'
LAB=Path('/Volumes/VLWeb7')
SRC=Path('/Volumes/VLWeb471/upstream')
PIN='f7ee8bc6d0f6d61a779ec4033042a9d3ad2ea141'
def src(file):
    return sp.check_output(['git','-C',str(SRC),'show',PIN+':'+file]).decode()
def once(s, a, b):
    assert s.count(a)==1,a
    return s.replace(a,b)
def emit(f,s):
    if f.exists(): assert f.read_text()==s
    else:
        with f.open('x') as out:out.write(s)
def content(s):
    session=src('src/dom/session.ts')
    assert 'if (this.selectionBusy() && next.value.role !== \'selection\') break;' in session
    # Retain VocaLume's independent interactive slot. Only explicit local selections
    # suspend new page work. Priority subtitle requests must not hold up an article.
    s=once(s,'  const urgent = [];','''  const urgent = [];
  // Adapted from Sakutto 1.15.2 src/dom/session.ts (selectionBusy, pump).
  // Copyright (c) 2026 jammaru. MIT, see vendor/SAKUTTO-LICENSE.txt.
  const activeSelections = new Set();
  function selectionBusy() { return activeSelections.size > 0; }''')
    s=once(s,'      const job = urgent.shift() || nextReadingJob();','''      // A selection can start while a page batch is in flight. Let the batch
      // finish but do not fill more page slots until the selection settles.
      if (selectionBusy() && !urgent.length) break;
      const job = urgent.shift() || nextReadingJob();
      if (job.selection) activeSelections.add(job);''')
    s=once(s,'        if (separate) single--;','''        if (job.selection) activeSelections.delete(job);
        if (separate) single--;''')
    s=once(s,'wide = false, pack, key) =>','wide = false, pack, key, selection = false) =>')
    s=once(s,'reject, owner, wide, pack, key, cost:', 'reject, owner, wide, pack, key, selection, cost:')
    s=once(s,'parts.length === 1 ? pack : undefined, key)))','parts.length === 1 ? pack : undefined, key, priority && local === true)))')
    s=once(s,'      epoch++; memo.clear(); previews.clear();','      epoch++; activeSelections.clear(); memo.clear(); previews.clear();')
    # Reuse the actual function body, dropping TypeScript annotations only.
    upstream=src('src/dom/overlay.ts')
    body=upstream.split('export function selectionIconBox(',1)[1].split('  const size = SELECTION_ICON_PX;',1)[1].split('\n}',1)[0]
    body=once(body,'(left: number, top: number): boolean =>','(left, top) =>')
    body=once(body,'  return { left, top };','''  // Tall selections may have no vertical gap. Try the left edge as well.
  if (overlaps(left, top)) {
    if (anchor.left - gap - size >= margin) left = anchor.left - gap - size;
    else if (anchor.right + gap + size <= width - margin) left = anchor.right + gap;
    else if (anchor.bottom + size <= viewport.height) top = anchor.bottom;
    else if (anchor.top >= size) top = anchor.top - size;
    else if (anchor.left >= size) left = anchor.left - size;
    else if (anchor.right + size <= viewport.width) left = anchor.right;
    else return null; // Keep the selection legible, menu and keyboard remain available.
  }
  return { left, top };''')
    icon='''// Adapted from Sakutto 1.15.2 src/dom/overlay.ts (selectionIconBox).
// Copyright (c) 2026 jammaru. MIT, see vendor/SAKUTTO-LICENSE.txt.
function selectionIconBox(anchor, viewport) {
  const size = 28; // VocaLume .fab
  if (viewport.width < size || viewport.height < size) return null;'''+body+'''
}'''
    icon=icon.replace('const margin = 8;', 'const margin = Math.min(8, (viewport.width - size) / 2, (viewport.height - size) / 2);')
    hook="  document.addEventListener('mouseup', event => {"
    s=once(s,hook,textwrap.indent(icon,'  ')+'\n'+hook)
    target="      fab = document.createElement('button');"
    s=once(s,target,'''      const position = selectionIconBox(rect, {width: innerWidth, height: innerHeight});
      if (!position) return;
'''+target)
    a=s.index('      fab.style.left =')
    b=s.index("      fab.addEventListener('mousedown'",a)
    return s[:a]+'''      fab.style.left = position.left + 'px';
      fab.style.top = position.top + 'px';
'''+s[b:]
def build(base):
    assert base in ('words','quick')
    assert LAB.is_mount() and SRC.is_dir()
    assert src('LICENSE')==(H/'SAKUTTO-LICENSE.txt').read_text()
    root=LAB/('ui-e8-'+base+'-c')
    out=LAB/('ui-e8-port13-'+base)
    assert not out.exists()
    files={'extension/reader/content.js':content((root/'extension/reader/content.js').read_text()),
        'extension/reader/vendor/SAKUTTO-LICENSE.txt':src('LICENSE'),
        'extension/reader/vendor/NOTICE.md':(root/'extension/reader/vendor/NOTICE.md').read_text()+'''
## Website translation

Portions of page segmentation, batching, selection priority and icon placement
are adapted from [Sakutto 1.15.2](https://github.com/jammaru/sakutto/tree/v1.15.2)
at f7ee8bc6d0f6d61a779ec4033042a9d3ad2ea141, Copyright (c) 2026 jammaru.
See [MIT license](SAKUTTO-LICENSE.txt). The scheduler in reader/content.js
adapts src/dom/session.ts and the button geometry uses src/dom/overlay.ts.
Model weights are not bundled.
'''}
    patch=''
    for f,s in files.items():
        path=root/f
        old=path.read_text() if path.is_file() else ''
        patch+='diff --git a/'+f+' b/'+f+'\n'+('' if path.exists() else 'new file mode 100644\n')
        patch+=''.join(difflib.unified_diff(old.splitlines(True),s.splitlines(True),'a/'+f if path.exists() else '/dev/null','b/'+f))
    diff=OUT/'Sakutto-選取優先與按鈕位置.patch'
    emit(diff,patch)
    sp.run(['git','apply','--check',str(diff)],cwd=root,check=True)
    sp.run(['/bin/cp','-cR',str(root),str(out)],check=True)
    sp.run(['git','apply',str(diff)],cwd=out,check=True)
    for f,s in files.items():assert (out/f).read_text()==s
    sp.run(['git','apply','--reverse','--check',str(diff)],cwd=out,check=True)
    print(out,hashlib.sha256(patch.encode()).hexdigest())
if __name__=='__main__':build(sys.argv[1])
