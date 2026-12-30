import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const code=readFileSync(new URL('../reader/content.js',import.meta.url),'utf8');
const helpers=readFileSync(new URL('../reader/text-tools.js',import.meta.url),'utf8');

function part(start, end) {
  const i=code.indexOf(start), j=code.indexOf(end,i+1);
  assert.ok(i>=0 && j>i, start);
  return code.slice(i,j);
}

// Keep the real label, article, privacy and line-alignment checks. The URL is
// only a value for eligiblePage. No browser or translation service is used.
function batch(tag, withReference=false) {
  const labels=tag==='LI', parent={querySelector:()=>null};
  const nodes=[], queue=[], sent=[], paints=new Map(), observed=[];
  const location=new URL('https://example.test/article');
  const page={blocks:new Map(),active:true,lead:true,route:location.href,mode:'bilingual',run:1,
    done:1,failed:0,pending:0,observer:{unobserve(){},observe:el=>observed.push(el)}};
  let hit, reply;
  const env=vm.createContext({page,queue,location,window:{},innerHeight:600,innerWidth:800,
    extensionOn:true,contextLost:false,epoch:1,jumped:false,urgent:[],pageLang:()=> 'en',
    settings:{desktop:true,target:'zh',glossary:[]},
    memo:new Map(),looks:new Map(),unread:new Set(),SKIP_SELECTOR:'script',parallel:()=>false,
    queueGaps(){},throttledPill(){},pumpReviews(){},reorderPending(){},
    schedule:(run,priority,owner,size,wide,pack,key,selection,group)=>
      new Promise((resolve,reject)=>queue.push({run,owner,pack,key,group,resolve,reject})),
    renderBlock:(owner,text)=>paints.set(owner,text),
    document:{visibilityState:'visible',documentElement:{lang:'en'},elementFromPoint:()=>hit,
      createRange:()=>({selectNodeContents(text){hit=text.parentElement;},
        getClientRects:()=>[{left:10,right:200,top:40,bottom:60,width:190,height:20}]})},
    getComputedStyle:()=>({visibility:'visible',opacity:1,clip:'auto',clipPath:'none',filter:'none',
      webkitLineClamp:'none',fontSize:'16px',maskImage:'none',whiteSpace:'normal'}),
    chrome:{runtime:{sendMessage:message=>new Promise(resolve=>{sent.push(message);reply=resolve;})}}});
  env.window.top=env.window;
  vm.runInContext(helpers,env);
  env.T=env.VocaLumeReaderText;
  const api=vm.runInContext(part('const restrictedBlock =','function collectBlocks(')+
    part('const blockSource =','function renderBlock(')+part('const lineOwners =','// Give an article')+
    part('function translate(text, {','let ui;')+part('async function translateBlock(', '// ---------- a second look')+
    part('function detachBlock(', 'function updateBlocks(')+'({translateBlock,takeLines,sendLines,detachBlock})',env);
  function row(source) {
    const el={nodeType:1,tagName:tag,parentElement:parent,isConnected:true,children:[],
      matches:q=>labels?q.split(',').includes('nav li'):q==='p'||q==='p,h1,h2,h3,h4,blockquote'||q.startsWith(':is(main > article,')||q.includes('article > p'),
      closest:q=>!labels && q==='article'?parent:null,querySelector:()=>null,querySelectorAll:()=>[],removeAttribute(){},checkVisibility:()=>true,
      contains(n){return n===this;},get childNodes(){return [this.firstChild];},
      get previousSibling(){return nodes[nodes.indexOf(this)-1]||null;},
      get nextSibling(){return nodes[nodes.indexOf(this)+1]||null;},
      get nextElementSibling(){return this.nextSibling;},get previousElementSibling(){return this.previousSibling;}};
    el.firstChild={nodeType:3,nodeValue:source,parentElement:el};
    page.blocks.set(el,{state:'waiting',source:''});
    return el;
  }
  const prior=row('The gardeners arrived.');
  Object.assign(page.blocks.get(prior),{state:'done',run:1,source:prior.firstChild.nodeValue});
  const rows=(labels?['Directions','Tickets','Opening hours']:
    [withReference?'They opened the doors to the public.':'The doors opened.','The doors closed before dark.']).map(row);
  if (!labels) nodes.push(prior);
  nodes.push(...rows);
  for(let i=page.blocks.size;i<8;i++) row('Other text.');
  const tasks=rows.map(el=>api.translateBlock(el));
  const plan=api.takeLines(queue.shift());
  assert.equal(plan?.jobs.length,rows.length);
  const pending=api.sendLines(plan);
  assert.equal(sent.length,1);
  assert.equal(sent[0].type,'reader-local-lines');
  assert.equal(sent[0].text,rows.map(el=>el.firstChild.nodeValue).join('\n'));
  assert.equal(sent[0].pageHeading,withReference?prior.firstChild.nodeValue:undefined);
  function replace(old) {
    const fresh=row(old.firstChild.nodeValue);
    nodes[nodes.indexOf(old)]=fresh;
    old.isConnected=false;
    old.parentElement=null;
    if (old===prior) {
      page.blocks.set(fresh,{...page.blocks.get(old)});
      page.blocks.delete(old);
    } else api.detachBlock(old,page.blocks.get(old));
    return fresh;
  }
  async function finish() {
    const body=withReference?'園丁開門。\n天黑前關上門。':'門開了。\n天黑前關上門。';
    reply({ok:true,text:labels?'方向\n票券\n開放時間':body});
    await Promise.all([pending,...tasks]);
    assert.equal(sent.length,1);
    assert.equal(queue.length,0);
    assert.deepEqual([page.failed,page.pending],[0,0]);
    return rows.map(el=>paints.get(el));
  }
  return {rows,prior,page,replace,finish,paints,observed,api};
}

for (const change of ['edit','new row','new registration']) {
  test('a replaced navigation label keeps the other two results in their original positions — '+change,async()=>{
    const f=batch('LI'), middle=f.rows[1];
    let fresh;
    if(change==='edit') middle.firstChild.nodeValue='Information';
    if(change==='new row') fresh=f.replace(middle);
    if(change==='new registration') f.api.detachBlock(middle,f.page.blocks.get(middle),true);
    assert.deepEqual(await f.finish(),['方向',undefined,'開放時間']);
    assert.equal(f.paints.size,2);
    if(fresh) assert.equal(f.page.blocks.get(fresh).state,'waiting');
  });
}

for (const referenced of [false,true]) {
  test('an identical new paragraph cannot inherit the previous batch, reference='+referenced,async()=>{
    const f=batch('P',referenced), fresh=f.replace(f.rows[1]);
    await f.finish();
    assert.equal(f.paints.size,0);
    assert.deepEqual(f.observed,[f.rows[0]]);
    assert.equal(f.page.blocks.get(fresh).state,'waiting');
  });

  test('only the preceding paragraph actually sent with a batch binds the reply, reference='+referenced,async()=>{
    const f=batch('P',referenced);
    f.replace(f.prior);
    const values=await f.finish();
    if(referenced) {
      assert.equal(f.paints.size,0);
      assert.equal(f.observed.length,2);
      assert.ok(f.rows.every(el=>f.observed.includes(el)));
    } else assert.deepEqual(values,['門開了。','天黑前關上門。']);
  });
}

test('identical leaf text under unchanged owners preserves the approved inputs',async()=>{
  const f=batch('P',true);
  for(const el of [f.prior,...f.rows]) el.firstChild={...el.firstChild};
  assert.deepEqual(await f.finish(),['園丁開門。','天黑前關上門。']);
  assert.equal(f.observed.length,0);
});
