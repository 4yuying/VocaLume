import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {PageMemory} from '../page-memory.mjs'
import {TranslationMemo} from '../translation-policy.mjs'
import {installReaderTools} from '../reader-background.mjs'
import "../reader/text-tools.js"

const source = readFileSync(new URL('../background.js', import.meta.url), 'utf8')
function section(start, stop) {
  const i = source.indexOf(start), j = source.indexOf(stop, i)
  assert.ok(i >= 0 && j > i, start)
  return source.slice(i, j)
}
const code = [
  section('let textMemo=', 'async function localFirst('),
  section('async function makeDraft(', 'async function styledTranslation('),
  section('async function translateSingle(', '// A browser caption can spend'),
  section('const readerTranslation=', 'const regionReady='),
  section("chrome.runtime.onMessage.addListener(function receiveMessage", "const updateApp="),
  '({translate:readerTranslation,review:readerReview,privateReader,pageMemory})'
].join('\n')

function fixture() {
  let receive, legacy
  const noop = {addListener() {}}
  const chrome = {
    contextMenus: {onClicked: noop}, storage: {onChanged: noop, local: {get: async () => ({})}},
    runtime: {id:'unit', getURL: path => path, onMessage:{addListener(fn) { receive = fn }}}
  }
  const calls = [], reviews = []
  const desktop = {
    texts:'unit-owner', lanes:4,
    async request(op, fields) {
      assert.equal(op, 'translate')
      calls.push({...fields})
      return {text:fields.text.split('\n').map(() => '譯文' + calls.length).join('\n')}
    },
    async review(fields) { reviews.push(fields.pageRun); return '修訂' + reviews.length }
  }
  const tools = runInNewContext(code, {
    chrome, desktop, TranslationMemo, PageMemory, youtubeGlossaryFromSender:async () => [], translationEpoch:0, desktopPaused:false,
    settings:async () => ({speechMode:'desktop'}), selectedApi:() => 'auto', apiCacheScope:() => 'auto',
    permitted:fn => fn(() => {}), regionReady:async () => true, running:false, drainingSession:null,
    canTranslate:() => true, checkTranslation() {}, parseDirection:() => ({to:'zh'}),
    translateFormatted:(text, to, fn) => fn(text), matchingYoutubeGlossary:() => [],
    phraseTranslation:() => '', fixedGlossaryTranslation:() => null, greetingTerm:() => false,
    glossaryNames:() => [], protectNames:text => ({text, restore:x => x}),
    languageDefaults:{typeSource:'zh',typeTarget:'ja'}, pair:(from,to) => from + '-' + to,
    protectDraftText:text => ({text, restore:x => x}),
    taiwanProviderOutput:(_, __, x) => x, validateTranslation:x => x, checkedTranslation:x => x
  })
  tools.pageMemory.later = fn => fn()
  legacy = receive
  const scopes = []
  installReaderTools({...tools, chrome, regionReady:async () => true, privateReader(...args) {
    scopes.push(args)
    return tools.privateReader(...args)
  }})
  const send = (incognito, extra = {}, id = 1, documentId = "doc" + id, frameId = 0) => new Promise((resolve, reject) => {
    const sender = {id:'unit', tab:{incognito, active:true, id}, documentId, frameId, url:'reader/ocr.html'}
    const message = {type:'reader-translate', pageRun:1, direction:'en-zh', text:'A line of synthetic text.',
      incognito:!incognito, ...extra}
    assert.equal(receive(message, sender, r => r.ok ? resolve(r.text) : reject(Error(r.error))), true)
  })
  return {send, calls, reviews, desktop, tools, legacy, receive, scopes}
}

test('concurrent and cached page reads and review closures stay separate', async () => {
  const {send, calls, reviews, tools} = fixture()
  const [normal, secret] = await Promise.all([send(false), send(true, {}, 2)])
  assert.notEqual(normal, secret)
  assert.equal(await send(false, {}, 3), normal)
  assert.equal(await send(true, {}, 2), secret)
  assert.equal(calls.length, 2)
  assert.equal(await send(true, {type:'reader-review'}, 2), '修訂1')
  assert.deepEqual(reviews, ['doc2:1'])
  assert.deepEqual([...tools.pageMemory.texts.values()], [normal])
  assert.equal(await send(false, {type:'reader-review'}), '修訂2')
  assert.deepEqual(reviews, ['doc2:1','doc1:1'])
  assert.ok(calls.every(c => !('scope' in c || 'incognito' in c || 'url' in c)))
})

for (const extra of [
  {priority:true}, {type:'reader-local-recovery'}, {type:'reader-local-fill'},
  {type:'reader-local-lines', text:'First line.\nSecond line.'}, {type:'reader-region-translate'}
]) test('private first stays private for ' + (extra.type || 'selection'), async () => {
  const {send, tools} = fixture()
  const secret = await send(true, extra)
  assert.equal(tools.pageMemory.texts.size, 0)
  assert.notEqual(await send(false, extra, 2), secret)
})

test('missing document ID never aliases a normal or previous private request', async () => {
  const {send} = fixture()
  const initial = await send(false, {}, 1, null)
  const value = await send(true, {}, 2, null)
  assert.notEqual(value, initial)
  assert.notEqual(await send(true, {}, 2, null), value)
})

test('eviction before settings resolve cannot expose a private retry to session memory', async () => {
  const {send, calls, tools, desktop} = fixture()
  const request = desktop.request
  let first = true
  desktop.request = async (...args) => {
    if (first) { first = false; throw Error('PAGE_RETRY_SINGLE') }
    return request(...args)
  }
  const pending = send(true)
  for (let n = 2; n <= 205; n++) tools.privateReader(n, 'doc' + n)
  const value = await pending
  assert.equal(calls[0].pageRun, undefined)
  assert.equal(tools.pageMemory.texts.size, 0)
  assert.notEqual(await send(false, {}, 206), value)
})

test('a private review with no private draft must not call a normal review', async () => {
  const {send, reviews} = fixture()
  await send(false)
  assert.equal(await send(true, {type:'reader-review'}, 2), '')
  assert.deepEqual(reviews, [])
})

test('a held normal selection cannot supply the private pending result', async () => {
  const {send, desktop} = fixture()
  let start, release
  const started = new Promise(resolve => { start = resolve })
  const gate = new Promise(resolve => { release = resolve })
  let count = 0
  desktop.request = async () => {
    if (++count === 1) { start(); await gate; return {text:'一般'} }
    return {text:'私密'}
  }
  const normal = send(false, {priority:true})
  await started
  const secret = send(true, {priority:true}, 2)
  // Drain the promise chain before releasing the first request.
  await new Promise(resolve => setImmediate(resolve))
  release()
  assert.deepEqual(await Promise.all([normal, secret]), ['一般','私密'])
  assert.equal(count, 2)
})

test('priority remains interactive without a run and cannot follow a reused private tab ID', async () => {
  const {send,calls} = fixture()
  const opts = {priority:true,local:true,opening:true,pageHeading:'This context must not be used.'}
  const first = await send(true,opts,7,'first')
  assert.equal(await send(true,opts,7,'first'),first)
  const next = await send(true,opts,7,'next')
  assert.notEqual(first,next)
  const normal = await send(false,opts,8,'normal')
  assert.notEqual(normal,first)
  assert.notEqual(normal,next)
  assert.equal(await send(false,opts,9,'another'),normal)
  assert.equal(calls.length,3)
  for (const fields of calls) {
    assert.equal(fields.interactive,true)
    for (const key of ['pageRun','pageHeading','pagePrompt','opening']) assert.equal(fields[key],undefined)
  }
})

test('only validated work allocates a private scope, and a child cannot displace the parent', async () => {
  const {send, receive, scopes, reviews} = fixture()
  const parent = await send(true, {}, 4, 'top')
  const child = {id:'unit', tab:{id:4, active:true, incognito:true}, documentId:'child', frameId:8}
  for (const type of ['reader-lanes','reader-recovery-active','reader-local-lines','reader-local-fill',
    'reader-local-recovery','reader-review','reader-region-translate','reader-translate']) {
    await new Promise(resolve => receive({type}, child, resolve))
  }
  assert.equal(scopes.length, 1)
  assert.notEqual(await send(true, {}, 4, 'child', 8), parent)
  await send(true, {type:'reader-review'}, 4, 'top')
  await send(true, {type:'reader-review'}, 4, 'child', 8)
  assert.deepEqual(reviews, ['top:1','child:1'])
})

async function retry(legacy, incognito, priority, documentId = 'old') {
  const sender = {id:'unit', tab:{id:4, incognito, active:true}, frameId:0, documentId}
  const runtime = {async sendMessage(message) {
    if (message.type === 'reader-translate') throw Error('The message port closed before a response was received.')
    assert.equal(message.type, 'translate')
    assert.equal(message.priority, priority)
    return new Promise(resolve => {
      assert.equal(legacy({...message, incognito:!incognito}, sender, resolve), true)
    })
  }}
  const reply = await globalThis.VocaLumeReaderText.requestTranslation(runtime, {
    text:'Legacy fallback sentence.', direction:'en-zh', priority, pageRun:3
  })
  assert.equal(reply.ok, true, reply.error)
  return reply.text
}

for (const first of [true,false]) test('legacy retry isolates both caches, private first = '+first, async () => {
  const {legacy, calls, tools} = fixture()
  const a = await retry(legacy, first, true)
  const b = await retry(legacy, !first, true)
  assert.notEqual(a,b)
  assert.equal(await retry(legacy, first, true),a)
  assert.equal(await retry(legacy, !first, true),b)
  assert.equal(calls.length,2)
  assert.notEqual(await retry(legacy,true,true,null),await retry(legacy,true,true,null))
  for (const fields of calls) {
    assert.equal(fields.interactive,true)
    for (const k of ['pageRun','pageHeading','pagePrompt','opening','scope','incognito']) assert.equal(fields[k],undefined)
  }
  assert.equal(tools.pageMemory.texts.size,0)
})

test('legacy page retry cannot join a pending ordinary translation', async () => {
  const {legacy,desktop} = fixture()
  let start, release
  const started = new Promise(resolve => { start = resolve })
  const gate = new Promise(resolve => { release = resolve })
  let count = 0
  desktop.request = async (_, fields) => {
    assert.equal(fields.interactive,undefined)
    assert.equal(fields.pagePrompt,undefined)
    if (++count === 1) { start(); await gate; return {text:'普通'} }
    return {text:'私密'}
  }
  const ordinary = retry(legacy,false,false)
  await Promise.race([started,ordinary])
  const secret = retry(legacy,true,false)
  await new Promise(resolve => setImmediate(resolve))
  release()
  assert.deepEqual(await Promise.all([ordinary,secret]),['普通','私密'])
  assert.equal(count,2)
})

test('writing a draft isolates both draft and local caches, including the default direction', async () => {
  const {legacy, calls} = fixture()
  const ask = (incognito, documentId, direction) => new Promise((resolve, reject) => {
    const sender = {id:'unit', tab:{id:4,incognito}, frameId:0, documentId}
    assert.equal(legacy({type:'make-draft', text:'合成測試草稿', direction, incognito:!incognito},
      sender, reply => reply.ok ? resolve(reply.text.draft) : reject(Error(reply.error))), true)
  })
  const ordinary = await ask(false, 'a')
  const secret = await ask(true, 'b')
  assert.notEqual(secret, ordinary)
  assert.equal(await ask(true, 'b', 'zh-ja'), secret)
  assert.notEqual(await ask(true, 'c'), secret)
  assert.equal(await ask(false, 'd'), ordinary)
  assert.equal(calls.length, 3)
  assert.ok(calls.every(fields => fields.direction === 'zh-ja' && fields.interactive === true))
})
