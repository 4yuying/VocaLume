import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const file = new URL('../reader/pdf-reader.mjs', import.meta.url);
const script = readFileSync(file, 'utf8').replaceAll('import.meta.url', JSON.stringify(file.href));
const settled = () => new Promise(resolve => setImmediate(resolve));

async function fixture() {
  const calls = [], nodes = new Map(), observers = [];
  let y = 0, change, frame;
  function element() {
    return {
      firstChild: {}, children: [], style: {}, textContent: '', classList: {add() {}, remove() {}},
      append(...children) { this.children.push(...children); },
      prepend(child) { this.children.unshift(child); },
      replaceChildren() { this.children = []; },
      addEventListener(name, fn) { this[name] = fn; },
      getContext: () => ({getImageData: () => ({data: new Uint8Array(4)})}),
      getBoundingClientRect() {
        if (!this.page) return {top: 0, bottom: 60}; // sticky toolbar
        const top = (this.page.number - 1) * 800 - y;
        return {top, bottom: top + 780};
      }
    };
  }
  function querySelector(selector) {
    if (!nodes.has(selector)) nodes.set(selector, element());
    return nodes.get(selector);
  }
  class Observer {
    constructor(fn, options) { this.fn = fn; this.options = options; this.rows = []; observers.push(this); }
    observe(row) { this.rows.push(row); }
    unobserve() {}
    disconnect() {}
    send(...indices) {
      this.fn(indices.map(i => ({target: this.rows[Math.abs(i)-1], isIntersecting: i>0})));
    }
  }
  const chrome = {
    runtime: {sendMessage: msg => new Promise(resolve => calls.push({...msg, resolve}))},
    storage: {local: {get: async () => ({}), set: async () => {}}, onChanged: {addListener(fn) { change = fn; }}}
  };
  const context = vm.createContext({
    VocaLumeReaderText: {
      directionFor: (_, target) => 'en-' + target, matchingTerms: () => [],
      splitLongText: text => text.split('|'), requestTranslation: (runtime,msg) => runtime.sendMessage(msg),
      groupPdfItems: () => [], groupOcrRegions: regions => regions
    },
    VocaLumeReaderI18n: {t: key => key, ready: Promise.resolve(), locale: () => 'zh-TW'},
    document: {querySelector, querySelectorAll: () => [], createElement: element, body: {dataset: {}}, documentElement: {}},
    chrome, innerWidth: 920, innerHeight: 700, devicePixelRatio: 1, IntersectionObserver: Observer,
    requestAnimationFrame: fn => {frame=fn;return 1;}, addEventListener() {}, Option: function () {}, URL, URLSearchParams,
    location: {search: ''}
  });
  vm.runInContext(script, context);
  await settled();
  const api = vm.runInContext('({state, visiblePage, queuePages, setMode, layoutPages, openPdf, setPdfjs: value => { pdfjs = value; }})', context);
  const {state} = api;
  function add(...texts) {
    const row = element();
    const page = {number: state.pages.length+1, row, blocks: texts.map(text => ({text, elements: [element(),element()]}))};
    row.page = page;
    state.pages.push(page);
    state.total += texts.length;
    return page;
  }
  async function finish(index, value = '譯') {
    assert.ok(calls[index], 'missing request ' + index);
    calls[index].resolve({ok:true, text:value});
    await settled();
    assert.ok(state.active <= 3 && state.active >= 0);
  }
  return {...api, calls, observers, add, finish, querySelector,
    change, paint:()=>frame(),
    jump(number) { y = (number-1)*800; },
    scroll(offset) { y = offset; },
    power(value) { change({translationEnabled:{newValue:value}},'local'); }};
}

test('jump and reverse inside the preload band use live coverage at the next free slot', async () => {
  const r = await fixture();
  const a = r.add('a','b','c','d','e'), b = r.add('f','g'), c = r.add('h','i');
  r.queuePages([a,b,c]);
  assert.deepEqual(r.calls.map(x=>x.text),['a','b','c']);
  r.jump(3);
  await r.finish(1);
  assert.equal(r.calls[3].text,'h');
  r.scroll(420); // p1 shows 300px below toolbar, p2 shows 320px
  assert.equal(r.visiblePage(),b);
  await r.finish(0);
  assert.equal(r.calls[4].text,'f');
  r.jump(1);
  await r.finish(2);
  assert.equal(r.calls[5].text,'d');
  assert.deepEqual(Array.from(r.state.pages,p=>p.number),[1,2,3]);
});

test('repeated header promotes a single queued request and paints both owners', async () => {
  const r = await fixture();
  const a = r.add('a','b','c','d','header');
  r.queuePages([a]);
  const b = r.add('header','other');
  r.jump(2);
  r.queuePages([b]);
  await r.finish(0);
  assert.equal(r.calls[3].text,'header');
  await r.finish(3,'標題');
  assert.equal(r.calls.filter(x=>x.text==='header').length,1);
  for (const block of [a.blocks[4],b.blocks[0]]) {
    assert.deepEqual(block.elements.map(el=>el.textContent),['標題','標題']);
  }
  assert.equal(r.state.done,3);
});

test('long old block yields between parts without replaying completed text', async () => {
  const r = await fixture();
  r.queuePages([r.add('part1|part2','b','c'),r.add('destination')]);
  r.jump(2);
  await r.finish(0,'前');
  assert.equal(r.calls[3].text,'destination');
  await r.finish(3);
  assert.equal(r.calls[4].text,'part2');
  await r.finish(4,'後');
  assert.equal(r.state.pages[0].blocks[0].elements[0].textContent,'前後');
  assert.equal(r.calls.length,5);
});

test('even repeated focus changes cannot indefinitely bypass the oldest job', async () => {
  const r = await fixture();
  const blocks = Array.from({length:12},(_,i)=>String(i));
  const a = r.add('oldest'), b = r.add(...blocks), c = r.add(...blocks.map(n=>'c'+n));
  r.jump(2);
  r.queuePages([a,b,c]);
  assert.equal(r.calls[0].text,'0');
  for (let i=0; i<5; i++) { r.jump(i%2 ? 2 : 3); await r.finish(i); }
  assert.ok(r.calls.some(job=>job.text==='oldest'));
});

test('original pauses new requests, power off discards late output and resume needs explicit mode', async () => {
  const r = await fixture();
  const page = r.add('a','b','c','d');
  r.queuePages([page]);
  r.setMode('original');
  await r.finish(0);
  assert.equal(r.calls.length,3);
  r.setMode('side');
  assert.equal(r.calls[3].text,'d');
  r.power(false);
  for (const i of [1,2,3]) await r.finish(i,'過期');
  assert.ok(page.blocks.every(block=>block.elements.every(el=>el.textContent==='')));
  r.power(true);
  assert.equal(r.calls.length,4);
  r.setMode('overlay');
  assert.equal(r.calls.length,7);
});

test('target change indexes every page before dispatch and ignores the previous language', async () => {
  const r = await fixture();
  const a = r.add('a','b','c','d'), b = r.add('focus');
  r.state.pdf = {};
  r.queuePages([a,b]);
  r.jump(2);
  const target = r.querySelector('#target');
  target.value='ja'; target.change();
  assert.equal(r.calls.length,3);
  await r.finish(0,'過期');
  assert.equal(r.calls[3].text,'focus');
  assert.equal(r.calls[3].direction,'en-ja');
  assert.equal(a.blocks[0].elements[0].textContent,'');
  assert.equal(r.state.done,0);
});

function fakePdf(numPages) {
  const fetched = [], draws = [];
  return {numPages,fetched,draws,destroy:async()=>{}, async getPage(number) {
    fetched.push(number);
    return {
      getViewport: ({scale})=>({scale,width:600*scale,height:(number===4 ? 900 : 780)*scale}),
      render() { return {promise:new Promise(resolve=>draws.push({number,resolve}))}; },
      getTextContent: async ()=>({items:[]})
    };
  }};
}

function fakeOcr(run) {
  return {async loadOcr() { return {run}; }};
}

test('scanned originals wait for explicit translation and reuse their canvases', async () => {
  for (const pause of ['original', 'power', 'provider', 'during-import']) {
    const r = await fixture(), pdf = fakePdf(1);
    r.state.pdf = pdf;
    let scans = 0, loaded;
    const engine = fakeOcr(async () => {
      scans++;
      return {regions:[{text:'scan', glyph:14, box:{x:1,y:1,w:40,h:12}}]};
    });
    r.state.ocr = pause === 'during-import' ? new Promise(resolve => { loaded = resolve; }) : engine;
    await r.layoutPages(pdf, 600, 0);
    const observer = r.observers[0];
    if (pause === 'original') r.setMode('original');
    if (pause === 'power') r.power(false);
    if (pause === 'provider') r.change({speechMode:{newValue:'desktop'}}, 'local');
    observer.send(1);
    await settled();
    pdf.draws[0].resolve();
    await settled();
    if (loaded) {
      r.power(false);
      loaded(engine);
      await settled();
    }
    r.power(true);
    await settled();
    assert.equal(scans, 0, pause);
    assert.equal(r.calls.length, 0);
    r.setMode('overlay');
    assert.equal(observer.rows.length, 2);
    observer.send(1);
    await settled();
    assert.equal(pdf.draws.length, 1);
    assert.equal(scans, 1);
    assert.deepEqual(r.calls.map(call => call.text), ['scan']);
    await r.finish(0);
  }
});

test('a scan rejected while disabled resumes at the new page without redrawing either canvas', async () => {
  const r = await fixture(), pdf = fakePdf(6);
  r.state.pdf = pdf;
  let rejectScan, attempts = 0;
  r.state.ocr = fakeOcr(async () => {
    if (++attempts === 1) return new Promise((_, reject) => { rejectScan = reject; });
    return {regions:[{text:'scan'+attempts, glyph:14, box:{x:1,y:1,w:40,h:12}}]};
  });
  await r.layoutPages(pdf, 600, 0);
  const observer = r.observers[0];
  observer.send(1);
  await settled();
  pdf.draws[0].resolve();
  await settled();
  r.power(false);
  rejectScan(Error('offline'));
  await settled();
  assert.equal(r.querySelector('#status').textContent,'翻譯已暫停，保留原文與記錄。');
  r.jump(6);
  observer.send(-1,6);
  await settled();
  pdf.draws[1].resolve();
  await settled();
  r.power(true);
  observer.send(1); // a late notification cannot restart OCR
  await settled();
  assert.equal(attempts,1);
  assert.equal(r.calls.length,0);
  r.setMode('side');
  assert.deepEqual(observer.rows.slice(6).map(row => row.page.number),[1,6]);
  observer.send(-7,8);
  await settled();
  assert.equal(attempts,2);
  assert.equal(r.state.pages[0].blocks,null);
  assert.equal(r.state.pages[5].blocks[0].text,'scan2');
  await r.finish(0);
  r.jump(1);
  observer.send(-8,7);
  await settled();
  assert.equal(r.state.pages[0].blocks[0].text,'scan3');
  assert.deepEqual(r.calls.map(call => call.text),['scan2','scan3']);
  await r.finish(1);
  assert.equal(pdf.draws.length,2);
  assert.equal(r.state.done,2);
});

for (const outcome of ['original','power','replacement','offline','recognition','late failure']) {
  test('model readiness and explicit PDF retry — '+outcome, async () => {
    const r=await fixture(), pdf=fakePdf(1);
    r.state.pdf=pdf;
    let loads=0, runs=0, ready, rejectLoad, report;
    const pipeline={async run() {
      if (++runs===1 && outcome==='recognition') throw Error('recognition');
      return {regions:[{text:'scan',glyph:14,box:{x:1,y:1,w:40,h:12}}]};
    }};
    r.state.ocr={async loadOcr(progress) {
      if (++loads>1) return pipeline;
      report=progress;
      return new Promise((resolve,reject)=>{ready=resolve;rejectLoad=reject;});
    }};
    await r.layoutPages(pdf,600,0);
    const observer=r.observers[0], page=r.state.pages[0];
    r.setMode('original');
    observer.send(1);
    await settled();
    pdf.draws[0].resolve();
    await settled();
    assert.equal(loads,0);
    r.setMode('overlay');
    observer.send(1);
    await settled();
    assert.equal(loads,1);
    if (outcome==='original') r.setMode('original');
    if (outcome==='power' || outcome==='late failure') { r.power(false); r.power(true); }
    if (outcome==='late failure') r.setMode('side');
    if (outcome==='replacement') {
      r.setPdfjs({GlobalWorkerOptions:{},getDocument:()=>({promise:Promise.resolve(fakePdf(1))})});
      await r.openPdf(new Uint8Array(1),'next.pdf');
    }
    if (outcome==='offline' || outcome==='late failure') rejectLoad(Error('offline'));
    else ready(pipeline);
    await settled();
    assert.equal(runs,outcome==='recognition'?1:0);
    assert.equal(page.blocks,null);
    assert.equal(r.calls.length,0);
    if (outcome==='replacement') {
      observer.send(1);
      await settled();
      assert.equal(r.observers[1].rows.length,1);
      assert.equal(r.state.total,0);
      assert.equal(loads,1);
      return;
    }
    const failed=['offline','late failure','recognition'].includes(outcome);
    assert.equal(!!page.failed,failed);
    if (outcome==='offline') {
      const status=r.querySelector('#status');
      const failure=status.textContent;
      report(2,9);
      assert.equal(status.textContent,failure);
      r.queuePages([r.add('other page')]);
      await r.finish(0);
      r.paint();
      assert.equal(status.textContent,'部分文字未能翻譯，已保留原文。');
    }
    observer.send(1); // A late event alone cannot retry.
    await settled();
    assert.equal(loads,1);
    r.setMode('original'); r.setMode('side'); r.setMode('original'); r.setMode('overlay');
    assert.equal(observer.rows.length,3);
    observer.send(1,1);
    await settled();
    assert.equal(loads,2);
    assert.equal(runs,outcome==='recognition'?2:1);
    assert.equal(!!page.failed,false);
    assert.equal(pdf.draws.length,1);
    assert.equal(r.calls.filter(call=>call.text==='scan').length,1);
    await r.finish(r.calls.length-1);
    assert.equal(r.state.done,r.state.total);
  });
}

test('opening a PDF while disabled does not replace the paused status with translation progress', async () => {
  const r = await fixture(), pdf = fakePdf(1);
  r.power(false);
  r.setPdfjs({GlobalWorkerOptions:{},getDocument:()=>({promise:Promise.resolve(pdf)})});
  await r.openPdf(new Uint8Array(1),'fixture.pdf');
  assert.equal(r.querySelector('#status').textContent,'翻譯已暫停，保留原文與記錄。');
  assert.equal(r.calls.length,0);
});

test('rows exist in order before fetching skipped pages; OCR preparation prefers focus over margin', async () => {
  const r = await fixture(), pdf = fakePdf(6);
  r.state.pdf=pdf;
  let scans=0;
  r.state.ocr = fakeOcr(async () => {
    scans++;
    return {regions:[{text:'scan',glyph:14,box:{x:1,y:1,w:40,h:12}}]};
  });
  await r.layoutPages(pdf,600,0);
  const observer = r.observers[0];
  assert.deepEqual(observer.rows.map(row=>row.page.number),[1,2,3,4,5,6]);
  assert.deepEqual(pdf.fetched,[1]);
  assert.equal(observer.options.rootMargin,'1200px 0px');
  r.jump(4);
  observer.send(2,3,4,5,4);
  await settled();
  assert.deepEqual(pdf.fetched,[1,4,2]);
  assert.equal(pdf.draws.length,2);
  assert.equal(r.state.pages[3].sheet.style.height,'900px');
  observer.send(-3,4);
  pdf.draws[0].resolve();
  await settled();
  assert.deepEqual(pdf.fetched,[1,4,2,5]);
  assert.equal(scans,1);
  assert.equal(r.calls[0].text,'scan');
  await r.finish(0,'掃描');
  const block=r.state.pages[3].blocks[0];
  assert.equal(block.elements.length,2);
  assert.equal(block.elements[1].textContent,'掃描');
});

test('while a visible scan prepares, prefetch leaves a translation slot available', async () => {
  const r = await fixture();
  const a = r.add('a','b','c','d'), b = r.add('destination');
  const blocks = b.blocks;
  b.blocks = null;
  r.jump(2);
  r.queuePages([a]);
  assert.equal(r.calls.length,2);
  b.blocks = blocks;
  r.queuePages([b]);
  assert.equal(r.calls[2].text,'destination');
});

test('file replacement drops queued blocks and rejects stale observer and render completions', async () => {
  const r = await fixture();
  const oldPdf=fakePdf(2), nextPdf=fakePdf(1);
  r.state.pdf=oldPdf;
  await r.layoutPages(oldPdf,600,0);
  const stale = r.observers[0];
  stale.send(1);
  const oldPage = r.add('shared','old2','old3','old4');
  r.jump(3);
  r.queuePages([oldPage]);
  r.setPdfjs({GlobalWorkerOptions:{},getDocument:()=>({promise:Promise.resolve(nextPdf)})});
  await r.openPdf(new Uint8Array(1),'fixture.pdf');
  stale.send(2);
  oldPdf.draws[0].resolve();
  await settled();
  assert.deepEqual(oldPdf.fetched,[1]);
  assert.equal(r.state.pages.length,1);
  assert.equal(r.state.total,0);
  assert.equal(r.state.queue.size,0);
  const next = r.add('shared');
  r.jump(2);
  r.queuePages([next]);
  await r.finish(0,'過期');
  assert.equal(oldPage.blocks[0].elements[0].textContent,'');
  assert.equal(r.calls[3].text,'shared');
  await r.finish(3,'新檔');
  assert.equal(next.blocks[0].elements[0].textContent,'新檔');
  assert.equal(r.state.done,1);
  assert.equal(r.calls.length,4);
});

test('a provider switch retires queued and multi-part PDF requests until explicit resume',async()=>{
  const r=await fixture();
  const page=r.add('p1|p2','b','c','d');
  r.queuePages([page]);
  assert.equal(r.calls.length,3);
  r.change({get cloudTranslation(){assert.fail('read a provider profile');}},'local');
  for(let i=0;i<3;i++)await r.finish(i,'舊譯');
  assert.equal(r.calls.length,3);
  assert.equal(r.state.queue.size,0);
  assert.ok(page.blocks.every(block=>block.elements.every(el=>!el.textContent)));
  r.setMode('side');
  assert.equal(r.calls.length,6);
  assert.equal(r.calls[3].text,'p1');
});

test('a failed replacement file cannot leave the previous PDF under the new name',async()=>{
  const r=await fixture(), pdf=fakePdf(2);
  r.state.pdf=pdf;
  await r.layoutPages(pdf,600,0);
  assert.equal(r.querySelector('#pages').children.length,2);
  r.setPdfjs({GlobalWorkerOptions:{},getDocument:()=>({promise:Promise.reject(Error('invalid PDF'))})});
  await r.openPdf(new Uint8Array(1),'invalid.pdf');
  assert.equal(r.querySelector('#pages').children.length,0);
  assert.equal(r.state.pages.length,0);
  assert.equal(r.querySelector('#status').textContent,'翻譯失敗，請再試一次。');
});

test('empty pieces keep the whole source and failed PDF blocks cannot count as a clean finish',async()=>{
  const r=await fixture(), page=r.add('first|tail','second');
  r.queuePages([page]);
  await r.finish(0,'前');
  r.calls[1].resolve({ok:false});
  await r.finish(2,'');
  r.paint();
  assert.equal(r.state.failed,2);
  assert.equal(r.querySelector('#status').textContent,'部分文字未能翻譯，已保留原文。');
  for(const block of page.blocks)assert.ok(block.elements.every(el=>el.textContent===block.text));
});

test('PDF layout measures the visible copy after a completion in original mode',async()=>{
  const r=await fixture(), page=r.add('wide'), [a,b]=page.blocks[0].elements;
  Object.assign(b,{clientWidth:10,scrollWidth:20});
  r.queuePages([page]);
  r.setMode('original');
  await r.finish(0);
  assert.equal(a.style.fontSize,undefined);
  r.setMode('side');
  assert.equal(a.style.fontSize,b.style.fontSize);
  assert.equal(b.style.fontSize,'6px');
  r.setMode('overlay');
  assert.equal(r.calls.length,1);
});
