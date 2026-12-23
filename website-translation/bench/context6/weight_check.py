"""Verify just the shared public model bytes, without copying the authorization profile."""
from lab import *
def same():
 matching=[f for f in (W/'officialBase').rglob('*') if f.is_file() and not f.is_symlink() and f.stat().st_size==M.stat().st_size]
 assert len(matching)==1
 model=sha(M)
 return dict(bytes=M.stat().st_size,desktop=model,webgpu=sha(matching[0]))
if __name__=='__main__':
 a=same();print(a)
 assert a['desktop']==a['webgpu']
 if not (R/'同模型核對.json').exists():save(R/'同模型核對.json',a)
