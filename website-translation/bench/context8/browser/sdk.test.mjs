// Exact SDK with a deterministic stand-in for the token source.
// No model, network, home profile, browser, or filesystem writes.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import {connectReader} from './transport.mjs'

const workspace = '/Volumes/VLWeb471'
const {build} = createRequire(workspace+'/package.json')('esbuild')
const sdk = workspace+'/upstream/packages/core'
assert.equal(JSON.parse(readFileSync(sdk+'/package.json','utf8')).version,'1.15.1')
const compiled = await build({
  entryPoints:[sdk+'/src/index.ts'],write:false,bundle:true,platform:'browser',format:'esm',
  tsconfigRaw:{compilerOptions:{target:'ES2022'}},minifyWhitespace:true,
})
const {createTranslator} = await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].contents).toString('base64'))
const message = {op:'translate',id:9,direction:'ja-zh',pageRun:'abcd0000-5678-bbaa-1098-776611228899:3'}
function harness(response,context=false) {
  let send
  const report = {context,errors:[],cancelled:[],requests:[],batches:[]}
  const prompts=[],messages=[]
  const runtime = {
    backend:'webgpu',parallel:2,threads:1,async dispose(){},
    async complete({prompt,onToken,signal}) {
      signal.throwIfAborted()
      prompts.push(prompt)
      onToken(response(prompt,prompts.length))
      return {hitMaxTokens:false}
    }
  }
  const translator = createTranslator({runtime})
  connectReader({onDisconnect:{addListener(){}},onMessage:{addListener(f){send=f}},postMessage(m){messages.push(m)}},
    async () => translator,report)
  return {report,prompts,messages,send}
}
test('The real SDK formats source and target, honors context and strips the stop token', async()=>{
  const h = harness(()=> '  這棟建築明天開放。<|plamo:tag|>discard ',true)
  await h.send({...message,text:'この建物は明日開きます。',pageHeading:'町に新しい図書館ができた。'})
  assert.equal(h.prompts.length,1)
  assert.ok(h.prompts[0].includes('<|plamo:tag|>context<|plamo:msg|>町に新しい図書館ができた。'))
  assert.ok(h.prompts[0].includes('<|plamo:tag|>input<|plamo:key|>lang<|plamo:val|>ja<|plamo:msg|>この建物は明日開きます。'))
  assert.ok(h.prompts[0].endsWith('<|plamo:tag|>output<|plamo:key|>lang<|plamo:val|>zh-hant<|plamo:msg|>'))
  assert.equal(h.messages[0].result.text,'這棟建築明天開放。')
})
test('The real SDK filters the glossary and omits context for glossary work',async()=>{
  const h = harness(()=> '早上的火車去首都。',true)
  await h.send({...message,text:'The morning train goes to the capital.',direction:'en-zh',pageHeading:'A station opens.',
    youtubeGlossary:[{source:'train',target:'火車'},{source:'boat',target:'小船'}]})
  assert.equal(h.prompts.length,1)
  assert.ok(!h.prompts[0].includes('小船'))
  assert.ok(!h.prompts[0].includes('context'))
  assert.ok(h.prompts[0].includes('<|plamo:tag|>glossary<|plamo:index|>train<|plamo:item|>火車'))
  assert.ok(h.prompts[0].includes('<|plamo:val|>en<|plamo:msg|>'))
  assert.equal(h.messages[0].result.text,'早上的火車去首都。')
})
test('Short numbered labels are packed as one actual SDK call',async()=>{
  const h = harness(()=> '[01] 開館時間\n[02] 週末票價')
  const text='[01] 開館時刻\n[02] 週末料金'
  await h.send({...message,text})
  assert.equal(h.prompts.length,1)
  assert.ok(h.prompts[0].includes(text))
  assert.equal(h.messages[0].result.text,'[01] 開館時間\n[02] 週末票價')
})
test('Wrong line count causes separate SDK work, and no partial reply',async()=>{
  const h = harness((prompt,i)=>i===1?'合併錯誤':prompt.includes('[02]')?'[02] 閉館時間':'[01] 開館時間')
  await h.send({...message,text:'[01] 開館時刻\n[02] 閉館時刻'})
  assert.equal(h.prompts.length,3)
  assert.deepEqual(h.messages,[{id:9,ok:true,result:{text:'[01] 開館時間\n[02] 閉館時間'}}])
})
test('Long text follows the SDK sentence boundaries with full ordered coverage',async()=>{
  const source=Array.from({length:17},(_,i)=>'The new footbridge number '+(i+1)+' crosses the river near the southern gate.')
  const h = harness(prompt=>'橋梁工程核對完成。')
  await h.send({...message,direction:'en-zh',text:source.join(' ')})
  assert.ok(h.prompts.length>1)
  const sent=h.prompts.map(p=>p.split('<|plamo:val|>en<|plamo:msg|>')[1].split('<|plamo:tag|>output')[0].trim())
  assert.deepEqual(sent.join(' '),source.join(' '))
  assert.equal(h.messages[0].result.text,'橋梁工程核對完成。'.repeat(sent.length))
})
