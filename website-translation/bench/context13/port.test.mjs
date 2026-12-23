import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(process.env.READER || '/Volumes/VLWeb7/ui-e8-port13-quick/extension/reader/content.js','utf8');
function section(from,to) {
  const start=source.indexOf(from),end=source.indexOf(to,start);
  assert.ok(start>=0 && end>start);
  return source.slice(start,end);
}
const box=vm.runInNewContext(section('function selectionIconBox(', "document.addEventListener('mouseup'")+';selectionIconBox');
test('icon fits and never covers the selection, even for a tall right-edge selection',()=>{
  for(const width of [28,32,240,320,390,768,1140]) for(const height of [28,110,480,790])
    for(const l of [0,.1,.5,.8]) for(const r of [.6,.95,1]) for(const t of [0,.45,.8]) for(const b of [.2,.5,1]){
      if(l>=r||t>=b) continue;
      const rect={left:width*l,right:width*r,top:height*t,bottom:height*b,height:height*(b-t)};
      const pos=box(rect,{width,height});
      if (!pos) {
        assert.ok(Math.max(rect.left,width-rect.right,rect.top,height-rect.bottom)<28);
        continue;
      }
      const {left,top}=pos;
      assert.ok(left>=0 && left+28<=width && top>=0 && top+28<=height);
      assert.ok(left>=rect.right || left+28<=rect.left || top>=rect.bottom || top+28<=rect.top);
    }
});
function queue() {
  const events=[];
  const run=vm.runInNewContext('const page={blocks:new Map(),lead:true};'+section('const queue = [];','async function request(')+';({schedule,activeSelections})');
  const send=(id,p=false,sel=false,hold)=>run.schedule(()=>{events.push(id);return hold||Promise.resolve(id)},p,null,120,false,undefined,id,sel);
  return {run,send,events};
}
const cycle=()=>new Promise(resolve=>setImmediate(resolve));
for (const fail of [false,true]) test('finish in-flight pages, block followers, let subtitles through, resume after '+(fail?'error':'success'),async()=>{
  const {send,events}=queue();
  let release,finish;
  const pageWork=new Promise(r=>release=r);
  const current=[send('a',false,false,pageWork),send('b',false,false,pageWork)];
  const next=send('c');
  const choice=send('selection',true,true,new Promise((r,j)=>finish=fail?j:r)).catch(()=>null);
  await send('subtitle',true);
  release();await Promise.all(current);await cycle();
  assert.deepEqual(events,['a','b','selection','subtitle']);
  finish();await choice;await next;assert.equal(events.at(-1),'c');
});
test('late result never releases a newer selection gate',async()=>{
  const {run,events,send}=queue();
  let release,release2;
  const a=send('old',true,true,new Promise(r=>release=r));
  run.activeSelections.clear();
  const b=send('new',true,true,new Promise(r=>release2=r));
  const c=send('page');
  release();await a;await cycle();assert.deepEqual(events,['old','new']);
  release2();await Promise.all([b,c]);assert.equal(events.at(-1),'page');
});
