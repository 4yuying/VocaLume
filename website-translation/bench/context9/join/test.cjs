'use strict'
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path')
const old=fs.readFileSync(path.join(__dirname,'../../context8/planport/queue-test.cjs'),'utf8')
const harness=new Function('require',old.slice(0,old.indexOf('module.exports='))+';return harness')(require)
const eq=(a,b)=>assert.equal(JSON.stringify(a),JSON.stringify(b))
const flush=()=>new Promise(r=>setImmediate(r))
const D=JSON.parse(fs.readFileSync(0,'utf8'))
const loader=text=>ctx=>{vm.runInNewContext(text,ctx);return ctx.VocaLumeReaderText}
const rows=['It opened at 9 today.','They did not close the gate.','Nobody asked why.','She waited for 20 minutes.','The bus was late.']
const answer=m=>({ok:true,text:m.text.split('\n').map((_,i)=>'譯文第'+(i+1)+'段。').join('\n')})
let count=0
async function queue(mode){
  const {js,text}=D[mode],api=loader(text)
  const make=o=>harness(js,api,{response:answer,...o})
  { // numbers, pronouns and negation are ordinary text; four visible lines at most, no markers
    const e=make(),n=e.group(rows,'P'),r=await e.start(n);await flush()
    eq(e.calls.map(c=>c.text),mode==='B'?[rows.slice(0,4).join('\n')]:[rows.slice(0,2).join('\n'),rows.slice(2,4).join('\n')]);eq(e.singles.map(s=>s.text),rows.slice(4))
    assert.ok(r.every(v=>v.status==='fulfilled'&&v.value));assert.equal(e.h.pending(),0)
    if(mode==='B'){assert.ok(!e.calls.some(c=>c.pageHeading));assert.ok(!e.singles.some(c=>c.pageHeading))}
    count++
  }
  { // outside the first screen: upstream 8, hybrid stays at the measured 4
    const e=make(),n=e.group([...rows,...rows.map(s=>'Then '+s)],'P');for(const x of n)e.page.blocks.get(x).initial=false
    await e.start(n);await flush()
    eq(e.calls.map(c=>c.text.split('\n').length),mode==='B'?[8,2]:[3,2,2,2]);count++
  }
  { // first readable paragraph goes out alone and at once
    const e=make();e.page.lead=false;const [p]=e.group([rows[0]],'P')
    const t=e.h.translate(rows[0],{owner:p});assert.equal(e.singles.length,1);await t;assert.equal(e.calls.length,0);count++
  }
  { // the second paragraph starts a group while the first is still being translated
    const e=make();e.page.lead=false;e.ctx.setTimeout=setTimeout;const n=e.group(rows,'P')
    const r=n.map(owner=>e.h.translate(owner.textContent,{owner}))
    assert.equal(e.singles.length,1);assert.equal(e.calls.length,0)
    await Promise.all(r);eq(e.singles.map(x=>x.text),rows.slice(0,1));eq(e.calls.map(x=>x.text),mode==='B'?[rows.slice(1).join('\n')]:[rows.slice(1,3).join('\n'),rows.slice(3).join('\n')]);assert.equal(e.h.pending(),0);count++
  }
  { // leaving the page during that yield sends nothing more
    const e=make();e.page.lead=false;e.ctx.setTimeout=setTimeout;const n=e.group(rows,'P')
    const r=Promise.allSettled(n.map(owner=>e.h.translate(owner.textContent,{owner})));e.page.active=false;e.page.run++
    await r;assert.equal(e.calls.length,0);count++
  }
  if(mode==='C'){ // a long page still uses the largest measured group
    const e=make(),n=e.group(Array.from({length:40},(_,i)=>'Room '+i+' was open all day.'),'P');await e.start(n);await flush()
    const sizes=e.calls.map(c=>c.text.split('\n').length);assert.equal(sizes[0],4);assert.ok(sizes.every(v=>v>=2&&v<=4));assert.equal(sizes.reduce((a,b)=>a+b)+e.singles.length,40);count++
  }
  { // ten navigation labels
    const e=make(),n=e.group(['News','Travel','Science','Health','Music','Books','Sport','Weather','Money','Food'],'LI');await e.start(n);await flush()
    eq(e.calls.map(c=>c.text.split('\n').length),mode==='B'?[4,4,2]:[8,2]);count++
  }
  if(mode==='C'){ // a visible contents link pulls its off-screen heading's shared translation forward
    const e=make(),n=e.group(['First distant section heading here','Second distant section heading here','What the passengers said about it','What the passengers said about it'],'H2')
    Object.assign(e.ctx,{innerHeight:900,scrollY:0,lastScrollTop:0,jumped:false})
    const body=js.slice(js.indexOf('  function readingRank('),js.indexOf('  let scrollFrame = 0;'))
    e.ctx.document.documentElement.scrollHeight=9000
    vm.runInContext(body,e.ctx)
    n.forEach((x,i)=>{x.matches=()=>false;x.closest=()=>null;x.getBoundingClientRect=()=>i<3?{top:5000+i,bottom:5030+i}:{top:300,bottom:330};e.page.blocks.get(x).initial=i===3})
    const r=await e.start(n);await flush()
    assert.equal(e.singles.length,3);assert.equal(e.singles[0].text,'What the passengers said about it')
    assert.equal(r[2].value,r[3].value);assert.ok(r.every(v=>v.status==='fulfilled'));count++
  }
  { // over 48 estimated tokens stays alone
    const long='The committee '+'considered another very careful proposal '.repeat(8)+'today.'
    const e=make(),n=e.group([long,rows[0],rows[1]],'P');await e.start(n);await flush()
    eq(e.calls.map(c=>c.text),[rows.slice(0,2).join('\n')]);eq(e.singles.map(s=>s.text),[long]);count++
  }
  for(const response of [m=>({ok:true,text:'一。\n二。\n三。'}),()=>({ok:true,text:'一。\n\n二。\n三。\n四。'}),()=>({ok:true,text:'一。\n二。\n三。\n四。\n五。'}),
    ()=>({ok:true,text:'一。\n二。\n三。\nEnglish'}),()=>({ok:true,text:'一。\nEnglish'}),()=>({ok:false}),()=>undefined,()=>Promise.reject(Error('port closed'))]){
    const e=make({response:mode==='C'?m=>{const v=response(m);return v}:response}),r=await e.start(e.group(rows.slice(0,4),'P'));await flush()
    assert.equal(e.calls.length,mode==='B'?1:2);eq(e.singles.map(s=>s.text).sort(),rows.slice(0,4).sort())
    assert.ok(r.every(v=>v.value==='單獨翻譯'));assert.equal(e.h.pending(),0);count++
  }
  for(const adjust of [e=>{e.page.lead=false},e=>{e.settings.glossary=[{source:'x',target:'無'}]},e=>{e.settings.desktop=false},
    e=>{e.ctx.location.pathname='/messages/'},e=>{e.ctx.location.hostname='discord.com'},e=>{e.ctx.document.visibilityState='hidden'},
    (e,n)=>{n[1].hidden=true},(e,n)=>{n[1].parentElement={}},(e,n)=>{n[1].childNodes.push({nodeType:3,nodeValue:'private'})},
    (e,n)=>{n[1].childNodes.push({nodeType:1,matches:()=>false})},(e,n)=>{n[0].nextElementSibling=null}]){
    const e=make(),n=e.group(rows.slice(0,2),'P');adjust(e,n);await e.start(n);await flush();assert.equal(e.calls.length,0,String(adjust));count++
  }
  for(const alter of [e=>{e.ctx.extensionOn=false},e=>{e.page.run++},e=>{e.page.active=false},e=>{e.ctx.location.pathname='/new'},e=>{e.settings.glossary=[{source:'gate',target:'門'}]}]){
    let done;const e=make({response:()=>new Promise(r=>{done=r})}),r=e.start(e.group(rows.slice(0,2),'P'))
    assert.equal(e.calls.length,1);alter(e);done({ok:true,text:'一。\n二。'})
    assert.ok((await r).every(v=>v.status==='rejected'));await flush();assert.equal(e.singles.length,0);count++
  }
  { // one member removed while waiting: only that member is dropped
    let done;const e=make({response:()=>new Promise(r=>{done=r})}),n=e.group(rows.slice(0,2),'P'),r=e.start(n)
    n[1].isConnected=false;done({ok:true,text:'一。\n二。'});eq((await r).map(v=>v.status),['fulfilled','rejected']);count++
  }
  { // a selection of the same text never reuses a group member's answer
    const e=make(),n=e.group(rows.slice(0,2),'P');await e.start(n);await e.h.translate(rows[0],{priority:true});assert.equal(e.singles.length,1);count++
  }
}
async function route(mode){
  const {client,back}=D[mode]
  const helper=client.slice(client.indexOf('function validExcerpt('),client.indexOf('export function installReaderTools('))
  const body=client.slice(client.indexOf("    if (message?.type === 'reader-local-lines')"),client.indexOf("    if (message?.type === 'reader-local-recovery')"))
  const run=vm.runInNewContext(helper+'(translate,message,sender,reply)=>{'+body+'}')
  const text='It opened at 9.\nThey left.',log=[]
  const base={type:'reader-local-lines',direction:'en-zh',pageRun:3,documentId:'forged',text},who={frameId:0,documentId:'real',tab:{id:9,active:true}}
  const call=(x={},s={})=>new Promise(r=>run(async(...a)=>{log.push(a);return '九點開門。\n他們走了。'},{...base,...x},{...who,...s},r))
  for(const x of [{text:'one'},{text:'a\n\nb'},{text:'a\n b'},{text:'a\n<i0>'},{text:'a\nb\u0000'},{text:Array(9).fill('a').join('\n')},{text:'a\n'+'b'.repeat(1001)},{direction:'zh-ja'},{pageRun:'3'},{pageRun:-1}])assert.equal((await call(x)).ok,false)
  for(const s of [{frameId:4},{documentId:''},{tab:{id:9,active:false}}])assert.equal((await call({},s)).ok,false)
  assert.equal(log.length,0)
  assert.equal((await call({pageHeading:'The museum was busy.'})).ok,true);eq(log[0].slice(4),['local-lines',null,'real:3','The museum was busy.'])
  await call({pageHeading:'Call 5551234.'});assert.equal(log[1][7],undefined)
  await call({direction:'ja-zh',pageHeading:'駅は混んでいた。'});assert.equal(log[2][7],undefined)
  let value='九點開門。\n他們走了。',cfg={},n=0
  const a=back.indexOf('const readerTranslation='),b=back.indexOf('if(typeof installReaderTools',a)
  const api=vm.runInNewContext(back.slice(a,b)+';readerTranslation',{permitted:f=>f(()=>{}),selectedApi:c=>c.api,settings:async()=>cfg,LOCAL_LOAD_MS:1,
    localTranslation:async(...x)=>{n++;assert.equal(x[7],'real:3');assert.equal(x[8],'The museum was busy.');return value},validateTranslation:(v,d,s)=>{if(v==='BAD')throw Error('bad');return v}})
  for(const c of [{speechMode:'browser',api:'auto'},{speechMode:'desktop',api:'external'}]){cfg=c;await assert.rejects(api(...log[0]),/cancelled/)}
  assert.equal(n,0);cfg={speechMode:'desktop',api:'auto'};assert.equal(await api(...log[0]),value)
  value='只有一行';await assert.rejects(api(...log[0]),/line count/);value='好。\nBAD';await assert.rejects(api(...log[0]),/bad/);count+=6
}
async function wording(){
  const load=async m=>(await import('data:text/javascript,'+encodeURIComponent(D[m].taiwan.replace("'./vendor/","'file://"+D.vendor+"/"))))
  const bm=await load('B'),cm=await load('C'),B=bm.normalizePageChinese,C=cm.normalizePageChinese
  for(const m of [bm,cm])for(const [s,t]of [['時鐘的指針','時鐘的指標'],['打開菜單','開啟選單'],['這項支持','這項支援']]){eq(m.normalizeTaiwanChinese(s),t);count++} // captions unchanged
const keep=["時鐘的指針太長", "售票窗口", "餐廳的菜單", "社區中心支持這項計畫", "法律文件與程序", "包羅萬象", "她發佈了消息", "里約熱內盧", "獲准入場", "不准停車", "鄰里", "一群人看了節目", "范先生", "皇后", "五英里外", "工作台", "闡明了問題", "對面店裡工作", "岩壁照片", "公布的時刻表", "製作家具", "管弦樂團", "橋樑", "污染", "填寫註冊表", "數據報告", "掃描儀器", "命令行動", "任務欄位", "程序員工", "文件名稱", "一台風扇", "平台風險", "舞台風格", "兩台風力發電機", "核准備查", "批准備案", "批准則", "勇敢的士兵", "電視頻道", "大多數組織", "少數組成", "國內存款", "體內存在", "理智能夠", "更加納悶", "簡短信件", "聲音頻率", "智能障礙", "這里程碑", "這里長", "那里程數", "不准時", "目標准許", "水准許", "精准許", "干淨", "若干淨水", "樹干擾", "果樹干預", "對象徵", "參加納稅", "相信息息相關", "誠信息怒", "外卡片", "磁盤子", "光盤腿", "手工作業", "老人工智慧", "打印章", "拍打印記", "激光榮", "刺激光線", "感激光臨", "文檔期", "語文檔案", "作文檔案", "視頻繁", "重視頻率", "注視頻頻", "忽視頻傳", "近視頻率", "短信心", "縮短信號", "簡短信息", "音頻繁", "收音頻率", "線程度", "路線程式", "航線程序", "直線程度", "異步驟", "同異步伐", "兼容易", "緩存在", "延緩存款", "插件數", "主板塊", "顯卡住", "聲卡住", "的士氣", "目的士", "真的士", "激光芒", "固件數", "堅固件", "字段落", "文字段落", "字節約", "數字節", "字符合", "文字符合", "數字符號", "國內存有", "室內存放", "體內存活", "境內存在", "概率先", "大概率領", "機智能力", "才智能", "理智能", "心智能力", "智能不足", "源碼頭", "資源碼", "打印度", "納米飯", "出納米", "網卡住", "上網卡", "鏈接近", "項鏈接", "鼠標準", "老鼠標本", "黑客人", "編程度", "改編程式", "音頻道", "錄音頻道", "收音頻道", "廣播音頻", "閃存在", "的士兵", "幾率先", "幾率領", "貝寧靜", "珍貝寧", "博客人", "賭博客", "卸載", "咖喱", "信息", "兩率", "加蓬勃", "更加蓬鬆", "增加蓬勃", "奶酪梨", "榴蓮", "帕勞", "帕勞動", "寬帶領", "寬帶來", "更寬帶子", "肖邦交", "胰腺", "頁眉頭", "頁腳本", "枚舉行", "一枚舉世聞名", "數組織", "多數組", "碼率先", "號碼率", "光驅動", "晨光驅散", "陽光驅走", "冰棍", "截屏", "的士官", "截屏風", "傳感動", "傳感染", "宣傳感人", "流傳感染", "存盤子", "心梗", "蹦極"]
  for(const s of keep){eq(C(s),s);eq(B(s),s);count++}
  for(const [s,t]of [['這套軟件的屏幕','這套軟體的螢幕'],['老撾和新西蘭','寮國和紐西蘭'],['家裏','家裡'],['什么时候','什麼時候'],['视频文件','影片檔案']]){eq(C(s),t);count++}
}
(async()=>{await wording();for(const m of ['B','C']){await queue(m);await route(m)}console.log('Passed',count)})().catch(e=>{console.error(e);process.exitCode=1})
