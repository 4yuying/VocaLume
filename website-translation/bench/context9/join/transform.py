"""Newline-joined short paragraphs, after planport(body=True).
mode 'B': faithful Sakutto grouping. No reference text, no built-in reading
terms, no wording pass, 4 visible / 8 other lines per request.
mode 'C': VocaLume hybrid. English groups carry the already approved previous
sentence. Japanese groups carry none. All existing term and wording rules stay.
"""
from pathlib import Path
H=Path(__file__).resolve().parent
TEXT='extension/reader/text-tools.js';CONTENT='extension/reader/content.js'
CLIENT='extension/reader-background.mjs';BACK='extension/background.js'
APP='desktop-app/src/main/extension-companion.ts'
TAIWAN='extension/taiwan-chinese.mjs';TYPES='extension/taiwan-chinese.d.mts'
WORKER='desktop-app/src/main/slm-worker.ts';PROMPT='desktop-app/src/main/page-prompt.ts'
def part(n):return (H/(n+'.inc')).read_text()
def once(s,a,b):
 if s.count(a)!=1:raise ValueError((s.count(a),a[:90]))
 return s.replace(a,b)
def cut(s,start,end,new):
 if s.count(start)!=1:raise ValueError((s.count(start),start))
 i=s.index(start);j=s.index(end,i)
 return s[:i]+new+s[j:]
def apply(files,mode):
 assert mode in 'BC'
 t=files[TEXT];c=files[CONTENT]
 a=t.index('  // The line identifier counts toward the token budget.')
 b=t.index('  // Navigation/list labels must be plain visible text.',a)
 t=t[:a]+part('lines')+'\n'+t[b:]
 a=t.index('  function safeShortBody(');b=t.index('\n  }\n',a)+5
 t=t[:a]+part('body')+t[b:]
 files[TEXT]=t
 c=once(c,"        text.length > (direction === 'ja-zh' ? 44 : 144) || /[\\r\\n<>]/u.test(text)) return;",
  "        text.length > (direction === 'ja-zh' ? 230 : 420) || /[\\r\\n<>]/u.test(text)) return;")
 c=once(c,"  function lineRequest(owner, text, direction, generation, run) {","  function lineRequest(owner, text, direction, generation, run, heading) {")
 c=once(c,"    return {text, direction, generation, run, id:","    return {text, direction, generation, run, heading, id:")
 width="(first.initial ? 4 : 8)"if mode=='B'else'width'
 c=once(c,"      if (jobs.length >= 8 || !job.pack","      if (jobs.length >= "+width+" || !job.pack")
 c=once(c,"          job.owner.parentElement !== first.owner.parentElement || job.initial !== first.initial) break;",
  "          job.owner.parentElement !== first.owner.parentElement) break;")
 c=once(c,"    const plan = T.lineBatch(jobs.map(job => job.pack.text), first.pack.direction);","    const plan = T.lineBatch(jobs.map(job => job.pack.text), "+width+");")
 c=once(c,"T.safeShortBody(job.owner, p.text, page.blocks, p.run, p.direction)","T.safeShortBody(job.owner, p.text)")
 c=once(c,"    return {jobs, text: plan.text};","""    // Reference text was approved when this paragraph was queued. Read it
    // again now, exactly as for a single paragraph.
    const {heading, direction, run} = first.pack;
    const reference = direction === 'en-zh' && heading &&
      T.articleHeading(first.owner, page.blocks, direction, run) === heading ? heading : '';
    return {jobs, text: plan.text, reference};""")
 c=once(c,"    const {jobs, text} = batch;","    const {jobs, text, reference} = batch;")
 c=once(c,"{type: 'reader-local-lines', pageRun: run, text, direction}","{type: 'reader-local-lines', pageRun: run, text, direction, ...(reference && {pageHeading: reference})}")
 c=once(c,"    const pack = owner && !priority && !local && !heading && !prose","    const pack = owner && !priority && !local && !prose")
 c=once(c,"lineRequest(owner, source, direction, generation, run) : undefined","lineRequest(owner, source, direction, generation, run, heading) : undefined")
 # Upstream groups from the second paragraph on, once the first has STARTED.
 # The reader used to wait until the first was finished, so paragraph two was
 # always sent alone and every later group was shifted by one.
 c=once(c,"    if (!first.pack || !page.lead || jumped","    if (!first.pack || !(page.lead || paragraphStarted(first.owner)) || jumped")
 c=once(c,"  function takeLines(first) {","""  function paragraphStarted(owner) {
    return followsParagraph(owner) && ['busy', 'done'].includes(page.blocks.get(owner.previousElementSibling)?.state);
  }
  function takeLines(first) {""")
 # Neighbours of one observer callback queue within the same turn. Yield once
 # so they are all there. The first paragraph itself never waits.
 c=once(c,"  const schedule = (run, priority = false,","  let gathering = false;\n  const schedule = (run, priority = false,")
 c=once(c,"    (priority ? urgent : queue).push(job);\n    pump();","""    (priority ? urgent : queue).push(job);
    if (pack && !priority && !page.lead && followsParagraph(owner)) {
      if (gathering) return;
      gathering = true;
      setTimeout(() => { gathering = false; pump(); }, 0);
      return;
    }
    pump();""")
 if mode=='C':
  # Four decoder lanes run side by side. Spread the waiting paragraphs over all
  # of them. Large groups only pay off when more text is waiting than lanes.
  # Navigation labels are a few characters each and keep groups of 8.
  c=once(c,"    const jobs = [first];\n    for (const job of queue) {","""    const waiting = 1 + queue.filter(job => job.pack).length;
    const width = first.owner.matches('p') ? Math.max(2, Math.min(4, Math.ceil(waiting / 4))) : 8;
    const jobs = [first];
    for (const job of queue) {""")
  # A contents link and its heading share one translation. If the heading is
  # below the screen, the visible link used to wait for the heading's turn.
  c=once(c,"wide = false, pack) => new Promise(","wide = false, pack, key) => new Promise(")
  c=once(c,"    const job = {run, resolve, reject, owner, wide, pack, cost:","    const job = {run, resolve, reject, owner, wide, pack, key, cost:")
  c=once(c,"!settings.glossary.length, parts.length === 1 ? pack : undefined)))","!settings.glossary.length, parts.length === 1 ? pack : undefined, key)))")
  c=once(c,"      if (memo.size > 3000) memo.delete(memo.keys().next().value);\n    }\n","""      if (memo.size > 3000) memo.delete(memo.keys().next().value);
    } else if (owner && !priority) {
      const waiting = queue.filter(job => job.key === key && job.owner !== owner);
      for (const job of waiting) {
        (job.shared ||= []).push(owner);
        job.initial ||= page.blocks.get(owner)?.initial;
      }
      if (waiting.length) reorderPending();
    }
""")
  c=once(c,"      const rank = ranks.get(owner);\n","      const rank = Math.min(ranks.get(owner), ...(job.shared || []).map(readingRank));\n")
 if mode=='B':
  c=once(c,'const heading = settings.desktop && extensionOn','const heading = false && settings.desktop && extensionOn')
  c=once(c,"    let glossary = T.readingTerms(source, direction, context, user, figure);","    let glossary = settings.desktop && page.mode === 'bilingual' && owner && !priority ? user : T.readingTerms(source, direction, context, user, figure);")
  c=once(c,"      glossary = T.articleSense(source, direction);","      glossary = [];")
  c=once(c,"      return T.fluentProse(value, source, direction, report);","      return value;")
 files[CONTENT]=c
# Web pages only: captions, chat and drafts keep normalizeTaiwanChinese as is.
 w=files[TAIWAN]
 w=once(w,"const broadcastEvidence = ",part('taiwan')+"""let pageSimplified;
let pageToTaiwan;
/** For web page text. Traditional output keeps its everyday wording. */
export function normalizePageChinese(output) {
  if (typeof output !== 'string' || !/\\p{Script=Han}/u.test(output)) return output;
  pageSimplified ??= new Set(simplifiedDictionaries.at(-1).split('|').flatMap(entry => {
    const [source, ...targets] = entry.split(' ');
    return source && !targets.includes(source) && !sharedCharacters.has(source) ? [source] : [];
  }));
  for (const character of output) if (pageSimplified.has(character)) return normalizeTaiwanChinese(output);
"""+("""  return output; // Upstream shows the model's Traditional text as it is.
}

"""if mode=='B'else"""  // The Simplified-to-Traditional stage is skipped. It guesses between
  // characters that are already right here (闡明了 to 闡明瞭, 對面店 to 對麵店).
  pageToTaiwan ??= ConverterFactory(...normalizationChain,
    [taiwanWording(taiwanDictionaries[0])], [taiwanVariants(taiwanDictionaries.at(-1))]);
  return pageToTaiwan(output);
}

""")+"const broadcastEvidence = ")
 files[TAIWAN]=w
 files[TYPES]=once(files[TYPES],"export function normalizeTaiwanChinese(output: string): string\n","export function normalizeTaiwanChinese(output: string): string\nexport function normalizePageChinese(output: string): string\n")
 b=files[BACK]
 b=once(b,"import {applyTaiwanLivestreamTerminology,normalizeTaiwanChinese} from","import {applyTaiwanLivestreamTerminology,normalizePageChinese,normalizeTaiwanChinese} from")
 b=once(b,"function taiwanProviderOutput(text,direction,output,reference){","function taiwanProviderOutput(text,direction,output,reference,page=false){")
 b=once(b," const normalized=normalizeTaiwanChinese(output);"," const normalized=page?normalizePageChinese(output):normalizeTaiwanChinese(output);")
 b=once(b,"protectedText.restore(taiwanProviderOutput(text,direction,result?.text))","protectedText.restore(taiwanProviderOutput(text,direction,result?.text,undefined,pagePrompt&&!liveCaption&&!interactive))")
 files[BACK]=b
 k=files[WORKER]
 k=once(k,"normalizeHongKongChinese, normalizeTaiwanChinese } from","normalizeHongKongChinese, normalizePageChinese, normalizeTaiwanChinese } from")
 k=once(k,"function finishTranslationResult(source: string, from: string, to: string, response: string): string {","function finishTranslationResult(source: string, from: string, to: string, response: string, page = false): string {")
 k=once(k,"    const output = taiwanCaption(response)","    const output = page ? normalizePageChinese(response) : taiwanCaption(response)")
 k=once(k,"sourceSize = 0, request = activeRequest): (","sourceSize = 0, request = activeRequest, page = false): (")
 k=once(k,"      const text = target === 'zh' ? taiwanCaption(value) : value","      const text = target === 'zh' ? page ? normalizePageChinese(value) : taiwanCaption(value) : value")
 a="pagePrompt ? pageOutput(text, response) : response)"
 assert k.count(a)==2;k=k.replace(a,a[:-1]+", pagePrompt)")
 k=once(k,"pagePrompt ? pageOutput(msg.text, result) : result)","pagePrompt ? pageOutput(msg.text, result) : result, pagePrompt)")
 a="createPartialEmitter(to, text.length)";n=k.index('async function runPlamo3Inference(');e=k.index('\n}\n',n)
 assert k[n:e].count(a)==2;k=k[:n]+k[n:e].replace(a,"createPartialEmitter(to, text.length, activeRequest, pagePrompt)")+k[e:]
 a="""    const emit = createPartialEmitter(msg.to, msg.text.length, { id: msg.id, controller, streamOutput: 'streamOutput' in msg && Boolean(msg.streamOutput) })\n"""
 k=once(k,a,'')
 q="    const pagePrompt = !msg.context?.previousSegments?.length && msg.to === 'zh' && (msg.from === 'en' || msg.from === 'ja')\n"
 k=once(k,q,q+a.replace("Boolean(msg.streamOutput) })","Boolean(msg.streamOutput) }, pagePrompt)"))
 files[WORKER]=k
 # Sakutto's output guard. A rejected page result goes to VocaLume's existing
 # single-request retry, the counterpart of Sakutto's retry on its CPU runtime.
 for n in ('page-degenerate.ts','page-degenerate.test.ts'):files['desktop-app/src/main/'+n]=(H/n).read_text()
 g=files[PROMPT]
 g=once(g,"import { isInvisibleRunawayOutput, sanitizeTranslationInput } from './page-sanitize'","import { hasTranslatableText, isInvisibleRunawayOutput, sanitizeTranslationInput } from './page-sanitize'\nimport { isBrokenTranslation } from './page-degenerate'")
 g=once(g,"  if (!cleaned || isInvisibleRunawayOutput(source, raw)) {","""  // Sakutto engine.ts isBroken and salvageInvisible.
  if (!cleaned || isBrokenTranslation(source, raw) || isBrokenTranslation(source, cleaned) ||
      (isInvisibleRunawayOutput(source, raw) &&
        (!hasTranslatableText(cleaned) || isInvisibleRunawayOutput(source, cleaned)))) {""")
 files[PROMPT]=g
 files[CLIENT]=cut(files[CLIENT],"    if (message?.type === 'reader-local-lines') {","    if (message?.type === 'reader-local-recovery') {",part('dispatch'))
 files[BACK]=cut(files[BACK]," if(local==='local-lines'){"," if(local==='recover-lead'){",part('local'))
 # A joined request is longer than one paragraph. It must still use an
 # independent page sequence, never the serial interactive decoder.
 files[APP]=once(files[APP],"m.text.length >= 10 && m.text.length <= 420 ?","m.text.length >= 10 && m.text.length <= (m.text.includes('\\n') ? 1000 : 420) ?")
 return files
