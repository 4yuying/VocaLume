"""Port verified 1.15.2 PFML3 and sanitizer into the UI2 web path only.
All transformations return source text. This module never writes a checkout.
"""
from pathlib import Path
from hashlib import sha256

HERE = Path(__file__).resolve().parent
ROOT = 'desktop-app/src/'
MAIN = ROOT + 'main/'
SHA = {
    'LICENSE.txt': '6276c39f361a47978fa8e0ce4310d246b9d2b9273827730f4baebe657d9eaafb',
    'pfml3.ts': '90250756ad74dac6094411ec2dd3cf676ef8b9bc46c41d58aebdaaa7ec5e4a7c',
    'sanitize.ts': '5a8ca2730884815eb1b4cf81a35dd14e98cf19218c30181a6fe5d7afee509419',
}

def verified(name):
    data = (HERE / name).read_bytes()
    if sha256(data).hexdigest() != SHA[name]:
        raise ValueError('Unexpected Sakutto source: ' + name)
    return data.decode('utf8')

def ported():
    def license_banner(path):
        return ('/*! @license\n' + verified('LICENSE.txt').strip() + '\n'
                + 'Source: https://github.com/jammaru/sakutto/blob/v1.15.2/packages/core/src/engine/' + path + '\n*/\n')
    pfml = verified('pfml3.ts')
    prefix = """import { EngineError } from '../errors';
import { sanitizeModelOutput } from '../text/sanitize';
import type { Formality, GlossaryEntry } from '../types';"""
    if not pfml.startswith(prefix):
        raise ValueError('Unexpected import contract')
    # Keep the exported builder and guards unchanged. The local worker only
    # needs these two error codes, so avoid pulling in browser/server clients.
    imports = """import { sanitizeModelOutput } from './page-sanitize'
type Formality = 'polite' | 'plain'
interface GlossaryEntry { source: string; target: string }
class EngineError extends Error {
  constructor(readonly code: 'invalid-input' | 'unsupported-language', message: string) {
    super(message)
    this.name = 'EngineError'
  }
}"""
    return {
        MAIN + 'page-pfml3.ts': license_banner('prompt/pfml3.ts') + imports + pfml[len(prefix):],
        MAIN + 'page-sanitize.ts': license_banner('text/sanitize.ts') + verified('sanitize.ts'),
        MAIN + 'page-prompt.ts': (HERE / 'adapter.ts').read_text(),
        MAIN + 'page-prompt.test.ts': (HERE / 'test.ts').read_text(),
    }

def apply(files, context=True):
    if not isinstance(context, bool):
        raise TypeError('Context selection must be a boolean')
    def edit(path, old, new, expected=1):
        if path not in files:
            from uibridge import original
            files[path] = original(path)
        count = files[path].count(old)
        if count != expected:
            raise ValueError((path, old[:100], count, expected))
        files[path] = files[path].replace(old, new)
    def add_import(path, text):
        edit(path, files[path].splitlines()[0] + '\n', text + '\n' + files[path].splitlines()[0] + '\n')

    for path, source in ported().items():
        if path in files:
            raise ValueError('Duplicate prompt source: ' + path)
        files[path] = source
    # A lead paragraph has no group. Mark the reading path independently of
    # parallelism. No extra page, URL, names, history or text cross the bridge.
    bg = 'extension/background.js'
    edit(bg, 'interactive=false,onPreview,pageRun,pageHeading){',
             'interactive=false,onPreview,pageRun,pageHeading,pagePrompt=false){')
    edit(bg, 'text.trim(),terms,liveCaption,pageRun,pageHeading]);',
             'text.trim(),terms,liveCaption,pageRun,pageHeading,pagePrompt]);')
    edit(bg, 'writingStyle:style,quality,liveCaption,...(pageRun&&{pageRun})',
             'writingStyle:style,quality,liveCaption,...(pagePrompt&&!liveCaption&&!interactive&&{pagePrompt:true}),...(pageRun&&{pageRun})')
    edit(bg, 'priority=false,configured,glossary=[],onPreview,pageRun,pageHeading){',
             'priority=false,configured,glossary=[],onPreview,pageRun,pageHeading,pagePrompt=false){')
    edit(bg, "if(configured.speechMode==='desktop')return localTranslation(text,direction,LOCAL_LOAD_MS,terms,false,priority,onPreview,pageRun,pageHeading);",
             "if(configured.speechMode==='desktop')return localTranslation(text,direction,LOCAL_LOAD_MS,terms,false,priority,onPreview,pageRun,pageHeading,pagePrompt);")
    edit(bg, 'typeof reading==="string"?reading:undefined,pageHeading);',
             'typeof reading==="string"?reading:undefined,pageHeading,!!reading&&!priority);', 2)
    edit(bg, 'typeof reading==="string"?reading+":":""',
             'typeof reading==="string"?reading+":":reading?"article:":""')

    types = ROOT + 'engines/types.ts'
    edit(types, '  pageNames?: boolean', '  pageNames?: boolean\n  pagePrompt?: boolean')
    main = MAIN + 'extension-companion.ts'
    edit(main, 'let m: { pageHeading?: string;', 'let m: { pagePrompt?: boolean; pageHeading?: string;')
    edit(main, '        const pageNames = pageRead && from === \'ja\'', """        const pageNames = pageRead && from === 'ja'
        const pagePrompt = !!key && !writtenRequest && !interactive && !liveCaption &&
          (pageRead || m.pagePrompt === true) && store.get('translationEngine') === 'offline-plamo3' &&
          to === 'zh' && (from === 'en' || from === 'ja')
        if (pagePrompt) key = JSON.stringify(['page-prompt', key])""")
    edit(main, '...(pageNames && { pageNames }), ...(webGroup', '...(pageNames && { pageNames }), ...(pagePrompt && { pagePrompt }), ...(webGroup')
    translator = ROOT + 'engines/translator/LlamaWorkerTranslator.ts'
    edit(translator, 'pageNames: _pageNames, ...value', 'pageNames: _pageNames, pagePrompt: _pagePrompt, ...value')
    edit(translator, '    const pageHeading = webGroup ? context?.pageHeading : undefined',
         "    const pagePrompt = this.id === 'plamo-3' && context?.pagePrompt === true\n    const pageHeading = webGroup ? context?.pageHeading : undefined")
    edit(translator, 'serialContext, webGroup, pageHeading, japanesePage])',
         'serialContext, webGroup, pageHeading, japanesePage, pagePrompt])')
    edit(translator, 'context: requestContext, ...(webGroup', 'context: requestContext, ...(pagePrompt && { pagePrompt }), ...(webGroup')

    prompt = MAIN + 'plamo-3-prompt.ts'
    add_import(prompt, "import { pageParts } from './page-prompt'")
    edit(prompt, 'options: { history?: readonly Plamo3HistorySegment[]; pageHeading?: string }',
         'options: { history?: readonly Plamo3HistorySegment[]; pageHeading?: string; pagePrompt?: boolean }', 2)
    if not context:
        edit(prompt, '      validExcerpt(options.pageHeading, sourceLanguage))',
             '      !options.pagePrompt && validExcerpt(options.pageHeading, sourceLanguage))')
    edit(prompt, '  // Model card order: earlier input/output pairs, then the glossary right',
         """  if (options.pagePrompt && !history.length && targetLanguage === 'zh-hant' &&
      (sourceLanguage === 'en' || sourceLanguage === 'ja')) {
    // The old preconditions still control eligibility for reference text.
    const heading = typeof parts[2] === 'string' ? parts[2] : undefined
    return pageParts(text, sourceLanguage, terms, heading)
  }
  // Model card order: earlier input/output pairs, then the glossary right""")

    worker = MAIN + 'slm-worker.ts'
    add_import(worker, "import { pageOutput } from './page-prompt'")
    edit(worker, "  | { type: 'translate'; id: string; pageHeading?: string;",
         "  | { type: 'translate'; id: string; pagePrompt?: boolean; pageHeading?: string;")
    edit(worker, 'async function runPlamo3Inference(text: string, from: string, to: string, translateContext?: TranslateContextPayload): Promise<string> {',
         """async function runPlamo3Inference(text: string, from: string, to: string, translateContext?: TranslateContextPayload, pagePrompt = false): Promise<string> {
  pagePrompt = pagePrompt && !translateContext?.previousSegments?.length && to === 'zh' && (from === 'en' || from === 'ja')""")
    edit(worker, '{ history: translateContext?.previousSegments }', '{ history: translateContext?.previousSegments, pagePrompt }', 2)
    edit(worker, 'return runPlamo3Inference(text, from, to, translateContext)',
         'return runPlamo3Inference(text, from, to, translateContext, pagePrompt)')
    edit(worker, 'return finishTranslationResult(text, from, to, response)',
         'return finishTranslationResult(text, from, to, pagePrompt ? pageOutput(text, response) : response)', 2)
    edit(worker, '    const parts = buildPlamo3Parts(msg.text, msg.from, msg.to, msg.context?.glossary, { history: msg.context?.previousSegments, pageHeading: msg.pageHeading })',
         """    const pagePrompt = !msg.context?.previousSegments?.length && msg.to === 'zh' && (msg.from === 'en' || msg.from === 'ja')
    const parts = buildPlamo3Parts(msg.text, msg.from, msg.to, msg.context?.glossary, { history: msg.context?.previousSegments, pageHeading: msg.pageHeading, pagePrompt })""")
    edit(worker, '    const text = finishTranslationResult(msg.text, msg.from, msg.to, result)',
         '    const text = finishTranslationResult(msg.text, msg.from, msg.to, pagePrompt ? pageOutput(msg.text, result) : result)')
    edit(worker, 'await runPlamo3Inference(msg.text, msg.from, msg.to, msg.context)',
         "await runPlamo3Inference(msg.text, msg.from, msg.to, msg.context, msg.type === 'translate' && msg.pagePrompt === true)")
    return files
