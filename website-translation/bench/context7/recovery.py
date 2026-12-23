"""Bounded, local-only recovery of an initial cold transport miss.
Restore a missed lead only after an actual subsequent paragraph completes."""
from angles import *
def recover(web):
 web=web.copy()
 c=web['content.js'];t=web['text-tools.js']
 # Export a boolean, not the contents of any preceding or hidden paragraph.
 t=replace(t,'  function articleHeading(owner, blocks, direction, run) {',r'''  function eligibleLead(node, blocks, run, direction) {
    return document.visibilityState === 'visible' && articleAllowed(node) &&
      !!readableParagraph(node, blocks, run, direction);
  }
  function articleHeading(owner, blocks, direction, run) {''')
 t=replace(t,'articleHeading, refersBack, reportedAction,','articleHeading, eligibleLead, refersBack, reportedAction,')
 c=replace(c,'    const previewId = onPreview ? ++nextPreview : undefined;',r'''    if (local === 'recover-lead') {
      // Do not use the generic fallback on a disconnected port or an old worker.
      if (!Number.isSafeInteger(pageRun) || priority || glossary.length || prose ||
          !page.active || page.run !== pageRun || location.href !== page.route ||
          document.visibilityState !== 'visible' || !settings.desktop) throw new Error('cancelled');
      const response = await chrome.runtime.sendMessage({type: 'reader-local-recovery', pageRun, text, direction});
      if (!response?.ok) throw new Error(response?.error || 'failed');
      return String(response.text || '').trim();
    }
    const previewId = onPreview ? ++nextPreview : undefined;''')
 c=replace(c,'        return request(part, direction, priority, local, glossary,',r'''        if (local === 'recover-lead') {
          if (!page.active || !settings.desktop || settings.glossary.length || settings.target !== 'zh' ||
              page.mode !== 'bilingual' || page.blocks.get(owner)?.run !== run || parts.length !== 1 ||
              !T.eligibleLead(owner, page.blocks, run, direction)) throw new Error('cancelled');
          return request(part, direction, false, local, glossary, undefined, prose, run);
        }
        return request(part, direction, priority, local, glossary,''')
 c=replace(c,'  async function translateBlock(element) {',r'''  async function recoverVisibleLead() {
    const lead = page.coldLead;
    if (!lead?.laterFinal || lead.entry.state !== 'failed' || !lead.timedOut) return;
    // Consume before dispatch. A later final, mutation, or a second timeout
    // must not enqueue yet another request for this page.
    page.coldLead = null;
    const {element, entry, run, generation} = lead;
    // A hidden page and a background tab are different checks. A windowless
    // browser may report a background document as visible. Check with no text.
    if (document.visibilityState !== 'visible' || !extensionOn) return;
    try {
      const current = await chrome.runtime.sendMessage({type: 'reader-recovery-active'});
      if (!current?.ok) return;
    } catch { return; }
    if (epoch !== generation || !page.active || !extensionOn || !settings.desktop || settings.target !== 'zh' ||
        page.mode !== 'bilingual' || page.run !== run || location.href !== page.route ||
        page.blocks.get(element) !== entry || entry.state !== 'failed' || entry.run !== run || settings.glossary.length ||
        entry.source !== lead.source || entry.source !== blockSource(element) ||
        !automaticPageAllowed(element, entry.source) || !page.failed) return;
    const direction = T.directionFor(entry.source, settings.target, element.closest('[lang]')?.lang || pageLang());
    if (!['ja-zh','en-zh'].includes(direction) || !T.eligibleLead(element, page.blocks, run, direction) ||
        T.readerParts(entry.source, direction === 'ja-zh' ? 230 : 420).length !== 1) return;
    page.failed--;
    if (!page.failed) page.error = '';
    entry.state = 'waiting';
    void translateBlock(element, true);
  }
  async function translateBlock(element, recovering = false) {''')
 # Other callers occasionally use forEach(translateBlock); require the literal boolean.
 # A fast rejection can beat the very first IntersectionObserver callback.
 # Only the explicit button or a checked local recovery can reset this state.
 c=replace(c,"    if (!entry || !page.active || entry.state === 'busy') return;","    if (!entry || !page.active || entry.state === 'busy' || entry.state === 'failed') return;")
 c=replace(c,'        const translated = await translate(source, {owner: element, lang:',"        const translated = await translate(source, {owner: element, local: recovering === true ? 'recover-lead' : false, lang:")
 c=replace(c,"      if (!page.lead && element.matches('p')) {",r"""      if (page.coldLead?.entry === entry) page.coldLead = null;
      else if (page.coldLead && page.coldLead.run === entry.run && element.matches('p') &&
          element.querySelector(':scope > .vlr-tr[data-vlr]')) {
        page.coldLead.laterFinal = true;
        recoverVisibleLead();
      }
      if (!page.lead && element.matches('p')) {""")
 c=replace(c,"  function detachBlock(element, entry) {","  function detachBlock(element, entry) {\n    if (page.coldLead?.entry === entry) page.coldLead = null;")
 c=replace(c,"      if (page.blocks.get(element) === entry) { element.querySelector(':scope > .vlr-tr')?.remove(); entry.state = 'failed'; page.failed++; page.error = String(error?.message || error || ''); }",r"""      if (page.blocks.get(element) === entry) {
        element.querySelector(':scope > .vlr-tr')?.remove();
        entry.state = 'failed'; page.failed++; page.error = String(error?.message || error || '');
        if (page.coldLead?.entry === entry) {
          if (/^translate timed out$/iu.test(page.error)) {
            page.coldLead.timedOut = true;
            recoverVisibleLead();
          } else page.coldLead = null;
        }
      }""")
 # The only recorded lead is the one the reader itself eagerly dispatched.
 c=replace(c,"            el.contains(document.elementFromPoint(x,y))) void translateBlock(el);",r"""            el.contains(document.elementFromPoint(x,y))) {
          if (!page.coldLead && !page.lead && entry.state !== 'failed' && !settings.glossary.length &&
              el.matches('article > p, article > section > p')) {
            page.coldLead = {element: el, entry, source: blockSource(el), run: page.run, generation: epoch};
          }
          void translateBlock(el);
        }""")
 c=replace(c,'    page.blocks.clear();','    page.blocks.clear();\n    page.coldLead = null;')
 c=replace(c,'      page.lead = false;\n      memo.clear();','      page.lead = false;\n      page.coldLead = null;\n      memo.clear();')
 c=replace(c,'    page.run = (page.run || 0) + 1; page.route = location.href; page.lead = false;', '    page.run = (page.run || 0) + 1; page.route = location.href; page.lead = false; page.coldLead = null;')
 # Never grant a retry to manual action, removed blocks or replace-mode requests.
 c=replace(c,'  function retryFailed() {','  function retryFailed() {\n    page.coldLead = null;')
 a=(X/'next/extension/reader-background.mjs').read_text()
 a=replace(a,"    if (message?.type === 'reader-translate') {",r"""    if (message?.type === 'reader-recovery-active') {
      reply({ok: !!sender.documentId && sender.frameId === 0 && sender.tab?.active === true &&
        Number.isInteger(sender.tab.id)});
      return;
    }
    if (message?.type === 'reader-local-recovery') {
      if (!sender.documentId || sender.frameId !== 0 || sender.tab?.active !== true ||
          !Number.isInteger(sender.tab.id) || !Number.isSafeInteger(message.pageRun) ||
          !['ja-zh','en-zh'].includes(message.direction) || typeof message.text !== 'string' ||
          !message.text.trim() || message.text.length > (message.direction === 'ja-zh' ? 230 : 420)) {
        reply({ok: false, error: 'cancelled'});
        return;
      }
      const run = sender.documentId + ':' + message.pageRun;
      Promise.resolve().then(() => translate(message.text, message.direction, [], false, 'recover-lead', undefined, run))
        .then(text => reply({ok: true, text}), error => reply({ok: false, error: error?.message || 'failed'}));
      return true;
    }
    if (message?.type === 'reader-translate') {""")
 b=(X/'next/extension/background.js').read_text()
 b=replace(b,'const readerTranslation=(text,direction,glossary,priority,_local,onPreview,pageRun,pageHeading)=>permitted(()=>translate(text,direction,priority,false,glossary,onPreview,pageRun||true,pageHeading));',r"""const readerTranslation=(text,direction,glossary,priority,local,onPreview,pageRun,pageHeading)=>permitted(async check=>{
 if(local==='recover-lead'){
  const current=await settings();
  check();
  if(!pageRun||priority||glossary.length||current.speechMode!=='desktop'||selectedApi(current)!=='auto')throw new Error('cancelled');
  // A later final established readiness. Reuse the shorter warm budget.
  return localTranslation(text,direction,LOCAL_RETRY_MS,[],false,false,undefined,pageRun);
 }
 return translate(text,direction,priority,false,glossary,onPreview,pageRun||true,pageHeading);
});""")
 web.update({'content.js':c,'text-tools.js':t,'../background.js':b,'../reader-background.mjs':a})
 return web
def selected(layout='calm'):
 return recover(variants(flags('age-place-compact-shift-topic'),layout))
def deploy(tag,helper='four',layout='calm',web=None):
 edits=web or selected(layout)
 for n,s in edits.items():
  sp.run(['node','--input-type=module','--check'],input=s.encode(),check=True)
 return runtime(tag,helper,edits)
if __name__=='__main__':deploy(sys.argv[1])
