import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../reader/content.js',import.meta.url),'utf8');
const part=(start,stop)=>{
  const i=source.indexOf(start),j=source.indexOf(stop,i);
  assert.ok(i>=0 && j>i,start);
  return source.slice(i,j);
};
const settle=()=>new Promise(resolve=>setImmediate(resolve));

function fixture() {
  const events={}, pending=[], cards=[], writes=[], restored=[];
  const node=()=>({isConnected:true,children:[],textContent:'',
    append(...children){this.children.push(...children);},
    replaceChildren(){this.children=[];},remove(){this.isConnected=false;},
    getBoundingClientRect:()=>({top:500,bottom:540}),
    classList:{add(){},remove(){}},toggleAttribute(){},removeAttribute(){}});
  const ui={pill:node(),host:node(),shadow:{append:card=>cards.push(card),querySelector:()=>null}};
  let live='', groups=[];
  const on=(type,handler)=>{events[type]=handler;};
  const env=vm.createContext({ui,location:{href:'old'},document:{createElement:node,addEventListener(){}},
    addEventListener:on,window:{navigation:{addEventListener:on}},epoch:0,extensionOn:true,page:{active:false},
    uiRoot:()=>ui,t:s=>s,message:s=>({textContent:s}),button:(label,click)=>({label,click}),
    selectedText:()=>live,textGroups:()=>groups,selectionRect:()=>null,positionCard(){},
    getSelection:()=>({removeAllRanges(){},getRangeAt:()=>({commonAncestorContainer:{},cloneRange:()=>({toString:()=>live})})}),
    restoreSwap:swap=>restored.push(swap.translated),
    swapGroup:([slot],options)=>new Promise((resolve,reject)=>pending.push({reject,
      finish(){
        if(options.cancelled())return resolve(null);
        writes.push(slot.text);
        resolve({translated:slot.text});
      }})),
    translate:(_text,options)=>new Promise((resolve,reject)=>pending.push({reject,preview:options.onPreview,finish:resolve})),
    activeSelections:new Set(),memo:new Map(),looks:new Map(),unread:new Set(),previews:new Map(),urgent:[],clearManga(){}});
  const api=vm.runInContext(part('let pillOwner =','function button(')+
    part('let fab, bubble, selectionAnchor;', '// Adapted from Sakutto')+
    part('async function showTranslation(', '// Adapted from Sakutto')+
    part('function invalidateTranslations()', 'function resetTranslator()')+
    '({translateSelection,restoreSelections,invalidateTranslations,closeBubble})',env);
  return {env,events,pending,cards,writes,restored,api,pill:ui.pill,
    select(text,parts=[text],command=text) {
      live=text;
      groups=parts.map(value=>[{node:{parentElement:null},text:value}]);
      return api.translateSelection(command);
    },
    edit(text) {live=text;}
  };
}

test('a superseded selection cannot overwrite the next result or its controls',async()=>{
  const f=fixture();
  f.select('First'); f.select('Second');
  f.pending[1].finish(); await settle();
  const button=f.pill.children.at(-1);
  f.pending[0].finish(); await settle();
  assert.deepEqual(f.writes,['Second']);
  assert.equal(f.pill.children.at(-1),button);
  f.api.restoreSelections();
  assert.deepEqual(f.restored,['Second']);
});

for(const action of ['close','restore','disable','route','route event']) {
  test('no delayed selection write or reappearing controls after '+action,async()=>{
    const f=fixture();
    f.select('First and second',['First','Second']);
    f.pending[0].finish();await settle();
    if(action==='close') f.pill.children.at(-1).click();
    if(action==='restore') f.api.restoreSelections();
    if(action==='disable') {f.env.extensionOn=false;f.api.invalidateTranslations();}
    if(action.startsWith('route')) f.env.location.href='new';
    if(action==='route event') f.events.currententrychange();
    f.pending[1].finish();await settle();
    assert.deepEqual(f.writes,['First']);
    assert.equal(f.pill.hidden,true);
    assert.deepEqual(f.restored,action==='close'?[]:['First']);
    f.api.restoreSelections();
    assert.deepEqual(f.restored,['First']);
  });
}

test('a delayed selected-text command cannot replace a different live range',()=>{
  const f=fixture();
  assert.equal(f.select('New',['New'],'Previous'),false);
  assert.equal(f.pending.length,0);
});

for (const action of ['navigation','anchor edit','new selection','close','disable']) {
  test('a stale floating card ignores late preview, result and rejection after '+action, async()=>{
    for (const fail of [true,false]) {
      const f=fixture();
      f.env.page.active=true;
      f.select('First');
      const card=f.cards[0], body=card.children[1];
      f.pending[0].preview('已有');
      assert.equal(body.textContent,'已有…');
      if(action==='navigation') f.env.location.href='next';
      if(action==='anchor edit') f.edit('Edited by site');
      if(action==='new selection') f.select('Second');
      if(action==='close') f.api.closeBubble();
      if(action==='disable') { f.env.extensionOn=false; f.api.invalidateTranslations(); }
      f.pending[0].preview('遲到');
      if(fail) f.pending[0].reject(Error('late'));
      else f.pending[0].finish('遲到');
      await settle();
      assert.equal(body.textContent,'已有…');
      assert.equal(card.isConnected,false);
      if(action==='new selection') {
        f.pending[1].finish('第二段');await settle();
        assert.equal(f.cards[1].children[1].textContent,'第二段');
      }
    }
  });
}
