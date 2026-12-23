// Disposable synthetic documents. Use the actual extension text tools with a known map.
// The separate end-to-end test inspects the real native transport.
import {chromium} from 'playwright'
import {strict as assert} from 'node:assert'
import {readFile,writeFile,mkdtemp} from 'node:fs/promises'
import {join} from 'node:path'
const base=process.cwd()
const tmp=await mkdtemp(join(base,'tmp','safety-'))
const script=await readFile(join(base,process.argv[2],'extension/reader/text-tools.js'),'utf8')
const ctx=await chromium.launchPersistentContext(tmp,{headless:true,channel:'chromium',args:['--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND','--use-mock-keychain','--disable-background-networking']})
try{
 const page=await ctx.newPage()
 const baseUrl='https://example.invalid/fixture'
 await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><html lang=ja><meta charset=utf-8><body></body></html>'}))
 await page.goto(baseUrl)
 await page.addScriptTag({content:script+';window.tools=VocaLumeReaderText'})
 const r=await page.evaluate(()=>{
  const T=window.tools
  const before='公園ではボランティアが花壇を手入れしています。'
  const after='この作業には町内で暮らしている人ならだれでも参加できます。'
  const tests=[]
  function check(name,setup,expected='',direction='ja-zh'){
    history.replaceState(null,'','/fixture')
    document.documentElement.lang=direction.slice(0,2)
    const markup='<main><article><h1>庭の便り</h1><p></p><p></p></article></main>'
    document.body.innerHTML=markup
    const [prev,own]=document.querySelectorAll('p'),box=own.parentElement
    const map=new Map()
    const assign=(p,v,run=5)=>{p.textContent=v;map.set(p,{source:v,run})}
    assign(prev,before);assign(own,after)
    setup?.({prev,own,box,map,assign})
    const value=T.articleHeading(own,map,direction,5)
    tests.push({name,expected,actual:value,pass:value===expected})
  }
  check('visible adjacent',null,before)
  check('translation span excluded',({prev})=>prev.insertAdjacentHTML('beforeend','<span class=vlr-tr data-vlr>合成字幕</span>'),before)
  check('stale navigation',({prev,map})=>map.get(prev).run--)
  check('changed current',({own})=>own.textContent='別の文章に変更されました。')
  check('changed previous',({prev})=>prev.firstChild.nodeValue='その後文面が更新されました。')
  check('moved to other article',({own})=>document.body.append(own))
  check('section break',({own})=>own.insertAdjacentHTML('beforebegin','<h2>次の話</h2>'))
  check('off the screen',({prev})=>prev.style.transform='translateX(-2500px)')
  check('covered text',({box})=>box.insertAdjacentHTML('afterend','<div style="position:fixed;inset:0;background:white"></div>'))
  check('nested hidden',({prev})=>prev.insertAdjacentHTML('beforeend','<span style="display:none">機密</span>'))
  check('foreign language',({prev,assign})=>{prev.lang='en';assign(prev,'A long walk through the city.')})
  check('English prior paragraph',({prev,own,assign})=>{assign(prev,'The tour begins in the garden.');assign(own,'The guide then takes the group through the museum before continuing outside.')},'The tour begins in the garden.','en-zh')
  check('English last sentence',({prev,own,assign})=>{assign(prev,'Most volunteers gather outside the transport museum before the visit starts. They start early.');assign(own,'The first group will finish before lunch while the others wait.')},'They start early.','en-zh')
  for(const path of ['/profile/message','/payment/private','/settings','/inbox','/login','/secure','/fixture?field=fake','/fixture#message'])check('path '+path,()=>history.replaceState(null,'',path))
  for(const [s,v] of [['display','none'],['visibility','hidden'],['opacity','0'],['opacity','.2'],['fontSize','1px'],['contentVisibility','hidden'],['clipPath','inset(50%)'],['color','transparent'],['webkitTextFillColor','transparent']])check(s+':'+v,({prev})=>prev.style[s]=v)
  for(const [s,v] of [['hidden',''],['inert',''],['aria-hidden','true'],['aria-live','polite'],['translate','no'],['contenteditable','true'],['class','private'],['id','live-chat'],['data-private','1'],['role','feed'],['role','log']])check(s+'='+v,({box})=>box.setAttribute(s,v))
  for(const s of ['input','form','select','iframe','button','textarea','a'])check('form '+s,({box})=>box.append(document.createElement(s)))
  for(const [i,v] of ['連絡先は担当者に確認してください。','秘密の合言葉はオレンジです。','住所は書かないでください。','担当の田中さんと話しました。','申請したパスワードを確認します。','認証番号を送付します。','銀行口座の情報はここで確認します。','この計画はまだ非公開です。','メールは後で送ります。','これは個人情報が含まれた封筒です。','試験で仮の名称を使用する。https://example.invalid/test','送信先はfake@example.invalidです。','非表示\u200b分割。','仮の番号は八五六です。','資料は４部までです。'].entries())check('synthetic restricted '+i,({prev,assign})=>assign(prev,v))
  check('masked by CSS',({prev})=>prev.style.maskImage='linear-gradient(transparent,transparent)')
  check('text hidden by CSS',({prev})=>prev.style.webkitTextSecurity='disc')
  check('transparent filter',({prev})=>prev.style.filter='opacity(0)')
  check('scaled out',({prev})=>prev.style.transform='scale(.0001)')
  check('intervening body content',({own})=>own.before('話題を変えます。'))
  check('section inside article',({prev,own,box})=>{const section=document.createElement('section');box.append(section);section.append(prev,own)},before)
  check('separate sections',({prev,own,box})=>{const section=document.createElement('section');box.append(section);section.append(own)})
  check('article as top-level document',({box})=>document.body.append(box),before)
  for(const p of ['/compose','/contacts','/drafts','/chats'])check('private path '+p,()=>history.replaceState(null,'',p))
  for(const mark of ['data-no-translate-context','data-personal','data-secret'])check(mark,({own})=>own.setAttribute(mark,'true'))
  return tests
 })
 await writeFile(process.argv[3],JSON.stringify(r,null,1))
 console.log('privacy controls',r.length,r.filter(x=>!x.pass).map(x=>x.name))
 assert.ok(r.every(x=>x.pass))
}finally{await ctx.close()}
