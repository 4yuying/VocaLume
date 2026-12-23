import {test} from 'node:test'
import assert from 'node:assert/strict'
import {connectReader} from './transport.mjs'

const pageRun = 'aaaa1111-bbbb-2222-cccc-888844440000:1'
const msg = {id:1,op:'translate',direction:'ja-zh',pageRun,text:'それを閉じた。',pageHeading:'棚には古い本があった。'}
const tick = () => new Promise(resolve=>setImmediate(resolve))
function transport(options={}) {
  let receive, close, loaded=0
  const messages=[], tasks=[]
  const report = {context:!!options.context,requests:[],cancelled:[],errors:[],batches:[]}
  const port = {
    onDisconnect:{addListener(fn){close=fn}},
    onMessage:{addListener(fn){receive=fn}},
    postMessage(m){messages.push(m)}
  }
  connectReader(port, async () => {
    loaded++
    return {async *translate(segments,args) {
      tasks.push({segments,args})
      if (options.translate) yield* options.translate(segments,args)
      else for(const {id,text} of [...segments].reverse()) yield {id,final:text+'完成'}
    }}
  }, report)
  return {receive,close,messages,tasks,report,loaded:()=>loaded}
}

test('No model at startup, no unsupported route ever calls the loader', async () => {
  const t = transport()
  assert.equal(t.loaded(),0)
  for (const patch of [
    {op:'settings'}, {op:'prepare-text'}, {direction:'en-ja'}, {direction:'zh-en'},
    {direction:'fr-zh'}, {liveCaption:true}, {text:' '}, {id:NaN}, {youtubeGlossary:{}}
  ]) await t.receive({...msg,...patch})
  assert.equal(t.loaded(),0)
  assert.equal(t.messages.length,9)
  assert.ok(t.messages.every(r=>!r.ok))
})
test('Source language and target are explicit, same-language context is opt-in', async () => {
  const t = transport()
  await t.receive(msg)
  await t.receive({...msg,id:2,direction:'en-zh',text:'They agreed.'})
  assert.deepEqual(t.tasks.map(t=>[t.args.src,t.args.tgt,t.args.context]),[
    ['ja','zh-hant',undefined],['en','zh-hant',undefined]
  ])
  assert.equal(t.report.requests[0].value,msg.text+'完成')
  assert.equal(t.messages[1].result.text,'They agreed.完成')
})
test('Glossaries, selections, unrelated work and invalid runs are not sent prior text', async () => {
  const t = transport({context:true})
  const terms = [{source:'本',target:'書'}]
  for (const patch of [
    {},{youtubeGlossary:terms},{interactive:true},{pageRun:'not-a-page'},{pageRun:null},{pageHeading:'文'.repeat(57)}
  ]) await t.receive({...msg,...patch})
  assert.deepEqual(t.tasks.map(t=>t.args.context),[msg.pageHeading,...Array(5).fill(undefined)])
  assert.deepEqual(t.tasks[1].args.glossary,terms)
  assert.equal(t.tasks[2].args.eager,true)
  assert.ok(t.tasks[2].args.priority < t.tasks[0].args.priority)
})
test('Final answers are ordered by segment IDs, independent of completion order', async () => {
  const t=transport()
  const text='[01] 食品\n[02] 書籍\n[03] 衣服'
  await t.receive({...msg,pageHeading:undefined,text})
  assert.equal(t.report.batches.length,1)
  assert.equal(t.tasks[0].segments.length,3)
  assert.equal(t.messages[0].result.text,'[01] 食品完成\n[02] 書籍完成\n[03] 衣服完成')
  for (const patch of [{pageHeading:'前文。'},{streamOutput:true},{interactive:true},{text:'普通\n記事'},{text:'[01] A\n[01] B'}]) {
    await t.receive({...msg,text,pageHeading:undefined,...patch})
  }
  assert.deepEqual(t.tasks.map(t=>t.segments.length),[3,1,1,1,1,1])
})
for(const issue of ['missing','duplicate','wrong id','error','partial','blank','line count']) {
  test('No false final on '+issue,async()=>{
    const t = transport({async *translate([a,b]) {
      yield {id:a.id,final:'第一'}
      switch(issue) {
        case 'missing':return
        case 'duplicate':yield {id:a.id,final:'第一'};return
        case 'wrong id':yield {id:'3:0',final:'第三'};return
        case 'error':yield {id:b.id,error:true};return
        case 'partial':yield {id:b.id,textDelta:'半'};return
        case 'blank':yield {id:b.id,final:' '};return
        case 'line count':yield {id:b.id,final:'第二\n第三'};return
      }
    }})
    await t.receive({...msg,pageHeading:undefined,text:'[01] A\n[02] B'})
    assert.equal(t.messages.length,1)
    assert.equal(t.messages[0].ok,false)
    assert.equal(t.report.errors.length,1)
  })
}
test('One rejected duplicate never cancels the first request',async()=>{
  const t=transport()
  await Promise.all([t.receive(msg),t.receive(msg)])
  assert.equal(t.tasks.length,1)
  assert.deepEqual(t.messages.map(m=>m.ok),[false,true])
})
test('Deltas stay provisional, restarting a chunk does not change the final',async()=>{
  const t=transport({async *translate([item]){
    yield {id:item.id,textDelta:'暫譯'}
    yield {id:item.id,restart:true}
    yield {id:item.id,final:'完稿'}
  }})
  await t.receive({...msg,streamOutput:true})
  assert.deepEqual(t.messages,[{id:1,event:'text-preview',text:'暫譯'},{id:1,ok:true,result:{text:'完稿'}}])
})
for (const mode of ['disconnect','master switch']) {
  test('Stale completions suppressed on '+mode,async()=>{
    let resume
    const pause = new Promise(r=>{resume=r})
    const t=transport({async *translate([item]) {
      await pause
      yield {id:item.id,final:'過期'}
    }})
    const other = transport()
    const first = t.receive(msg)
    await tick()
    if(mode==='disconnect')t.close()
    else await t.receive({id:3,op:'cancel-translation'})
    assert.ok(t.tasks[0].args.signal.aborted)
    await other.receive({...msg,pageRun:pageRun+'2'})
    resume()
    await first
    assert.deepEqual(t.report.cancelled,[1])
    assert.equal(t.messages.some(m=>m.id===1),false)
    assert.equal(other.messages[0].ok,true)
  })
}
