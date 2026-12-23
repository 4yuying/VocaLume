'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs'), vm = require('node:vm')
const {stripTypeScriptTypes} = require('node:module')
const path = require('node:path')
const {text, js, labels, client, background} = JSON.parse(fs.readFileSync(0,'utf8'))
const upstream = name => fs.readFileSync(path.join(__dirname,'upstream',name+'.ts'),'utf8')
const source = ['sentences','tokens','plan'].map(name => stripTypeScriptTypes(
    upstream(name).replace(/^import [^;]+;/gm, '').replace(/^export /gm, ''))).join('\n')
const base = vm.runInNewContext(source+'\n;({chunkForTranslation,planWork,expectedCompletionTokens,estimateTokens,joinTranslatedSentences})')
const api = ctx => {
  vm.runInNewContext(text.replace('root.VocaLumeReaderText = Object.freeze({','root.VocaLumeReaderText = Object.freeze({sakutto,'),ctx)
  return ctx.VocaLumeReaderText
}
const T = api({})
const eq = (a,b) => assert.equal(JSON.stringify(a),JSON.stringify(b))
const marker = (i,t) => '[0'+(i+1)+'] '+t
const inbox = ['Cycling','Markets','Station updates','Recycling','Gardens','Student sports']
const zh = ['自行車','市場','車站快訊','回收','園藝','學生運動']
const encoded = a => a.map((v,i)=>marker(i,v)).join('\n')
function fidelity(){
  const patterns=[
    'The guide spoke to Dr. Li at 2.25 p.m. Do we have time? “We should be fine.” ',
    'See https://guide.invalid/one.test on the board before opening the exhibit. ',
    'See <i1>marker! <i2>2.45.</i2></i1> Here comes the closing statement. ',
    '「こんばんは。」と彼は言った。明日は早めに仕事を終える。人が減っている。今後も考えよう。 ',
    '👟🌱👟地方の祭りには何が必要？準備は間に合うはずだ。 ',
    'This is a long word: '+ 'X'.repeat(236) + ' Weather reports are ready! ',
    'No delimiters'.repeat(140),
    '試'.repeat(823)
  ]
  let chunks=0,works=0
  for (const sample of patterns) for (const n of [1,2,4,9]) {
    const s=sample.repeat(n)
    for(const cap of [40,78,102,230,420,600]) {
      eq(T.sakutto.chunkForTranslation(s,cap),base.chunkForTranslation(s,cap))
      chunks++
    }
    for (const dir of ['ja-zh','en-zh']) {
      const pieces=T.articlePieces(s,dir)
      assert.equal(pieces.join('').replace(/\s/gu,''),s.replace(/\s/gu,''))
      assert.ok(!pieces.some(v=>/[\uD800-\uDFFF]/u.test(v)))
      for(const fn of ['estimateTokens','expectedCompletionTokens'])assert.equal(T.sakutto[fn](s,'zh-hant'),base[fn](s,'zh-hant'))
    }
  }
  for (let i=1;i<=42;i++) for(const eager of [false,true]) {
    const chunks=Array.from({length:i},(_,id)=>({id,text:id%8===5?patterns[2]:patterns[id%patterns.length].slice(0,(id*13+i)%160),noBatch:id%12===4}))
    eq(T.sakutto.planWork(chunks,undefined,eager),base.planWork(chunks,undefined,eager))
    works++
  }
  const packed=T.lineBatch(inbox,'en-zh')
  assert.equal(packed.text,encoded(inbox))
  const many=T.lineBatch(Array(30).fill('Museum'),'en-zh')
  assert.equal(many.segments.length,8)
  assert.ok(T.sakutto.estimateTokens(many.text)<=160)
  const limit=T.lineBatch(Array(8).fill('園'.repeat(30)),'ja-zh')
  assert.ok(limit.segments.length<8 && T.sakutto.estimateTokens(limit.text)<=160)
  for(const s of ['name@example.invalid', 'PRIVATE', 'Hello\nHidden', '07', '[01] item','先生の住所','お母さん','<i0>','登録番号','secret', 'x'.repeat(218)]){
    assert.equal(T.lineBatch([s,'Other'],'en-zh'),null,s)
  }
  for(const answer of ['[02] 乙\n[01] 甲','[01] 甲\n[01] 乙','[01] 甲','[01] 甲\n[02] ',
     '[01] 甲\n[02] 乙\n[03] 丙', '甲\n乙','[01] 甲\n\n[02] 乙','[01] 甲\n[02] Wrong',
     '[01] 甲\n[02] 閉じる','[01] 甲\n[02] 乙…','[01] 甲\n[02] 乙 <i0>', '[01] 甲\n[02] 甲 [03] 乙']) {
    assert.equal(T.acceptLines(answer,inbox.slice(0,2)),null,answer)
  }
  eq(T.acceptLines(encoded(zh),inbox),zh)
  eq(T.acceptLines(encoded(zh).replaceAll('\n','\r\n'),inbox),zh)
  eq(T.joinArticle(['段一。','段二。']), '段一。段二。')
  console.log('PASS direct v1.15.2 equivalence',chunks,'splits,',works,'batch plans. Guarded content and malformed outputs verified.')
}
function route(source){
  const body=source.slice(source.indexOf("    if (message?.type === 'reader-local-lines')"),
                          source.indexOf("    if (message?.type === 'reader-local-recovery')"))
  return vm.runInNewContext('(translate,message,sender,reply)=>{'+body+'}')
}
async function routes(){
  const run=route(client)
  const m={type:'reader-local-lines',direction:'en-zh',pageRun:3,documentId:'forged',text:encoded(inbox)}
  const origin={frameId:0,documentId:'real',tab:{id:98,active:true}}
  const log=[]
  const call=(extra={},sender={})=>new Promise(resolve=>run(async(...params)=>{log.push(params);return encoded(zh)},{...m,...extra},{...origin,...sender},resolve))
  for(const opts of [{text:'not packed'}, {direction:'zh-ja'}, {text:'[02] a\n[01] b'}, {pageRun:'3'}, {pageRun:-1}, {text:'[01] hello\n[02] 0800'}]) assert.equal((await call(opts)).ok,false)
  for(const other of [{frameId:4},{documentId:''},{tab:{id:91,active:false}}]) assert.equal((await call({},other)).ok,false)
  assert.equal(log.length,0)
  assert.equal((await call()).ok,true)
  assert.equal(log[0][6],'real:3')
  assert.equal(log[0][4],'local-lines')
  const begin=background.indexOf('const readerTranslation=')
  const end=background.indexOf("if(typeof installReaderTools",begin)
  let localCount=0,response=encoded(zh),cfg={}
  const api=vm.runInNewContext(background.slice(begin,end)+';readerTranslation',{
    permitted:fn=>fn(()=>{}),selectedApi:c=>c.api,settings:async()=>cfg,
    localTranslation:async(...args)=>{localCount++;assert.equal(args[7],'real:3');return response},
    LOCAL_LOAD_MS:60000,validateTranslation:(answer,direction,src)=>{assert.ok(inbox.includes(src));return answer},
  })
  for(const c of [{speechMode:'browser',api:'auto'},{speechMode:'desktop',api:'external'}]) {
    cfg=c;await assert.rejects(api(...log[0]),/cancelled/)
  }
  assert.equal(localCount,0)
  cfg={speechMode:'desktop',api:'auto'}
  assert.equal(await api(...log[0]),response)
  response='[01] 非正常';await assert.rejects(api(...log[0]),/Invalid packed line count/)
  response=encoded(zh).replace('[01]','[02]');await assert.rejects(api(...log[0]),/Invalid packed line order/)
  console.log('PASS authenticated sender/document scoping, local-only policy, ordering and cardinality')
}

async function main(){
  fidelity()
  await routes()
  await require('./queue-test.cjs')(js,labels,api)
}
main().catch(e=>{console.error(e);process.exitCode=1})
