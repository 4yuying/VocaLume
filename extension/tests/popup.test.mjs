import * as cloudApi from '../cloud-api.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {captureStatus} from '../capture-status.mjs';
import {translateUiText} from '../ui-language.mjs';

const html = fs.readFileSync(new URL('../popup.html', import.meta.url), 'utf8');
const source = fs.readFileSync(new URL('../popup.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, '');
const settle = () => new Promise(resolve => setImmediate(resolve));

test('model recovery, managed restrictions and disconnection have distinct localized notices', () => {
  const sources = [
      '所選語音模型缺檔或本機不支援。請在 App 模型庫安裝、重選或改回自動，再開始收音。',
      '管理設定指定的辨識引擎或模型不支援廣東話，請聯絡管理員。',
      '管理設定指定的語音模型缺檔或本機不支援，請聯絡管理員。',
      '桌面字幕連線已中斷，請重新開始'
  ];
  const messages = sources.map(source => ['zh-TW','zh-CN','en','ja','ko'].map(locale => translateUiText(source, locale)));
  for (const variants of messages) assert.equal(new Set(variants).size, 5);
  for (const notices of messages[0].map((_, i) => messages.map(row => row[i]))) {
    assert.equal(new Set(notices).size, sources.length);
    const admin = /管理員|管理员|administrator|管理者|관리자/;
    assert.doesNotMatch(notices[0], admin);
    assert.match(notices[1], admin);
    assert.match(notices[2], admin);
    assert.doesNotMatch(notices[3], admin);
  }
});

// Exercise the shipped controller against real markup IDs without requiring a browser in CI.
async function harness({saved = {}, url = 'https://www.youtube.com/watch?v=example', health = {running: false}, duringRead = {}, pending, shared, locks} = {}) {
  const elements = [], writes = [], requests = [], timers = [];
  const changes = new Set(), reads = [];
  const notify = update => {
    const delta = {};
    for (const [key,value] of Object.entries(update)) {
      delta[key] = {oldValue:state.saved[key],newValue:value};
      state.saved[key] = structuredClone(value);
    }
    for (const fn of changes) fn(delta,'local');
  };
  let changed=false;
  const state = {saved: {captionStyleV34: true, ...structuredClone(saved)}, health, focused: '', writeError: null, handler: null, url, permissionAllowed: true, permissions: []};
  if (shared) state.saved = shared;
  class Element {
    constructor(tag, attrs = {}) {
      this.tag = tag;
      this.attrs = attrs;
      this.id = attrs.id;
      this.dataset = Object.fromEntries(Object.entries(attrs).filter(([key]) => key.startsWith('data-')).map(([key, value]) => [key.slice(5), value]));
      this.value = attrs.value || '';
      this.checked = Object.hasOwn(attrs, 'checked');
      this.hidden = Object.hasOwn(attrs, 'hidden');
      this.disabled = Object.hasOwn(attrs, 'disabled');
      this.textContent = '';
      this.style = {};
      this.listeners = {};
      this.options = [];
    }
    add(option) { this.options.push(option); }
    addEventListener(event, fn) { (this.listeners[event] ||= []).push(fn); }
    dispatch(event, data = {}) { for (const fn of this.listeners[event] || []) fn({target: this, preventDefault() {}, ...data}); }
    setAttribute(name, value) { this.attrs[name] = value; }
    focus() { state.focused = this.id; }
    click() { if (!this.disabled) this.dispatch('click'); }
  }
  for (const [, tag, raw] of html.matchAll(/<(\w+)(\s[^>]*|)>/g)) {
    const attrs = {};
    for (const [, key, value] of raw.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) attrs[key] = value ?? '';
    elements.push(new Element(tag, attrs));
  }
  function matches(el, selector) {
    if (selector.startsWith('#')) return el.id === selector.slice(1);
    if (selector.startsWith('.')) return (el.attrs.class || '').split(' ').includes(selector.slice(1));
    const attr = selector.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
    if (attr) return Object.hasOwn(el.attrs, attr[1]) && (attr[2] === undefined || el.attrs[attr[1]] === attr[2]);
    return el.tag === selector;
  }
  const get = selector => { const el = elements.find(el => matches(el, selector)); assert.ok(el, `Missing element: ${selector}`); return el; };
  const context = {
    ...cloudApi, navigator: {locks},
    document: {documentElement: {lang: 'zh-TW'}, querySelector: get, querySelectorAll: selector => elements.filter(el => matches(el, selector)), createElement: tag => new Element(tag)},
    Option: class { constructor(label, value) { this.label = label; this.value = value; } },
    chrome: {
      permissions: {request: async value => {state.permissions.push(value); return state.permissionAllowed;}},
      storage: {onChanged:{addListener:fn=>changes.add(fn)}, local: {
        get: async keys => {
          const names = Array.isArray(keys) ? keys : [keys];
          reads.push(names);
          const saved = Object.fromEntries(names.filter(key=>key in state.saved).map(key=>[key,structuredClone(state.saved[key])]));
          if (pending && names.includes('extensionEnabled')) await pending;
          if (!changed && names.some(key=>key in duringRead)) { changed=true; notify(duringRead); }
          return saved;
        },
        set: values => {
          if (state.writeError) {
            const fail=Promise.reject(state.writeError);
            fail.catch(()=>{});
            return fail;
          }
          writes.push(structuredClone(values));Object.assign(state.saved, structuredClone(values));
          return Promise.resolve();
        },
      }},
      tabs: {query: async () => [{id: 42, url: state.url}]},
      runtime: {
        getManifest: () => ({version: 'test'}),
        sendMessage: (message, reply) => {
          requests.push(structuredClone(message));
          if (message.type === 'health' && state.healthError) return reply({ok: false, error: state.healthError});
          if (message.type === 'health') return reply({ok: true, text: state.health});
          if (state.handler) return state.handler(message, reply);
          reply({ok: true, text: message.type === 'recording-export' ? [] : ''});
        },
      },
    },
    captureStatus, translateUiText, URL, Blob, Date,
    setInterval: fn => timers.push(fn), setTimeout: () => {},
  };
  vm.runInNewContext(fs.readFileSync(new URL('../caption-fonts.js', import.meta.url), 'utf8'), context);
  vm.runInNewContext(source, context);
  await settle();
  return {
    get, state, writes, requests, reads, notify,
    navigator: context.navigator, chrome: context.chrome,
    click: async selector => { get(selector).click(); await settle(); },
    change: async (id, value, event = 'change') => {
      const el = get('#' + id);
      if (typeof value === 'boolean') el.checked = value; else el.value = String(value);
      el.dispatch(event);
      await settle();
    },
    poll: async () => { for (const fn of timers) fn(); await settle(); },
  };
}

for (const key of ['translationEnabled','extensionEnabled']) test('a newer '+key+' stop during popup startup prevents desktop preparation',async()=>{
 const h=await harness({saved:{extensionEnabled:true,translationEnabled:true,speechMode:'desktop'},duringRead:{[key]:false}});
 assert.equal(h.get('#'+key).checked,false);
 assert.equal(h.requests.some(m=>m.type==='prepare-text'),false);
});

for (const fail of [true,false]) test('the master switch waits for its stored state, read error='+fail,async()=>{
 let done;
 const pending=new Promise((resolve,reject)=>{done=fail?()=>reject(new Error('offline')):resolve;});
 const h=await harness({saved:{extensionEnabled:false,speechMode:'desktop'},pending});
 assert.equal(h.get('#extensionEnabled').disabled,true);
 assert.equal(h.get('#translationEnabled').disabled,true);
 h.state.writeError=new Error('quota');
 await h.change('extensionEnabled',false);
 done();await settle();
 assert.equal(h.get('#extensionEnabled').disabled,fail);
 if (!fail) assert.equal(h.get('#extensionEnabled').checked,false);
 assert.ok(!h.requests.some(m=>m.type==='prepare-text'));
});

test('independent popup edits merge even before cross-window change notifications arrive',async()=>{
 let tail=Promise.resolve();
 const locks={request:(key,fn)=>{assert.ok(key);return tail=tail.then(fn,fn);}};
 const shared={captionStyleV34:true,subtitleSettings:{fontSize:19,chineseColor:'#000000',futureField:'keep'}};
 const a=await harness({shared,locks}),b=await harness({shared,locks});
 await Promise.all([a.change('chineseColor','#abcdef','input'),b.change('fontSize',28,'input')]);
 await Promise.all([a.change('showOutline',false,'input'),b.change('backgroundOpacity',0,'input')]);
 const s=shared.subtitleSettings;
 assert.equal(s.chineseColor,'#abcdef');assert.equal(s.fontSize,28);
 assert.equal(s.showOutline,false);assert.equal(s.backgroundOpacity,0);assert.equal(s.futureField,'keep');
 const fresh=await harness({saved:shared});
 assert.equal(fresh.get('#previewZh').style.color,'#abcdef');
 assert.equal(fresh.get('#showOutline').checked,false);
 assert.equal(Number(fresh.get('#backgroundOpacity').value),0);
});

test('a second popup sees live caption edits, including zero values and cleared preferences',async()=>{
 const h=await harness();
 h.notify({subtitleSettings:{chineseColor:'#afdefe',backgroundOpacity:0,showOutline:false,fontSize:31}});
 assert.equal(h.get('#previewZh').style.color,'#afdefe');
 assert.equal(Number(h.get('#backgroundOpacity').value),0);
 assert.equal(h.get('#showOutline').checked,false);
 h.notify({subtitleSettings:undefined});
 assert.equal(Number(h.get('#fontSize').value),22);
 assert.equal(h.writes.length,0);
});

test('master off blocks keyboard access and pending starts but still permits Stop', async () => {
  const h = await harness({saved: {popupPanel: 'speech', extensionEnabled: false}});
  for (const id of ['.task-tabs', '#panel-text', '#panel-speech', '#panel-settings']) assert.equal(h.get(id).inert, true);
  assert.equal(h.get('#start').disabled, true);
  h.get('#start').dispatch('click');
  await settle();
  assert.equal(h.requests.some(m => m.type === 'subtitle-control'), false);
  h.notify({extensionEnabled: true});
  assert.equal(h.get('#panel-speech').inert, false);
  assert.equal(h.get('#start').disabled, false);
  h.state.health = {running: true};
  await h.poll();
  h.notify({extensionEnabled: false});
  assert.equal(h.get('#stop').disabled, false);
  await h.click('#stop');
  assert.deepEqual(h.requests.filter(m => m.type === 'subtitle-control').map(m => m.action), ['stop']);
});

test('a popup storage error restores the extension switch and keeps the independent translation state',async()=>{
 const h=await harness({saved:{extensionEnabled:true,translationEnabled:true}});
 h.state.writeError=new Error('quota');
 await h.change('extensionEnabled',false);
 assert.equal(h.get('#extensionEnabled').checked,true);
 assert.equal(h.get('#extensionEnabled').disabled,false);
 assert.equal(h.get('#translationEnabled').disabled,false);
 h.state.writeError=null;
 await h.change('extensionEnabled',false);
 assert.equal(h.get('#extensionEnabled').checked,false);
 assert.equal(h.get('#translationEnabled').disabled,true);
 assert.equal(h.state.saved.translationEnabled,true);
 await h.change('extensionEnabled',true);
 assert.equal(h.get('#translationEnabled').disabled,false);
});

test('a newer caption style and chat color take precedence over an old initial popup snapshot',async()=>{
 const h=await harness({saved:{subtitleSettings:{fontSize:18},captionStyleV34:false,chatTranslationColor:'#111111'},
  duringRead:{captionStyleV34:true,subtitleSettings:{fontSize:26},chatTranslationColor:'#123456'}});
 assert.equal(Number(h.get('#fontSize').value),26);
 assert.equal(h.get('#chatTranslationColor').value,'#123456');
 assert.equal(h.state.saved.subtitleSettings.fontSize,26);
 assert.equal(h.writes.length,0);
});

test('power, subtitle style and the engine preference use one startup snapshot without API credentials',async()=>{
 const h=await harness({saved:{speechMode:'desktop'}});
 const snapshots=h.reads.filter(names=>names.some(k=>['translationEnabled','extensionEnabled','subtitleSettings'].includes(k)));
 assert.equal(snapshots.length,1);
 for(const key of ['speechMode','translationEnabled','extensionEnabled','subtitleSettings'])assert.ok(snapshots[0].includes(key));
 assert.ok(!snapshots[0].some(k=>/apiKey|nvidiaKey|openrouterKey|cloudTranslation/i.test(k)));
 assert.equal(h.requests.filter(r=>r.type==='prepare-text').length,1);
});

test('new popup keeps opt-in off, all languages, saved captions and engine settings', async () => {
  const saved = {websiteTextEnabled: true, speechMode: 'desktop', writingStyle: 'polite', subtitleSettings: {showOutline: false, outlineWidth: 0, backgroundColor: '#aabbcc', backgroundOpacity: 40}, languageSettings: {readSource: 'ko', readTarget: 'ja'}};
  const h = await harness({saved});
  assert.equal(h.get('#controls').disabled, false);
  assert.equal(h.get('#websiteText').checked, false);
  assert.equal(h.get('#readSource').options.length, 14);
  assert.equal(h.get('#readSource').value, 'ko');
  assert.equal(h.get('#typeSource').value, 'ja');
  assert.equal(h.get('#typeTarget').value, 'ko');
  assert.equal(h.get('#engineMode').value, 'desktop');
  assert.equal(h.get('#writingStyle').value, 'polite');
  assert.equal(h.get('#showOutline').checked, false);
  assert.equal(h.get('#hideOnHover').checked, false);
  assert.equal(h.get('#captionPreview').style.textShadow, 'none');
  assert.match(h.get('#captionPreview').style.backgroundColor, /^#aabbcc/);
  assert.equal(h.writes.length, 0, 'opening the redesigned popup must not rewrite existing settings');
});

test('caption hover hiding defaults off, persists as a boolean, and resets with appearance', async () => {
  const popup = await harness();
  assert.equal(popup.get('#hideOnHover').checked, false);
  await popup.change('hideOnHover', true, 'input');
  assert.equal(popup.state.saved.subtitleSettings.hideOnHover, true);
  const reopened = await harness({saved: popup.state.saved});
  assert.equal(reopened.get('#hideOnHover').checked, true);
  await reopened.click('#reset');
  assert.equal(reopened.get('#hideOnHover').checked, false);
  assert.equal(reopened.state.saved.subtitleSettings.hideOnHover, false);
});

test('the caption hover option persists as a boolean and resets to off', async () => {
  const h = await harness({ saved: { subtitleSettings: { hideOnHover: true, captionMode: 'record' } } });
  assert.equal(h.get('#hideOnHover').checked, true);
  await h.change('hideOnHover', false, 'input');
  assert.equal(h.writes.at(-1).subtitleSettings.hideOnHover, false);
  await h.change('hideOnHover', true, 'input');
  assert.equal(h.writes.at(-1).subtitleSettings.hideOnHover, true);
  await h.click('#reset');
  assert.equal(h.get('#hideOnHover').checked, false);
  assert.equal(h.writes.at(-1).subtitleSettings.captionMode, 'record');
});

test('diagnostics distinguish missing timing data from a real zero and label the queue interval', async () => {
 const empty=await harness();
 assert.match(empty.get('#diagnostics').textContent,/最近翻譯：尚無資料/);
 assert.match(empty.get('#diagnostics').textContent,/片段結束到最近譯文：尚無資料/);
 const measured=await harness({health:{running:false,diagnostics:{decodeMs:0,translationMs:37,chineseLagMs:1600,metrics:{queueMs:{p50:20,p95:40}}}}});
 const text=measured.get('#diagnostics').textContent;
 assert.match(text,/單段處理（依模式可能不含譯文）：0 ms/);
 assert.match(text,/最近翻譯：37 ms/);
 assert.match(text,/片段結束到最近譯文：1600 ms/);
 assert.match(text,/片段結束至開始處理 P50\/P95：20 \/ 40 ms/);
});

test('#75 diagnostics retain the CPU label without inventing a preview interval',async()=>{
 const h=await harness({health:{running:true,modelStatus:'已辨識語音',diagnostics:{
  ready:true,model:'whisper-base',dtype:'fp32',cpu:true,cadenceMs:null,probability:.9
 }}});
 assert.match(h.get('#status').textContent,/偵測到人聲/);
 assert.match(h.get('#diagnostics').textContent,/whisper-base fp32 \(CPU\)/);
 assert.match(h.get('#diagnostics').textContent,/暫停草稿/);
 assert.doesNotMatch(h.get('#diagnostics').textContent,/草稿間隔/);
 h.state.health={running:true,diagnostics:{ready:true,model:'whisper-small',dtype:'fp32',cadenceMs:600}};
 await h.poll();
 assert.doesNotMatch(h.get('#diagnostics').textContent,/CPU/);
 assert.match(h.get('#diagnostics').textContent,/草稿間隔 600 ms/);
});

test('task navigation remembers the page without enabling translation or capture', async () => {
  const h = await harness();
  await h.click('#tab-speech');
  assert.equal(h.get('#panel-text').hidden, true);
  assert.equal(h.get('#panel-speech').hidden, false);
  assert.equal(h.get('#textControls').hidden, true);
  assert.equal(h.get('#tab-speech').attrs['aria-selected'], 'true');
  assert.equal(h.state.saved.popupPanel, 'speech');
  assert.equal(h.requests.some(r => r.type === 'subtitle-control'), false);
  assert.equal(h.get('#websiteText').checked, false);
  const reopened = await harness({saved: h.state.saved});
  assert.equal(reopened.get('#panel-speech').hidden, false);
  await reopened.click('#openAppearance');
  assert.equal(reopened.get('#panel-settings').hidden, false);
  assert.equal(reopened.get('#speechDock').hidden, true);
});

test('speech tone saves independently, survives reopening and requires desktop speech mode', async () => {
  const h = await harness({saved: {speechMode: 'desktop'}});
  assert.equal(h.get('#speechToneMode').disabled, false);
  assert.equal(h.get('#speechToneMode').value, 'off');
  await h.change('speechToneMode', 'ww', 'input');
  assert.equal(h.state.saved.subtitleSettings.speechToneMode, 'ww');
  assert.equal(h.requests.some(r => r.type === 'subtitle-control'), false);
  assert.equal(h.get('#websiteText').checked, false);
  const reopened = await harness({saved: h.state.saved});
  assert.equal(reopened.get('#speechToneMode').value, 'ww');
  await reopened.change('engineMode', 'browser');
  assert.equal(reopened.get('#speechToneMode').disabled, true);
  assert.equal(reopened.get('#speechToneMode').value, 'ww');
});

test('tabs support arrows, Home and End with a single keyboard tab stop', async () => {
  const h = await harness();
  h.get('#tab-text').dispatch('keydown', {key: 'ArrowRight'});
  assert.equal(h.state.focused, 'tab-speech');
  assert.equal(h.get('#tab-text').tabIndex, -1);
  h.get('#tab-speech').dispatch('keydown', {key: 'End'});
  assert.equal(h.state.focused, 'tab-settings');
  h.get('#tab-settings').dispatch('keydown', {key: 'Home'});
  assert.equal(h.state.focused, 'tab-text');
});

test('swap reading languages reverses synchronized writing; unsync allows an independent pair', async () => {
  const h = await harness();
  await h.click('[data-swap="read"]');
  assert.equal(h.state.saved.languageSettings.readSource, 'zh');
  assert.equal(h.state.saved.languageSettings.typeSource, 'ja');
  assert.equal(h.get('[data-swap="type"]').disabled, true);
  await h.change('syncTextLanguages', false);
  await h.change('typeSource', 'en');
  await h.change('typeTarget', 'ko');
  assert.equal(h.state.saved.languageSettings.typeSource, 'en');
  assert.equal(h.state.saved.languageSettings.typeTarget, 'ko');
  assert.equal(h.state.saved.languageSettings.readTarget, 'ja');
  assert.equal(h.get('#writingOptions').hidden, true);
});

test('equal language directions show a visible error instead of silently persisting an invalid pair', async () => {
  const h = await harness();
  await h.change('readSource', 'zh');
  assert.equal(h.state.saved.languageSettings, undefined);
  assert.equal(h.get('#readSource').attrs['aria-invalid'], 'true');
  assert.match(h.get('#languageStatus').textContent, /尚未儲存/);
  await h.change('readTarget', 'en');
  assert.equal(h.get('#readSource').attrs['aria-invalid'], 'false');
  assert.equal(h.state.saved.languageSettings.readTarget, 'en');
});

test('dedicated sites use one explicit master switch; opting out does not stop audio', async () => {
  const h = await harness({health: {running: true}});
  assert.equal(h.get('#currentSiteControl').hidden, true);
  await h.change('websiteText', true);
  assert.equal(h.state.saved.websiteTextOptInEnabled, true);
  await h.change('websiteText', false);
  assert.equal(h.state.saved.websiteTextOptInEnabled, false);
  assert.equal(h.requests.some(r => r.type === 'subtitle-control'), false);
  assert.equal(h.get('#streamerChatMode').disabled, true);
});

test('generic site access is separate and a failed save restores its visible switch', async () => {
  const h = await harness({url: 'https://example.org/page', saved: {genericSiteAccess: {'other.org': true}}});
  assert.equal(h.get('#currentSiteControl').hidden, false);
  await h.change('currentSiteTranslation', true);
  assert.deepEqual(h.state.saved.genericSiteAccess, {'other.org': true, 'example.org': true});
  h.state.writeError = new Error('storage unavailable');
  await h.change('currentSiteTranslation', false);
  assert.equal(h.get('#currentSiteTranslation').checked, true);
  await h.change('websiteText', true);
  assert.equal(h.get('#websiteText').checked, false);
  assert.match(h.get('#languageStatus').textContent, /storage unavailable/);
});

test('browser speech profile waits for storage, rolls back a failed write and survives reopening', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const locks = {request: (_key, write) => gate.then(write)};
  const h = await harness({saved: {speechMode: 'browser', browserSpeechProfile: 'default'}, locks});
  h.state.writeError = new Error('storage unavailable');
  await h.change('browserSpeechProfile', 'small-fp16');
  assert.equal(h.get('#start').disabled, true);
  await h.click('#start');
  assert.ok(!h.requests.some(m => m.type === 'subtitle-control'));
  release();
  await settle();
  assert.equal(h.state.saved.browserSpeechProfile, 'default');
  assert.equal(h.get('#browserSpeechProfile').value, 'default');
  assert.match(h.get('#languageStatus').textContent, /storage unavailable/);
  assert.equal(h.get('#start').disabled, false);
  h.state.writeError = null;
  await h.change('browserSpeechProfile', 'small-fp16');
  assert.equal(h.get('#languageStatus').textContent, '已儲存 Whisper 辨識設定，下次使用時套用');
  const reopened = await harness({saved: h.state.saved});
  assert.equal(reopened.get('#browserSpeechProfile').value, 'small-fp16');
  reopened.notify({browserSpeechProfile: 'default'});
  assert.equal(reopened.get('#browserSpeechProfile').value, 'default');
});

test('start failure leaves an actionable error and permits retry; a pending request cannot be started twice', async () => {
  const h = await harness({saved: {speechMode: 'desktop'}});
  h.state.handler = (_, reply) => reply({ok: false, error: 'Native host has exited.'});
  await h.click('#start');
  assert.equal(h.get('#start').disabled, false);
  assert.match(h.get('#status').textContent, /Native host/);
  await h.poll();
  assert.match(h.get('#status').textContent, /Native host/, 'polling must not erase the action failure');
  let finish;
  h.state.handler = (_, reply) => { finish = reply; };
  await h.click('#start');
  assert.equal(h.get('#start').disabled, true);
  h.state.health = {running: false, controlBusy: true, controlAction: 'start', modelStatus: '正在載入桌面模型'};
  await h.poll();
  assert.match(h.get('#status').textContent, /正在載入桌面模型/);
  await h.click('#start');
  assert.equal(h.requests.filter(r => r.type === 'subtitle-control').length, 2);
  h.state.health = {running: true};
  finish({ok: true, text: ''});
  await settle();
  assert.equal(h.get('#stop').hidden, false);
  assert.equal(h.get('#stop').disabled, false);
});

test('a model path from a rejected caption start is not shown in the popup', async () => {
  const h = await harness({health: {running: false, lastError: "open '/synthetic/private/model'"}});
  assert.match(h.get('#status').textContent, /語音模型發生錯誤/);
  assert.doesNotMatch(h.get('#status').textContent, /synthetic/);
});

test('stop failures remain retryable; draining captions block a new capture', async () => {
  const h = await harness({health: {running: true}});
  h.state.handler = (_, reply) => reply({ok: false, error: 'temporary disconnect'});
  await h.click('#stop');
  assert.equal(h.get('#stop').disabled, false);
  assert.match(h.get('#status').textContent, /temporary disconnect/);
  h.state.handler = (_, reply) => { h.state.health = {running: false, draining: true, diagnostics: {queueDepth: 2}}; reply({ok: true}); };
  await h.click('#stop');
  assert.equal(h.get('#start').disabled, true);
  assert.match(h.get('#status').textContent, /完成剩餘字幕/);
  h.state.health = {running: false, draining: false};
  await h.poll();
  assert.equal(h.get('#start').disabled, false);
});

test('internal browser pages explain why capture is unavailable and never request capture', async () => {
  const h = await harness({url: 'opera://extensions'});
  assert.equal(h.get('#start').disabled, true);
  assert.equal(h.get('#currentSiteControl').hidden, true);
  assert.match(h.get('#status').textContent, /影片或直播分頁/);
  await h.click('#start');
  assert.equal(h.requests.some(r => r.type === 'subtitle-control'), false);
});

test('zero outline and the outline switch leave caption background unchanged', async () => {
  const h = await harness({saved: {subtitleSettings: {backgroundColor: '#cc3344', backgroundOpacity: 55}}});
  await h.change('outlineWidth', 0, 'input');
  assert.equal(h.get('#captionPreview').style.textShadow, 'none');
  assert.equal(h.state.saved.subtitleSettings.backgroundOpacity, 55);
  await h.change('showOutline', false, 'input');
  assert.equal(h.get('#outlineWidth').disabled, true);
  assert.equal(h.state.saved.subtitleSettings.backgroundColor, '#cc3344');
});

test('failed appearance writes restore the saved controls and preview', async () => {
  const h = await harness({saved: {subtitleSettings: {fontSize: 19, chineseColor: '#fedcba', backgroundOpacity: 0}}});
  await h.change('sourceFont', 'serif', 'input');
  h.state.writeError = new Error('quota');
  await h.click('#reset');
  assert.equal(h.get('#captionPreview').style.fontSize, '19px');
  assert.equal(h.get('#previewZh').style.color, '#fedcba');
  assert.equal(Number(h.get('#backgroundOpacity').value), 0);
  assert.equal(h.get('#sourceFont').value, 'serif');
  assert.match(h.get('#previewJa').style.fontFamily, /Mincho/);
  assert.equal(h.get('footer').dataset.state, 'error');
});

test('caption mode waits for a saved selection and explains a running session mismatch', async () => {
  let release;
  const locks = {request: (_, edit) => new Promise(resolve => { release = () => resolve(edit()); })};
  const h = await harness({locks, saved: {subtitleSettings: {captionMode: 'unknown'}}});
  assert.equal(h.get('#captionMode').value, 'realtime');
  await h.change('captionMode', 'record', 'input');
  assert.equal(h.get('#start').disabled, true);
  h.get('#start').dispatch('click');
  await settle();
  assert.ok(!h.requests.some(m => m.type === 'subtitle-control'));
  release();
  await settle();
  assert.equal(h.get('#start').disabled, false);
  const next = await harness({saved: h.state.saved, health: {running: true, captionMode: 'realtime'}});
  assert.equal(next.get('#captionMode').value, 'record');
  assert.equal(next.get('#captionMode').attrs['aria-describedby'], 'captionModeHint');
  assert.equal(next.get('#captionModeHint').hidden, false);
  const hint = next.get('#captionModeHint').textContent;
  assert.equal(new Set(['zh-TW','zh-CN','en','ja','ko'].map(locale => translateUiText(hint, locale))).size, 5);
  next.state.health.captionMode = 'record';
  await next.poll();
  assert.equal(next.get('#captionModeHint').hidden, true);
  assert.equal(next.get('#captionModeHint').textContent, '');
  next.state.writeError = new Error('quota');
  await next.change('captionMode', 'realtime', 'input');
  assert.equal(next.get('#captionMode').value, 'record');
  assert.equal(next.get('#captionModeHint').hidden, true);
});

test('caption hold is available in both modes and appearance reset preserves timing and tone', async () => {
  const h = await harness({saved: {speechMode: 'desktop', subtitleSettings: {holdSeconds: 5, captionMode: 'record', speechToneMode: 'ww', fontSize: 36}}});
  assert.equal(h.get('#holdSeconds').disabled, false);
  await h.click('#reset');
  assert.equal(h.state.saved.subtitleSettings.fontSize, 22);
  assert.equal(h.state.saved.subtitleSettings.captionMode, 'record');
  assert.equal(h.state.saved.subtitleSettings.speechToneMode, 'ww');
  assert.equal(h.state.saved.subtitleSettings.holdSeconds, 5);
  await h.change('captionMode', 'realtime', 'input');
  assert.equal(h.get('#holdSeconds').disabled, false);
  assert.equal(h.get('#holdSeconds').value, 5);
});

test('API selector preserves existing keys, keeps providers separate and masks saved values', async () => {
  const h = await harness({saved: {nvidiaKey: 'test-existing-secret'}});
  assert.equal(h.get('#apiProvider').value, 'auto');
  assert.equal(h.get('#apiProvider').options.length, 7);
  assert.equal(h.writes.length, 0);
  await h.change('apiProvider', 'nvidia');
  assert.equal(h.get('#apiKey').value, '');
  assert.match(h.get('#apiKey').placeholder, /已儲存/);
  await h.click('#saveTranslation');
  assert.equal(h.state.saved.cloudTranslation.profiles.nvidia.apiKey, 'test-existing-secret');
  assert.equal(h.get('#apiKey').value, '');
  assert.equal(h.get('#testTranslation').disabled, false);
  await h.change('apiProvider', 'openai');
  assert.equal(h.get('#apiKey').value, '');
  assert.equal(h.get('#apiKey').placeholder, '尚未設定');
  assert.equal(h.get('#testTranslation').disabled, true);
  assert.equal(h.state.saved.cloudTranslation.provider, 'nvidia', 'selection is not applied until saved');
  await h.change('apiKey', 'new-provider-key', 'input');
  await h.change('apiProvider', 'gemini');
  assert.equal(h.get('#apiKey').value, '', 'typed secrets must not cross providers');
  await h.change('apiProvider', 'openai');
  assert.equal(h.get('#apiKey').value, 'new-provider-key', 'unsaved values remain only in their own form');
});

test('API validation and denied permission do not overwrite a working provider', async () => {
  const h = await harness();
  await h.change('apiProvider', 'custom');
  await h.change('apiBaseUrl', 'http://untrusted.example/v1', 'input');
  await h.click('#saveTranslation');
  assert.match(h.get('#translationStatus').textContent, /HTTPS/);
  assert.equal(h.writes.length, 0);
  await h.change('apiBaseUrl', 'https://provider.example/v1', 'input');
  await h.change('apiModel', 'my-model', 'input');
  await h.change('apiKey', 'test-key', 'input');
  h.state.permissionAllowed = false;
  await h.click('#saveTranslation');
  assert.match(h.get('#translationStatus').textContent, /未變更/);
  assert.equal(h.writes.length, 0);
  h.state.permissionAllowed = true;
  await h.click('#saveTranslation');
  assert.equal(h.state.saved.cloudTranslation.provider, 'custom');
  assert.equal(h.state.saved.cloudTranslation.profiles.custom.model, 'my-model');
  assert.equal(h.state.permissions.at(-1).origins[0], 'https://provider.example/*');
  assert.equal(h.get('#apiKey').value, '');
  await h.change('apiBaseUrl', 'https://elsewhere.example/v1', 'input');
  await h.click('#saveTranslation');
  assert.match(h.get('#translationStatus').textContent, /重新輸入金鑰/);
  assert.equal(h.state.saved.cloudTranslation.profiles.custom.baseUrl, 'https://provider.example/v1');
});

test('API clear and connection test are explicit and never translate page contents', async () => {
  const h = await harness({saved: {nvidiaKey: 'old-secret'}});
  await h.change('apiProvider', 'nvidia');
  await h.click('#saveTranslation');
  h.state.handler = (message, reply) => reply({ok:true,text:{provider:'NVIDIA',translated:'今天是開心的一天。'}});
  await h.click('#testTranslation');
  assert.match(h.get('#translationStatus').textContent, /連線成功/);
  const request = h.requests.find(r => r.type === 'translation-provider-test');
  assert.deepEqual(request, {type:'translation-provider-test'});
  await h.change('apiClearKey', true, 'input');
  await h.click('#saveTranslation');
  assert.equal(h.state.saved.nvidiaKey, '');
  assert.equal(h.state.saved.cloudTranslation.profiles.nvidia.apiKey, '');
  assert.equal(h.get('#apiKey').placeholder, '尚未設定');
});

test('empty transcripts give next-step guidance instead of downloading an empty file', async () => {
  const h = await harness();
  await h.click('#exportRecording');
  assert.match(h.get('#recordingFeedback').textContent, /還沒有字幕記錄/);
  assert.equal(h.get('#retryRecording').disabled, true);
});

test('every form label targets an existing control and tab relations are unique', () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, id] of html.matchAll(/\b(?:for|aria-controls|aria-labelledby)="([^"]+)"/g)) assert.ok(ids.includes(id), id);
  assert.equal([...html.matchAll(/role="tab"/g)].length, 3);
  assert.equal([...html.matchAll(/role="tabpanel"/g)].length, 3);
});


test('legacy reading and writing tabs open the combined text page without rewriting preferences', async () => {
  for (const popupPanel of ['read', 'write']) {
    const h = await harness({saved: {popupPanel}});
    assert.equal(h.get('#panel-text').hidden, false);
    assert.equal(h.writes.length, 0);
    assert.equal(h.get('#typingLanguages').hidden, true);
    assert.match(h.get('#syncSummary').textContent, /繁體中文 → 日文/);
    await h.change('syncTextLanguages', false);
    assert.equal(h.get('#typingLanguages').hidden, false);
    assert.equal(h.get('#typeSource').disabled, false);
    await h.change('typeSource', 'en');
    const reopened = await harness({saved: h.state.saved});
    assert.equal(reopened.get('#typingLanguages').hidden, false);
    assert.equal(reopened.get('#typeSource').value, 'en');
  }
});

test('active speech controls stay reachable when navigating to text or appearance', async () => {
  const h = await harness({health: {running: true}});
  assert.equal(h.get('#speechDock').hidden, false);
  assert.equal(h.get('#stop').hidden, false);
  assert.equal(h.get('#start').hidden, true);
  await h.click('#tab-settings');
  assert.equal(h.get('#speechDock').hidden, false);
  await h.click('#tab-text');
  assert.equal(h.get('#speechDock').hidden, false);
  assert.equal(h.requests.some(r => r.type === 'subtitle-control'), false);
  h.state.handler = (_, reply) => { h.state.health = {running: false}; reply({ok: true}); };
  await h.click('#stop');
  assert.equal(h.requests.filter(r => r.type === 'subtitle-control').length, 1);
  assert.equal(h.get('#speechDock').hidden, true);
  await h.click('#tab-speech');
  assert.equal(h.get('#speechDock').hidden, false);
  assert.equal(h.get('#start').disabled, false);
});

test('a missing Linux desktop host keeps the original error and offers only usable alternatives', async () => {
  const h = await harness({saved: {speechMode: 'desktop', extensionEnabled: true}});
  h.navigator.userAgentData = {platform: 'Linux'};
  const missing = 'Specified native messaging host not found.';
  h.state.handler = (_, reply) => reply({ok: false, error: missing});
  const before = h.requests.length;
  await h.click('#desktopSettings');
  assert.deepEqual(h.requests.slice(before), [{type: 'desktop-settings'}]);
  const standalone = h.get('#status').textContent;
  assert.equal(standalone, '提示：' + missing + ' 請單獨使用桌面 App。');
  h.chrome.offscreen = {hasDocument: assert.fail};
  h.chrome.tabCapture = {getMediaStreamId: assert.fail};
  await h.click('#start');
  const both = h.get('#status').textContent;
  assert.ok(both.startsWith('提示：' + missing));
  assert.match(both, /單獨使用桌面 App.*瀏覽器模式.*文字翻譯需要網路/);
  for (const message of [standalone, both]) {
    const translations = ['zh-TW','zh-CN','en','ja','ko'].map(locale => translateUiText(message.slice(3), locale));
    assert.equal(new Set(translations).size, 5);
    assert.ok(translations.every(value => value.startsWith(missing)));
  }
  h.get('#speechSource').value = 'yue';
  await h.poll();
  assert.equal(h.get('#status').textContent, standalone);
  h.state.handler = (_, reply) => reply({ok: true, text: {opened: true}});
  await h.click('#desktopSettings');
  assert.doesNotMatch(h.get('#status').textContent, /單獨使用/);
  assert.equal(h.get('#engineMode').value, 'desktop');
  assert.equal(h.writes.length, 0);
  assert.equal(h.state.permissions.length, 0);
});

test('only an explicit missing companion on desktop Linux gets guidance', async () => {
  const missing = 'No such native application org.jtl.companion';
  const h = await harness({saved: {speechMode: 'desktop'}, health: {running: false, lastError: missing}});
  h.navigator.platform = 'Linux x86_64';
  await h.poll();
  assert.equal(h.get('#status').textContent, '提示：' + missing);
  for (const error of ['Native host has exited.', 'Access to specified native messaging host is forbidden.',
    'No such native application org.jtl.ui_language', 'settings timed out', 'Desktop companion disconnected']) {
    h.state.handler = (_, reply) => reply({ok: false, error});
    await h.click('#desktopSettings');
    assert.equal(h.get('#status').textContent, '提示：' + error);
  }
  h.state.handler = (_, reply) => reply({ok: false, error: missing});
  await h.click('#desktopSettings');
  assert.match(h.get('#status').textContent, /單獨使用/);
  for (const [platform, userAgent] of [['MacIntel',''], ['Win32',''], ['Linux x86_64','CrOS'], ['Linux armv8l','Android']]) {
    Object.assign(h.navigator, {platform, userAgent});
    await h.click('#desktopSettings');
    assert.equal(h.get('#status').textContent, '提示：' + missing);
  }
  Object.assign(h.navigator, {platform: 'Linux x86_64', userAgent: ''});
  h.get('#engineMode').value = 'browser';
  await h.poll();
  assert.equal(h.get('#status').textContent, '提示：' + missing);
});

test('desktop model help is visible before advanced controls and only opens settings', async () => {
  const button = html.match(/<button id="desktopSettings"[^>]*>([^<]+)<\/button>/);
  assert.ok(button && button.index > html.indexOf('id="panel-speech"') && button.index < html.indexOf('id="engineOptions"'));
  const labels = ['zh-TW','zh-CN','en','ja','ko'].map(locale => translateUiText(button[1], locale));
  assert.equal(new Set(labels).size, 5);
  const h = await harness({saved: {speechMode: 'desktop', extensionEnabled: true}});
  assert.equal(h.get('#desktopSettings').hidden, false);
  const before = h.requests.length;
  await h.click('#desktopSettings');
  assert.deepEqual(h.requests.slice(before), [{type: 'desktop-settings'}]);
  assert.equal(h.writes.length, 0);
  const browser = await harness({saved: {speechMode: 'browser', extensionEnabled: true}});
  assert.equal(browser.get('#desktopSettings').hidden, true);
});

test('only an enabled desktop popup asks to warm the installed local model', async () => {
  for (const [speechMode, extensionEnabled] of [['desktop',true],['desktop',false],['browser',true]]) {
    const h = await harness({saved:{speechMode,extensionEnabled}});
    assert.equal(h.requests.some(m => m.type === 'prepare-text'), extensionEnabled && speechMode === 'desktop');
  }
});

test('translation switch persists independently, reflects desktop pause and recovers from a failed write',async()=>{
 const h=await harness({saved:{readerAutoSites:{example:true},speechMode:'desktop'}});
 assert.equal(h.get('#translationEnabled').checked,true);
 h.state.writeError=new Error('quota');
 await h.change('translationEnabled',false);
 assert.equal(h.get('#translationEnabled').checked,true);
 assert.equal(h.get('#previewZh').hidden,false);
 assert.equal(h.get('#translationEnabled').disabled,false);
 h.state.writeError=null;
 await h.change('translationEnabled',false);
 assert.equal(h.state.saved.translationEnabled,false);
 assert.ok(h.get('#readerPage').inert);
 assert.equal(h.state.saved.readerAutoSites.example,true);
 const fresh=await harness({saved:h.state.saved});
 assert.equal(fresh.get('#translationEnabled').checked,false);
 assert.equal(fresh.get('#previewZh').hidden,true);
 assert.equal(fresh.get('#previewJa').hidden,false);
 assert.equal(fresh.get('#extensionEnabled').checked,true);
 assert.ok(!fresh.requests.some(r=>r.type==='prepare-text'));
 await fresh.change('translationEnabled',true);
 assert.equal(fresh.get('#previewZh').hidden,false);
 fresh.state.health.desktopPaused=true;
 await fresh.poll();assert.equal(fresh.get('#translationNote').hidden,false);
 fresh.state.health.desktopPaused=false;
 await fresh.poll();assert.equal(fresh.get('#translationNote').hidden,true);
});

test('a hidden translation description never announces a conflicting desktop action', async () => {
  const h = await harness({saved: {speechMode: 'desktop', popupPanel: 'speech'}});
  const note = h.get('#translationNote');
  assert.equal(note.textContent, '');
  h.state.health.desktopPaused = true;
  await h.poll();
  assert.match(note.textContent, /桌面 App/);
  h.notify({extensionEnabled: false});
  assert.equal(h.get('#powerOffNote').hidden, false);
  assert.equal(note.textContent, '');
  h.notify({extensionEnabled: true, translationEnabled: false});
  assert.match(note.textContent, /翻譯已暫停/);
  h.notify({translationEnabled: true});
  h.state.healthError = 'offline';
  await h.poll();
  assert.equal(note.textContent, '');
  assert.equal(h.get('#start').disabled, true);
  assert.match(h.get('#status').textContent, /offline/);
  h.state.healthError = '';
  await h.poll();
  assert.match(note.textContent, /桌面 App/);
  h.state.health.desktopPaused = false;
  await h.poll();
  assert.equal(note.textContent, '');
});

test('a missing style version keeps legacy custom subtitle values', async () => {
  const subtitleSettings = {fontSize: 19, japaneseColor: '#ffc355', chineseColor: '#82e1ff', outlineWidth: 4, backgroundColor: '#331122', backgroundOpacity: 0};
  const h = await harness({saved: {captionStyleV34: false, subtitleSettings}});
  assert.equal(h.state.saved.captionStyleV34, true);
  assert.deepEqual(h.state.saved.subtitleSettings, subtitleSettings);
  assert.equal(h.get('#previewJa').style.color, subtitleSettings.japaneseColor);
  assert.equal(h.get('#previewZh').style.color, subtitleSettings.chineseColor);
});

test('chat translation color is independent, persisted, resettable and rolls back on failure', async () => {
  const h = await harness({saved:{chatTranslationColor:'#fe5720'}});
  assert.equal(h.get('#chatTranslationColor').value, '#fe5720');
  await h.change('chatTranslationColor','#22ddcc');
  assert.deepEqual(h.writes.at(-1), {chatTranslationColor:'#22ddcc'});
  h.state.writeError = new Error('storage full');
  await h.change('chatTranslationColor','#22aaaa');
  assert.equal(h.get('#chatTranslationColor').value, '#22ddcc');
  h.state.writeError = null;
  await h.click('#resetChatColor');
  assert.deepEqual(h.writes.at(-1), {chatTranslationColor:null});
  assert.equal(h.get('#resetChatColor').disabled,true);
});

test('caption fonts are separate, previewed, persisted, reset and kept out of recognition preferences', async () => {
  const h = await harness({ saved: {subtitleSettings: {captionMode: 'record', fontSize: 26}} });
  assert.equal(h.get('#sourceFont').value, 'auto');
  assert.equal(h.get('#translatedFont').value, 'auto');
  assert.equal(h.get('#previewJa').lang, 'ja');
  assert.equal(h.get('#previewZh').lang, 'zh-Hant-TW');
  assert.match(h.get('#previewZh').style.fontFamily, /PingFang TC/);
  await h.change('sourceFont', 'serif', 'input');
  await h.change('translatedFont', 'local:', 'input');
  assert.equal(h.get('#translatedFontName').hidden, false);
  await h.change('translatedFontName', '   ', 'input');
  assert.match(h.get('#previewZh').style.fontFamily, /PingFang TC/);
  await h.change('translatedFontName', 'Kaiti TC', 'input');
  assert.match(h.get('#previewJa').style.fontFamily, /Hiragino Mincho/);
  assert.match(h.get('#previewZh').style.fontFamily, /^"Kaiti TC"/);
  assert.equal(h.state.saved.subtitleSettings.translatedFont, 'local:Kaiti TC');
  const opened = await harness({saved: h.state.saved});
  assert.equal(opened.get('#sourceFont').value, 'serif');
  assert.equal(opened.get('#translatedFont').value, 'local:');
  assert.equal(opened.get('#translatedFontName').value, 'Kaiti TC');
  assert.equal(opened.get('#fontSize').value, 26);
  await opened.change('translatedFontName', 'bad;url(x)', 'input');
  assert.equal(opened.get('#translatedFontName').attrs['aria-invalid'], 'true');
  assert.equal(opened.state.saved.subtitleSettings.translatedFont, 'local:');
  assert.doesNotMatch(opened.get('#previewZh').style.fontFamily, /bad/);
  await opened.click('#reset');
  assert.equal(opened.state.saved.subtitleSettings.sourceFont, 'auto');
  assert.equal(opened.state.saved.subtitleSettings.translatedFont, 'auto');
  assert.equal(opened.state.saved.subtitleSettings.captionMode, 'record');
  assert.equal(opened.get('#captionFontHint').hidden, true);
});

test('unknown saved fonts never become CSS or override the caption language', async () => {
  const h = await harness({saved: {subtitleSettings: {sourceFont: 'constructor', translatedFont: 'local:../../etc'}}});
  assert.equal(h.get('#sourceFont').value, 'auto');
  assert.equal(h.get('#translatedFont').value, 'auto');
  await h.change('speechSource', 'en');
  await h.change('speechTarget', 'ja');
  await h.change('translatedFont', 'rounded', 'input');
  assert.match(h.get('#previewZh').style.fontFamily, /Maru Gothic/);
  assert.equal(h.get('#previewZh').lang, 'ja');
});
