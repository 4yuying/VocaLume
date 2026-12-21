from pathlib import Path
import os
q=Path(os.environ['W'])/'study4'
assert q==Path('/Volumes/VLWeb471/study4')
p=q/'desktop-app/src/main/page-metal.ts'
s=p.read_text()
old="const decoder = new PageMetal(spawn(bin, [model, lib, 'q8']))"
assert s.count(old)==1
p.write_text(s.replace(old,"""// Research App only. Leave the default and the desktop preference unchanged.
    const kv = process.env.VL_STUDY_WEB_KV === 'f16' ? 'f16' : 'q8'
    const decoder = new PageMetal(spawn(bin, [model, lib, kv]))"""))
p=q/'desktop-app/src/main/slm-worker.ts'
s=p.read_text()
old="        if (direct instanceof PageMetal) direct.onTiming = line => log.info('Model phase native-timing', line)"
assert s.count(old)==1
p.write_text(s.replace(old,old+"""
        if (direct instanceof PageMetal && process.env.VOCALUME_CAPTION_TIMING === '1') {
          log.info('Model phase page-cache', process.env.VL_STUDY_WEB_KV === 'f16' ? 'f16' : 'q8')
        }"""))
