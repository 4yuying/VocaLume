import {readFileSync} from 'node:fs';
import {strict as assert} from 'node:assert';
import {runInNewContext} from 'node:vm';
import test from 'node:test';
const read=name=>readFileSync(process.env.W+'/study3/'+name+'/reader/content.js','utf8');
function evaluate(name,options={}) {
 const s=read(name);
 const intro=s.slice(s.indexOf('const heading = settings.desktop'),s.indexOf('const key = JSON.stringify([direction, local, source'));
 const gate=s.slice(s.indexOf('const previous = owner?.previousElementSibling;',s.indexOf('const heading = settings.desktop')),s.indexOf('return request(part, direction, priority'));
 const run=s.slice(s.indexOf("!priority && owner?.matches('p') && follower"),s.indexOf(', excerpt);',s.indexOf("!priority && owner?.matches('p') && follower")));
 assert.ok(intro.length&&gate.length&&run.length);
 const {ja=true,size=ja?31:90,prior=true,desktop=true,lead=false,route='x',counter=2,glossary=[],custom=[],prose=false,priority=false,forbidden=false,valid=true,count=9,more=false,enabled=true}=options;
 const p={matches:()=>true};
 const ctx={source:'x'.repeat(size),part:'x'.repeat(size),parts:more?['a','b']:['a'],settings:{desktop,glossary:custom},extensionOn:enabled,direction:ja?'ja-zh':'en-zh',priority,glossary,prose,owner:{previousElementSibling:prior?p:null,matches:()=>true,closest:()=>forbidden},page:{lead,mode:'bilingual',run:counter,blocks:{has:()=>prior,size:count},route:'x'},T:{articleHeading:(()=>{let n=0;return()=>prior&&(!n++||valid)?'sample':''})()},run:2,location:{href:route}};
 return runInNewContext(intro+gate+'[Boolean('+run+'), Boolean(excerpt)].join()',ctx);
}
test('independent admission and reference settings on short Japanese paragraphs',()=>{
 assert.equal(evaluate('final'),'true,false');
 assert.equal(evaluate('contrast'),'true,true');
 for(const v of ['final','contrast']) {
  assert.equal(evaluate(v,{prose:true}),'true,false');
  for(const o of [{size:23},{prior:false},{route:'y'},{counter:3},{glossary:[{}]},{priority:true},{forbidden:true},{count:7}])assert.equal(evaluate(v,o),'false,false');
 }
});
test('English eligible from paragraph two, no hidden snapshot or glossary bypass',()=>{
 assert.equal(evaluate('final',{ja:false}),'true,true');
 assert.equal(evaluate('contrast',{ja:false}),'false,false');
 assert.equal(evaluate('contrast',{ja:false,lead:true}),'true,true');
 for(const v of ['final','contrast']) {
  for(const x of [{desktop:false},{custom:[{}]},{glossary:[{}]},{valid:false},{more:true},{enabled:false},{size:59},{counter:3},{route:'y'},{priority:true},{forbidden:true}])assert.ok(evaluate(v,{ja:false,lead:true,...x}).endsWith(',false'));
 }
});
