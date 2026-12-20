const {chromium} = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const extension=path.resolve(process.argv[2] || path.join(__dirname,'../../extension'));
const fixtures = new Map([
  ['https://www.youtube.com/watch?v=fixture', `<!doctype html><meta charset="utf-8"><div id="movie_player"><video></video><div class="ytp-caption-window-container"><span class="ytp-caption-segment">おやすみなさい。</span></div></div><script>const video=document.querySelector('video'),canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;video.muted=true;video.srcObject=canvas.captureStream(5);setInterval(()=>canvas.getContext('2d').fillRect(0,0,640,360),200);video.play();</script>`],
  ['https://www.twitch.tv/fixture', `<!doctype html><meta charset="utf-8"><div role="log">
   <div id="split" class="chat-line__message"><span class="username">とらちゃん</span><span data-a-target="chat-line-message-body"><span>皆さん</span><span>こんにちは</span></span></div>
   <div id="simple" class="chat-line__message"><span data-test-selector="chat-line-message-body">おやすみなさい。</span></div></div>`]
]);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'vocalume-playwright-'));
async function run() {
 const context = await chromium.launchPersistentContext(profile,{
   headless:true, channel:'chromium', locale:'zh-TW', args:[
     '--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run',
     '--host-resolver-rules=MAP * ~NOTFOUND','--proxy-server=http://127.0.0.1:1','--proxy-bypass-list=<-loopback>',
     '--disable-extensions-except='+extension,'--load-extension='+extension,
   ]
 });
 try {
  await context.route('**/*',route=>{
   const url=route.request().url();
   if (fixtures.has(url)) return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:fixtures.get(url)});
   if (url.startsWith('chrome-extension://')) return route.continue();
   return route.abort();
  });
  const worker=context.serviceWorkers()[0] || await context.waitForEvent('serviceworker',{timeout:6000});
  const id=new URL(worker.url()).host;
  const manifest=await worker.evaluate(async()=>{
    // These runtime stubs only exist for the lifetime of this test profile.
    globalThis.requests=[]; globalThis.blocked=[];
    const deny=()=>{globalThis.blocked.push('native'); throw Error('Native messaging is disabled for the test')};
    chrome.runtime.connectNative=deny;
    chrome.runtime.sendNativeMessage=deny;
    if(chrome.runtime.connectNative!==deny||chrome.runtime.sendNativeMessage!==deny)throw Error('Native isolation unavailable');
    globalThis.fetch=async()=>{globalThis.blocked.push('fetch');throw Error('Offline fixture')};
    chrome.runtime.onMessage.addListener((m,s)=>{
      if(m.type==='translate')globalThis.requests.push({source:m.text,from:s.tab?.url});
    });
    await chrome.storage.local.set({'vocalume.uiLanguage':'zh-TW',speechMode:'browser',subtitleSettings:{captionMode:'record',captionInput:'youtube'},websiteTextOptInEnabled:true,streamerChatMode:false});
    return chrome.runtime.getManifest().version;
  });
  assert.equal(manifest,process.argv[3] || require('../package.json').version);
  const control = await context.newPage();
  await control.goto('chrome-extension://'+id+'/offscreen.html');
  const call=async(data)=>control.evaluate(async m=>{
    const response=await chrome.runtime.sendMessage(m);
    if(!response?.ok) throw Error('Request failed '+JSON.stringify({m,response}));
    return response.text;
  },data);
  const page=await context.newPage();
  const errors=[];
  page.on('pageerror', error=>errors.push(String(error)));
  await page.goto([...fixtures.keys()][0]);
  await page.waitForFunction(()=>!document.querySelector('video').paused,null,{timeout:3000});
  const tabId=await worker.evaluate(async()=> (await chrome.tabs.query({url:'https://www.youtube.com/*'}))[0].id);
  await sleep(350);
  const started=await call({type:'subtitle-control',action:'start',tabId});
  assert.ok(started.running);
  const overlay=()=>page.locator('#jtl-subtitles.jtl-visible .jtl-pair').evaluateAll(rows=>rows.map(row=>[row.querySelector('.jtl-spoken')?.textContent,row.querySelector('.jtl-chinese')?.textContent]));
  const snapshot=async(count)=>{
    const end=Date.now()+3500;
    let journal=[];
    while(Date.now()<end){
      journal=await call({type:'recording-export'});
      if(journal.length>=count && journal.every(row=>row.state==='done'))break;
      await sleep(100);
    }
    await sleep(350);
    return {overlay:await overlay(),exported:journal.map(row=>[row.original,row.translated]),sessions:new Set(journal.map(row=>row.session)).size};
  };
  const initial=await snapshot(1);
  await page.evaluate(()=>{
   const video=document.querySelector('video');
   video.dispatchEvent(new Event('seeking'));
   document.querySelector('.ytp-caption-segment').textContent='お疲れ様でした。';
   video.dispatchEvent(new Event('seeked'));
  });
  const seek=await snapshot(2);
  await page.evaluate(()=>{
    document.dispatchEvent(new Event('yt-navigate-start'));
    history.pushState({},'', '/watch?v=second');
    document.querySelector('.ytp-caption-segment').textContent='来てくれてありがとうございます。';
    document.dispatchEvent(new Event('yt-navigate-finish'));
  });
  const next=await snapshot(3);
  await call({type:'subtitle-control',action:'stop'});
  await page.goto([...fixtures.keys()][1]);
  await page.locator('#simple .jtl-social-translation').filter({hasText:'晚安'}).waitFor({timeout:3000});
  await sleep(450);
  const lines=()=>page.locator('[role="log"] .jtl-social-translation').evaluateAll(rows=>rows.map(row=>[row.closest('.chat-line__message').id,row.innerText,row.previousElementSibling?.textContent]));
  const before=await lines();
  await page.locator('#simple .jtl-social-translation').evaluate(el=>el.remove());
  await sleep(850);
  const after=await lines();
  const metadata=await worker.evaluate(()=>({requests:globalThis.requests.map(r=>r.source),blocked:globalThis.blocked}));
  const report={manifest,initial,seek,next,before,after,...metadata,errors};
  console.log(JSON.stringify(report,null,2));
  const expected=[['おやすみなさい。','晚安。'],['お疲れ様でした。','辛苦了！'],['来てくれてありがとうございます。','謝謝你們來看直播！']];
  const results=[];
  for (const [label,fn] of Object.entries({
    start:()=>assert.deepEqual(initial.overlay,[expected[0]]),
    seek:()=>assert.deepEqual(seek.overlay,[expected[1]]),
    navigation:()=>assert.deepEqual(next.overlay,[expected[2]]),
    history:()=>{assert.deepEqual(next.exported,expected);assert.equal(next.sessions,3);},
    split:()=>{assert.equal(before.filter(row=>row[0]==='split').length,1);assert.ok(before.some(([id,text,source])=>id==='split'&&text.includes('大家好！')&&source==='皆さんこんにちは'));},
    restore:()=>{assert.ok(after.some(([id,text])=>id==='simple'&&text.includes('晚安。')));assert.equal(after.length,before.length);},
    requests:()=>assert.deepEqual([...metadata.requests].sort(),['皆さんこんにちは','おやすみなさい。'].sort()),
    isolation:()=>{assert.deepEqual(errors,[]);assert.deepEqual(metadata.blocked,[]);}
  })) {
    try {fn(); console.log('PASS',label)} catch(e){results.push(label); console.error('FAIL',label,e.message)}
  }
  if(results.length)process.exitCode=1;
 } finally {await context.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1});
