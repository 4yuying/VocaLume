"""Independent context experiment. Only write in the new APFS clone."""
import os
from pathlib import Path
W=Path(os.environ['W']);D=Path(os.environ['D'])
assert W==Path('/Volumes/VLWeb471')
q=W/'study-context';b=W/'quality-dev'
def change(file,ops):
 p=q/file
 assert p.resolve()==p
 s=(b/file).read_text()
 for old,new in ops:
  assert s.count(old)==1,(file,old)
  s=s.replace(old,new)
 p.write_text(s)
a='extension/reader/text-tools.js'
s=(b/a).read_text()
change(a,[(s[s.index('  // Do not cross a section boundary'):s.index('  function readerParts(')],(D/'bench/context2/reader.inc').read_text()+'\n'),
 ('splitLongText, articleHeading, readerParts','splitLongText, previousExcerpt, articleHeading, readerParts')])
change('extension/reader/content.js',[
 ("    if (saved.languageSettings)", "    if ('speechMode' in saved) settings.desktop = saved.speechMode === 'desktop';\n    if (saved.languageSettings)"),
 ("""    // Headings are optional context for long, local article paragraphs only.
    // A heading may already be translated. Never send its generated text.
    const heading = !priority && direction === 'en-zh' && owner?.matches('main p,article p') &&
      !settings.glossary.length && !glossary.length && source.length >= 60 && !source.includes('<i') &&""",
 """    // The context is keyed locally and separately from the text to translate.
    const heading = settings.desktop && extensionOn && !priority && (direction === 'en-zh' || direction === 'ja-zh') && owner?.matches('main > article > p') &&
      !settings.glossary.length && !glossary.length && !prose && source.length >= (direction === 'ja-zh' ? 24 : 60) &&
      source.length <= (direction === 'ja-zh' ? 230 : 420) && !source.includes('<i') &&"""),
 ("T.articleHeading(owner, page.blocks)", "T.articleHeading(owner, page.blocks, direction)"),
 ('        return request(part, direction, priority, local, glossary, preview',"""        // Check the same snapshot again after queueing (including visibility and navigation).
        const excerpt = page.lead && page.run === run && location.href === page.route && page.blocks.size >= 8 &&
          heading && settings.desktop && !settings.glossary.length && parts.length === 1 &&
          T.articleHeading(owner, page.blocks, direction) === heading ? heading : '';
        return request(part, direction, priority, local, glossary, preview"""),
 ("page.blocks.size >= 8 && part.length >= 60 &&","page.blocks.size >= 8 && (part.length >= 60 || (excerpt && direction === 'ja-zh' && part.length >= 24)) &&"),
 ("? run : undefined, location.href === page.route && run === page.run ? heading : '');","? run : undefined, excerpt);")])
old="""      const heading = run && direction === 'en-zh' && !glossary.length && typeof message.pageHeading === 'string' &&
        /^[A-Za-z][a-zA-Z0-9 ',:!?().&–—-]{4,79}$/u.test(message.pageHeading) ? message.pageHeading : undefined;"""
validator=r"""  if (typeof value !== 'string') return false
  if (from === 'ja') return value.length >= 6 && value.length <= 56 &&
    /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(value) &&
    /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}々ー、。！？・ ]+[。！？]$/u.test(value)
  return from === 'en' && /^[A-Z][a-zA-Z ',!?().&’–—-]{5,110}[.!?]$/u.test(value)"""
change('extension/reader-background.mjs',[(old,"""      const heading = run && (direction === 'en-zh' || direction === 'ja-zh') && !glossary.length &&
        validExcerpt(message.pageHeading, direction.slice(0, 2)) ? message.pageHeading : undefined;"""),
 ('export function installReaderTools(', 'function validExcerpt(value, from) {\n'+validator+'\n}\n\nexport function installReaderTools(')])
change('extension/tests/page-group.test.mjs',[("pageHeading:'Field notes'","pageHeading:'Field notes.'"),("['Field notes',undefined","['Field notes.',undefined")])
main='desktop-app/src/main/'
(q/main/'page-excerpt.ts').write_text('export function validExcerpt(value: unknown, from: string): value is string {\n'+validator+'\n}\n')
change(main+'extension-companion.ts',[
 ('import { prepareTextModel }', "import { validExcerpt } from './page-excerpt'\nimport { prepareTextModel }"),
 ("        const webGroup = pageHelper", """        const excerpt = typeof m.pageHeading === 'string' && typeof from === 'string' &&
          !requestTerms.length && !youtubeTerms.length &&
          !store.get('glossaryTerms')?.length && !store.get('orgGlossaryTerms')?.length &&
          validExcerpt(m.pageHeading, from) ? m.pageHeading : undefined
        const webGroup = pageHelper"""),
 ('m.text.length >= 60 && m.text.length <= 420 ? JSON.stringify([m.pageRun', "m.text.length >= (excerpt && from === 'ja' ? 24 : 60) && m.text.length <= 420 ? JSON.stringify([m.pageRun"),
 ("""        const pageHeading = webGroup && from === 'en' && typeof m.pageHeading === 'string' &&
          /^[A-Za-z][a-zA-Z0-9 ',:!?().&–—-]{4,79}$/u.test(m.pageHeading) ? m.pageHeading : undefined""","        const pageHeading = webGroup ? excerpt : undefined")])
change(main+'plamo-3-prompt.ts',[
 ('import { gameCaptionTerms }', "import { validExcerpt } from './page-excerpt'\nimport { gameCaptionTerms }"),
 ("""  if (sourceLanguage === 'en' && targetLanguage === 'zh-hant' && !terms.size && !history.length &&
      options.pageHeading && /^[A-Za-z][a-zA-Z0-9 ',:!?().&–—-]{4,79}$/u.test(options.pageHeading)) {""",
 """  if (targetLanguage === 'zh-hant' && !terms.size && !history.length &&
      validExcerpt(options.pageHeading, sourceLanguage)) {""")])
p=q/main/'page-heading.test.ts'
p.write_text((b/main/'page-heading.test.ts').read_text().replace('Field notes','Field notes.').replace('non-English','wrong language')+"""
it('allows literal matching Japanese and rejects clipped or mixed references', () => {
  const text = '作業がようやく終わりました。'
  const build = (pageHeading?: string) => buildPlamo3Parts(text, 'ja', 'zh', [], {pageHeading})
  const prior = '新しい道具が届きました。'
  expect(build(prior).slice(1, 3)).toEqual([{special:'<|plamo:tag|>context<|plamo:msg|>'}, prior])
  for (const bad of [prior.slice(0,-1), '名前@example.org', 'あ'.repeat(57)+'。', 'A short sentence.']) expect(build(bad)).toEqual(build())
  expect(make(prior)).toEqual(make())
})
""")
change(main+'slm-worker.ts',[("log.info('Model phase page-batch', engine.steps, engine.paired)", """log.info('Model phase page-batch', engine.steps, engine.paired, 'reference', msg.from, !!msg.pageHeading && parts[2] === msg.pageHeading)""")])
