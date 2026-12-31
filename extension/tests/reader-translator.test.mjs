import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {notifyReaderTranslatorChanged} from '../reader-background.mjs';

const read = file => readFileSync(new URL('../reader/' + file, import.meta.url), 'utf8');
const content = read('content.js'), helpers = read('text-tools.js');
function part(from, until) {
  const start = content.indexOf(from), end = content.indexOf(until, start);
  assert.ok(start >= 0 && end > start);
  return content.slice(start,end);
}

test('paragraph width counts all packable jobs but stops at the twelfth match', () => {
  const width = vm.runInNewContext(part('function paragraphWidth(', 'function takeLines(') + 'paragraphWidth');
  for (let n=0; n<=32; n++) {
    const jobs = Array.from({length:n*3}, (_,i)=>({pack:i%3===2}));
    assert.equal(width(jobs),Math.max(2,Math.min(4,Math.ceil((n+1)/4))));
  }
  const jobs = Array.from({length:12},()=>({pack:{}}));
  jobs.push({get pack() { assert.fail('read beyond saturation'); }});
  assert.equal(width(jobs),4);
});

test('blocked tails stay buffered until the missing piece arrives, including shorter corrections', () => {
  const updates = [];
  const show = vm.runInNewContext(part('const drafts = [];','const look = !fill')+'show',
    {joined:parts=>parts.join(''),onPreview:text=>updates.push(text)});
  show(0,'First',false);
  show(2,'C',true);
  show(3,'D',true);
  assert.deepEqual(updates,['First']);
  show(0,'A',true);
  show(1,'B',false);
  show(1,'B',true);
  assert.deepEqual(updates,['First','A','AB','ABCD']);
});

test('identical previews do no extra work, equal finals release tails, corrections can shrink', () => {
  const updates = [];
  let joins = 0;
  const show = vm.runInNewContext(part('const drafts = [];','const look = !fill') + 'show',
    {joined:parts=>{joins++; return parts.join('');},onPreview:text=>updates.push(text)});
  show(0,'long',false);
  show(0,'long',false);
  show(1,'tail',true);
  show(0,'x',false);
  show(0,'x',true);
  assert.deepEqual(updates,['long','x','xtail']);
  assert.equal(joins,3);
});

async function reader() {
  let receive, change, readKeys;
  const calls = [], pending = [], previews = [];
  const chrome = {
    runtime:{id:'self',onMessage:{addListener(fn) { receive=fn; }},
      sendMessage(message) {
        calls.push(message);
        return new Promise((resolve,reject)=>pending.push({resolve,reject}));
      }},
    storage:{local:{async get(keys) { readKeys=Array.from(keys);return {}; }},
      onChanged:{addListener(fn) { change=fn; }}}
  };
  const window = {};
  window.top=window;
  const document = {documentElement:{lang:'en',classList:{remove() {}}},
    addEventListener() {},removeEventListener() {},querySelector:()=>null,querySelectorAll:()=>[]};
  const env = vm.createContext({chrome,window,document,location:{hostname:'example.test',href:'local'},
    VocaLumeReaderI18n:{t:s=>s},addEventListener() {},removeEventListener() {},clearInterval,clearTimeout,setTimeout});
  vm.runInContext(helpers,env);
  vm.runInContext(content,env);
  await new Promise(resolve=>setImmediate(resolve));
  const api = env.__vocalumeReaderInternals;
  const select = ()=>api.translate('Today we visit the garden.',{priority:true,local:true,lang:'en',
    onPreview:value=>previews.push(value)});
  const signal = (sender={id:'self'})=>receive({type:'reader-translator-changed'},sender);
  const preview = (i,value)=>receive({type:'reader-preview',id:calls[i].previewId,value},{id:'self'});
  const done = (i,text)=>pending[i].resolve({ok:true,text});
  return {api,calls,pending,previews,change,select,signal,preview,done,readKeys};
}

for (const name of ['cloudTranslation','openrouterKey','nvidiaKey','draftTranslationEngine','desktop event']) {
  test('same selection coalesces until a translator change — '+name, async () => {
    const r = await reader();
    const a = r.select(), b = r.select();
    assert.equal(r.calls.length,1);
    r.done(0,'舊譯');
    assert.deepEqual(await Promise.all([a,b]),['舊譯','舊譯']);
    assert.equal(await r.select(),'舊譯');
    if (name==='desktop event') r.signal();
    else {
      assert.equal(r.readKeys.includes(name),false);
      r.change({get [name]() { assert.fail('provider setting was read'); }},'local');
      assert.equal(Object.hasOwn(r.api.settings,name),false);
    }
    assert.equal(r.calls.length,1,'no automatic replay');
    const fresh = r.select();
    assert.equal(r.calls.length,2);
    r.done(1,'新譯');
    assert.equal(await fresh,'新譯');
    assert.equal(r.calls[1].type,'reader-translate');
    assert.equal(Object.hasOwn(r.calls[1],name),false);
  });
}

test('changing provider stops an active page without replaying it or reading profile fields', async () => {
  const r = await reader();
  r.api.page.active=true;
  r.api.settings.autoSites['example.test']=true;
  r.change({cloudTranslation:{get newValue() { assert.fail('read provider profile'); }},
    languageSettings:{oldValue:{readTarget:'zh'},newValue:{readTarget:'ja'}}},'local');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(r.api.page.active,false);
  assert.equal(r.api.settings.target,'ja');
  assert.deepEqual(r.calls,[]);
});

// Hold only the lane probe. Exercise the storage listener and actual page
// intent/epoch checks together without waiting on real timers or opening a tab.
for (const interruption of ['none','restore','profile','navigation','power']) {
  test('target round trip during a page restart — '+interruption,async()=>{
    const probes=[], scans=[], noop=()=>{};
    let change;
    const page={active:true,route:'article',blocks:new Map(),run:1};
    const settings={target:'zh',autoSites:{},desktop:true};
    const env={
      page,settings,location:{href:'article'},initialChanges:null,extensionOn:true,epoch:1,
      chrome:{storage:{onChanged:{addListener:fn=>{change=fn;}}}},
      SETTING_KEYS:['languageSettings','writingStyle','translationEnabled'],
      applySettings(values) {
        if (values.languageSettings) settings.target=values.languageSettings.readTarget;
        if ('translationEnabled' in values) env.extensionOn=values.translationEnabled;
      },
      invalidateTranslations(){env.epoch++;},applySubtitleSettings:noop,
      top:true,ready:Promise.resolve(),askLanes:()=>new Promise(resolve=>probes.push(resolve)),
      restoreSelections:noop,removeSelectionUi:noop,closeBubble:noop,hidePill:noop,clearPage:noop,
      clearTimeout:noop,removeEventListener:noop,addEventListener:noop,queueGaps:noop,onPageScroll:noop,
      resetGaps:noop,setTimeout:()=>1,throttledPill:noop,T:{SLOW_ENGINE_MS:1000},
      scrollY:0,host:'example.test',splitMoves:null,queue:[],lanes:2,ui:null,
      document:{documentElement:{classList:{add:noop,remove:noop}},addEventListener:noop,
        removeEventListener:noop,visibilityState:'visible'},
      IntersectionObserver:class{},MutationObserver:class{observe(){}},updateBlocks:noop,
      setPageMode:noop,scanPage:()=>scans.push(settings.target),startVisible:noop
    };
    const stop=vm.runInNewContext(part('let pageIntent =','function readingRank(')+
      part('function stopPage(', '// ---------- selection')+
      part('chrome.storage.onChanged.addListener(', '  ready.then(() => {')+'stopPage',env);
    const next=target=>change({languageSettings:{
      oldValue:{readTarget:settings.target},newValue:{readTarget:target}}},'local');
    const settle=()=>new Promise(resolve=>setImmediate(resolve));
    next('ja');
    await settle();
    assert.equal(probes.length,1);
    assert.equal(page.active,false);
    if (interruption==='restore') stop(true);
    if (interruption==='profile') change({writingStyle:{newValue:'formal'}},'local');
    if (interruption==='navigation') env.location.href='elsewhere';
    if (interruption==='power') change({translationEnabled:{newValue:false}},'local');
    next('zh');
    await settle();
    for (const release of probes.reverse()) { release(); await settle(); }
    assert.deepEqual(scans,interruption==='none'?['zh']:[]);
    assert.equal(page.active,interruption==='none');
    assert.equal(page.run,interruption==='none'?2:1);
    assert.equal(page.settingsRestart,null);
  });
}

test('late previews, replies and port retries cannot cross a translator change', async () => {
  for (const retry of [false,true]) {
    const r = await reader();
    const old = r.select();
    r.preview(0,'before');
    r.signal();
    r.preview(0,'late');
    const fresh = r.select();
    r.preview(1,'now');
    assert.deepEqual(r.previews,['before','now']);
    r.done(1,'新譯');
    assert.equal(await fresh,'新譯');
    if (retry) r.pending[0].reject(new Error('port closed before a response'));
    else r.done(0,'過期');
    await assert.rejects(old,/cancelled/);
    assert.equal(await r.select(),'新譯');
    assert.equal(r.calls.length,2);
  }
});

test('unrelated changes and untrusted senders preserve the cache and legacy retry', async () => {
  const r = await reader();
  const task = r.select();
  r.change({cloudTranslation:{}},'sync');
  r.change({readerSelectionButton:{newValue:false}},'local');
  r.signal({id:'other'});
  r.signal({id:'self',tab:{id:1}});
  r.pending[0].reject(new Error('port closed before a response'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(r.calls[1].type,'translate');
  r.done(1,'保留');
  assert.equal(await task,'保留');
  assert.equal(await r.select(),'保留');
  assert.equal(r.calls.length,2);
});

test('desktop invalidation sends only the event name to each tab, tolerating missing readers', async () => {
  const sent = [];
  await notifyReaderTranslatorChanged({tabs:{
    query:async ()=>[{id:1,active:true},{id:2,active:false},{id:-1},{}],
    async sendMessage(...args) { sent.push(args); if (args[0]===1) throw new Error('no receiver'); }
  }});
  assert.deepEqual(sent,[[1,{type:'reader-translator-changed'}],[2,{type:'reader-translator-changed'}]]);
});
