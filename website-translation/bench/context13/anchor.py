"""Second patch. Live selection placement only. See SAKUTTO-LICENSE.txt."""
from port import *
def anchor(s):
    assert 'let top = rect.bottom + 16;' in src('src/dom/overlay.ts')
    s=once(s,'  function closeBubble() { bubble?.remove(); bubble = null; }','''  let bubbleResize;
  function closeBubble() {
    bubbleResize?.disconnect();
    bubbleResize = null;
    bubble?.remove();
    bubble = null;
  }
  // Adapted from Sakutto 1.15.2 src/dom/overlay.ts (place).
  // Copyright (c) 2026 jammaru. MIT, see vendor/SAKUTTO-LICENSE.txt.
  // Our article changes size while the card is open. Keep a live Range, not
  // a one-off client rectangle. Never write selection data into the page.
  function positionCard(card, anchor, initial) {
    if (card !== bubble || !card.isConnected) return;
    if (anchor && (!anchor.commonAncestorContainer.isConnected || anchor.collapsed)) {
      closeBubble();
      return;
    }
    const rect = anchor?.getBoundingClientRect() || initial || {left: innerWidth / 2 - 200, top: 80, bottom: 80};
    const width = innerWidth, height = innerHeight;
    const below = height - rect.bottom - 20, above = rect.top - 20;
    const available = Math.max(below, above);
    const limit = Math.max(52, Math.min(height / 2, available));
    if (card.style.maxHeight !== limit + 'px') card.style.maxHeight = limit + 'px';
    const {width: cardWidth, height: cardHeight} = card.getBoundingClientRect();
    let left = rect.left;
    if (left + cardWidth > width - 12) left = width - cardWidth - 12;
    let top = rect.bottom + 8;
    if (top + cardHeight > height - 12 && above >= below)
      top = Math.max(12, rect.top - cardHeight - 8);
    if (cardHeight > 0 && top + cardHeight > height - 12) top = height - cardHeight - 12;
    if (available < cardHeight) {
      if (rect.left >= cardWidth + 20) left = rect.left - cardWidth - 8;
      else if (width - rect.right >= cardWidth + 20) left = rect.right + 8;
    }
    card.style.left = Math.max(12, left) + 'px';
    card.style.top = Math.max(12, top) + 'px';
  }''')
    s=once(s,'async function showTranslation(text, rect) {','async function showTranslation(text, rect, anchor) {')
    s=once(s,'else showTranslation(value, range?.getBoundingClientRect() || selectionRect());','else showTranslation(value, selectionRect(), range ? range.cloneRange() : null);')
    a=s.index('    const left = Math.max(12, Math.min((rect?.left')
    b=s.index('    try {',a)
    s=s[:a]+'''    const place = () => positionCard(owner, anchor, rect);
    place();
    if (owner !== bubble) return;
    if (typeof ResizeObserver === 'function') {
      bubbleResize = new ResizeObserver(place);
      bubbleResize.observe(owner);
      bubbleResize.observe(document.documentElement);
      if (document.body) bubbleResize.observe(document.body);
      const parent = anchor?.startContainer.parentElement;
      if (parent) bubbleResize.observe(parent);
    }
'''+s[b:]
    s=once(s,"      body.textContent = translated || t('已經是目標語言。');","      body.textContent = translated || t('已經是目標語言。');\n      place();")
    return s
if __name__=='__main__':
    root=LAB/'ui-e8-port13-quick'
    out=LAB/'ui-e8-port13-anchor'
    assert not out.exists()
    out.mkdir()
    # Use the same immutable research app path as the control. Only MV3 differs.
    q=LAB/'ui-e8-quick-c'
    (out/'VocaLume.app').symlink_to(q/'VocaLume.app')
    for file in ('.ready','source-project','extension'):
        sp.run(['/bin/cp','-cR',str(root/file),str(out/file)],check=True)
    f='extension/reader/content.js'
    old=(root/f).read_text();new=anchor(old)
    patch='diff --git a/'+f+' b/'+f+'\n'+''.join(difflib.unified_diff(old.splitlines(True),new.splitlines(True),'a/'+f,'b/'+f))
    diff=OUT/'浮窗跟隨選取範圍.patch'
    emit(diff,patch)
    sp.run(['git','apply','--check',str(diff)],cwd=root,check=True)
    sp.run(['git','apply',str(diff)],cwd=out,check=True)
    assert (out/f).read_text()==new
    sp.run(['git','apply','--reverse','--check',str(diff)],cwd=out,check=True)
    print(out,hashlib.sha256(patch.encode()).hexdigest())
