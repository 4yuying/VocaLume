"""Create an independent experiment on top of the frozen two-lane source."""
from pathlib import Path
import os
W=Path(os.environ['W'])
def change(file,edits):
 p=W/'quality-dev'/file
 s=(W/'web-candidate9'/file).read_text()
 for a,b in edits:
  assert a in s,a
  s=s.replace(a,b)
 p.write_text(s)
change('extension/reader/content.js',[
 ("onPreview, prose, pageRun) {","onPreview, prose, pageRun, pageHeading) {"),
 ("...(pageRun && {pageRun}),","...(pageRun && {pageRun}), ...(pageRun && pageHeading && {pageHeading}),"),
 ("    const key = JSON.stringify([direction, local, source, glossary, prose]);",'''    // Headings are optional context for long, local article paragraphs only.
    // A heading may already be translated. Never send its generated text.
    const heading = !priority && direction === 'en-zh' && owner?.matches('main p,article p') &&
      !settings.glossary.length && !glossary.length && source.length >= 60 && !source.includes('<i') &&
      !owner.closest('aside,nav,footer,figure,blockquote,[aria-live],[contenteditable],[role="feed"],[role="log"],[class*="chat" i],[class*="comment" i],[itemprop="comment"]')
        ? T.articleHeading(owner, page.blocks) : '';
    const key = JSON.stringify([direction, local, source, glossary, prose, heading]);'''),
 (" ? run : undefined);"," ? run : undefined, location.href === page.route && run === page.run ? heading : '');")])
change('extension/reader/text-tools.js',[
 ('  function readerParts(source',r'''  // Do not cross a section boundary, read document.title, or use field values.
  function articleHeading(owner, blocks) {
    let node = owner.previousElementSibling;
    for (let i = 0; node && i < 32; i++, node = node.previousElementSibling) {
      if (node.matches('p')) continue;
      if (!node.matches('h1,h2,h3') || node.closest('[hidden],[inert],[aria-hidden="true"],[contenteditable],.notranslate,[translate="no"]') ||
          node.querySelector('input,textarea,script,style,[contenteditable],a,button,[hidden],[aria-hidden="true"]') ||
          !node.checkVisibility?.({opacityProperty: true, visibilityProperty: true})) return '';
      const text = (blocks.get(node)?.source || elementText(node)).trim();
      return /^[A-Za-z][a-zA-Z0-9 ',:!?().&–—-]{4,79}$/u.test(text) && /[a-z]/u.test(text) ? text : '';
    }
    return '';
  }

  function readerParts(source'''),
 ('splitLongText, readerParts,','splitLongText, articleHeading, readerParts,')])
change('extension/reader-background.mjs',[
 ('      const progress = Number.isSafeInteger(message.previewId)',r'''      const heading = run && direction === 'en-zh' && !glossary.length && typeof message.pageHeading === 'string' &&
        /^[A-Za-z][a-zA-Z0-9 ',:!?().&–—-]{4,79}$/u.test(message.pageHeading) ? message.pageHeading : undefined;
      const progress = Number.isSafeInteger(message.previewId)'''),
 ('[progress[0], run] : progress','[progress[0], run, ...(heading ? [heading] : [])] : progress')])
change('extension/background.js',[
 ('onPreview,pageRun){','onPreview,pageRun,pageHeading){'),
 ('terms,liveCaption,pageRun]);','terms,liveCaption,pageRun,pageHeading]);'),
 ('...(pageRun&&{pageRun}),','...(pageRun&&{pageRun}),...(pageRun&&pageHeading&&!terms.length&&!interactive&&!liveCaption&&{pageHeading}),'),
 ('delete fields.pageRun;', 'delete fields.pageRun; delete fields.pageHeading;'),
 ('priority,onPreview,pageRun);','priority,onPreview,pageRun,pageHeading);'),
 ('onPreview,reading=false){','onPreview,reading=false,pageHeading){'),
 ('onPreview,reading));','onPreview,reading,pageHeading));'),
 ('onPreview,reading){','onPreview,reading,pageHeading){'),
 ('return textMemo.run((typeof reading','return textMemo.run((pageHeading ? JSON.stringify(pageHeading) : "")+(typeof reading'),
 ('typeof reading==="string"?reading:undefined);','typeof reading==="string"?reading:undefined,pageHeading);'),
 ('onPreview,pageRun)=>permitted','onPreview,pageRun,pageHeading)=>permitted'),
 ('onPreview,pageRun||true));','onPreview,pageRun||true,pageHeading));')])
base='desktop-app/src/'
change(base+'main/extension-companion.ts',[
 ('let m: { pageRun?: string;', 'let m: { pageHeading?: string; pageRun?: string;'),
 ("        if (webGroup) key = webGroup + ':' + key",r"""        const pageHeading = webGroup && from === 'en' && typeof m.pageHeading === 'string' &&
          /^[A-Za-z][a-zA-Z0-9 ',:!?().&–—-]{4,79}$/u.test(m.pageHeading) ? m.pageHeading : undefined
        if (webGroup) key = JSON.stringify([webGroup, pageHeading, key])"""),
 ('...(webGroup && { webGroup }),','...(webGroup && { webGroup, pageHeading }),')])
change(base+'engines/types.ts',[('  webGroup?: string','  webGroup?: string\n  pageHeading?: string')])
change(base+'engines/translator/LlamaWorkerTranslator.ts',[
 ('serialContext, context?.webGroup])','serialContext, context?.webGroup, context?.pageHeading])'),
 ('{ webGroup: context.webGroup }','{ webGroup: context.webGroup, pageHeading: context.pageHeading }')])
change(base+'main/slm-worker.ts',[
 ("| { type: 'translate'; id: string; text:", "| { type: 'translate'; id: string; pageHeading?: string; text:"),
 ('{ history: msg.context?.previousSegments }','{ history: msg.context?.previousSegments, pageHeading: msg.pageHeading }')])
change(base+'main/plamo-3-prompt.ts',[
 ("options: { history?: readonly Plamo3HistorySegment[] }", "options: { history?: readonly Plamo3HistorySegment[]; pageHeading?: string }"),
 ("  // Model card order:",r"""  // This reference belongs to this input only and must be tokenized literally.
  if (sourceLanguage === 'en' && targetLanguage === 'zh-hant' && !terms.size && !history.length &&
      options.pageHeading && /^[A-Za-z][a-zA-Z0-9 ',:!?().&–—-]{4,79}$/u.test(options.pageHeading)) {
    parts.push(tokens(`${tag}context${msg}`), options.pageHeading)
  }
  // Model card order:""")])
