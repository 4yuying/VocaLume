from pathlib import Path
import os,shutil,subprocess
W=Path(os.environ['W'])
root=W/'study3'
assert W==Path('/Volumes/VLWeb471')
def revise(name,*entries):
 p=root/name
 s=p.read_text()
 for a,b in entries:
  assert s.count(a)==1,(name,a)
  s=s.replace(a,b)
 p.write_text(s)
# This opt-out is a lab control. It disables admission for short jobs, never the queue.
revise('desktop-app/src/main/extension-companion.ts',
 ("(excerpt && from === 'ja' ? 24 : 60)","(from === 'ja' ? 24 : 60)"),
 ("const sibling = webGroup && !retried ?", """// Counterfactual for this isolated build only. Retain the exact same decoder and prompt.
          const alone = process.env.VL_STUDY_SERIAL_SHORT === '1' && from === 'ja' && (m.text?.length ?? 0) < 60
          const sibling = webGroup && !alone && !retried ?"""),
 ("return webGroup && !signal.aborted ? pages.own(webGroup, signal, operate)", "return webGroup && !signal.aborted && !(process.env.VL_STUDY_SERIAL_SHORT === '1' && from === 'ja' && (m.text?.length ?? 0) < 60) ? pages.own(webGroup, signal, operate)"))
revise('desktop-app/src/main/slm-worker.ts',("""        await direct.exchange(buildPlamo3Parts('こんばんは。', 'ja', 'ko'), 64)""","""        // Exercise prefill and the first incremental decode. A bounded probe
        // can end at its token cap. Real requests never swallow this error.
        const bounded = direct instanceof PageMetal && process.env.VL_STUDY_FULL_PROBE !== '1'
        try {
          await direct.exchange(buildPlamo3Parts('こんばんは。', 'ja', 'ko'), bounded ? 2 : 64)
        } catch (error) {
          if (!bounded || !(error instanceof GenerationLimitReached)) throw error
        }"""))
revise('extension/reader/content.js',
 ("const excerpt = page.lead && page.run === run", """// Queue following paragraphs without waiting for the first DOM repaint.
        // The first paragraph remains unpaired. Admission only needs the previous
        // paragraph's slot, never its text. References have a separate gate.
        const previous = owner?.previousElementSibling;
        const follower = page.lead || (settings.desktop && page.mode === 'bilingual' &&
          owner?.matches('main > article > p') && previous?.matches('p') &&
          page.blocks.has(previous) && (direction === 'en-zh' || direction === 'ja-zh'));
        const excerpt = follower && page.run === run"""),
 ("owner?.matches('p') && page.lead && page.run === run","owner?.matches('p') && follower && page.run === run && location.href === page.route"),
 ("(excerpt && direction === 'ja-zh' && part.length >= 24)", "(direction === 'ja-zh' && !prose && !glossary.length && part.length >= 24)"))
