import test from 'node:test';
import assert from 'node:assert/strict';
import {NativeClient} from '../native-client.mjs';
function fixture(t){
 let now=10000;
 t.mock.method(Date,'now',()=>now);
 const ports=[];
 const client=new NativeClient({connectNative(){
  let deliver,drop;
  const port={sent:[],onMessage:{addListener(fn){deliver=fn;}},onDisconnect:{addListener(fn){drop=fn;}},
   postMessage(m){this.sent.push(m);}, disconnect(){drop();},
   send(m){deliver(m);}, reply(i,result={}){deliver({id:this.sent[i].id,ok:true,result});}};
  ports.push(port);return port;
 }});
 t.after(()=>client.close());
 return {ports,client,tick:n=>{now+=n;},ask:(opts={},n=4000,progress)=>client.request('prepare-text',{launch:false,...opts},n,progress)};
}
test('simultaneous metadata does not displace page requests or merge equal paragraphs',async t=>{
 const {ports,client,ask}=fixture(t);
 const meta=Array.from({length:12},()=>ask());
 const pages=['alpha','beta'].map(pageRun=>client.request('translate',{pagePrompt:true,pageRun,direction:'en-zh',text:'Same paragraph'}));
 const port=ports[0];
 assert.deepEqual(port.sent.map(x=>x.op),['prepare-text','translate','translate']);
 assert.equal(client.turns.length,0);
 port.reply(2,{text:'B'});port.reply(1,{text:'A'});port.reply(0,{lanes:8,texts:'same'});
 const items=await Promise.all(meta);
 assert.equal(items.filter(v=>v.texts==='same').length,12);
 items[1].texts='mutated';assert.equal(items[0].texts,'same');
 assert.deepEqual(await Promise.all(pages),[{text:'A'},{text:'B'}]);
 const after=ask();assert.equal(port.sent.length,4);port.reply(3);await after;
 assert.equal(client.pending.size,0);
});
test('new translator and fresh port do not inherit an old in-flight check',async t=>{
 const {ports,client,ask}=fixture(t);
 const a=ask(),b=ask(),old=ports[0];
 old.send({event:'translator-changed'});
 const c=ask(),d=ask();
 assert.equal(old.sent.length,2);
 old.reply(1,{texts:'new',lanes:8});old.reply(0,{texts:'old',lanes:1});
 assert.deepEqual(await Promise.all([a,b]),[{},{}]);assert.equal((await c).texts,'new');assert.deepEqual(await d,await c);
 assert.equal(client.texts,'new');assert.equal(client.lanes,8);
 const lost=[ask(),ask()].map(p=>assert.rejects(p,/disconnected/));
 old.disconnect();const next=ask();
 old.reply(2,{lanes:1,texts:'lost'});ports[1].reply(0,{lanes:4,texts:'updated'});
 await Promise.all(lost);assert.equal((await next).lanes,4);assert.equal(client.texts,'updated');
});
test('no sharing across launch modes, payloads, progress handlers or time budgets',async t=>{
 const {ports,ask,tick}=fixture(t);
 const work=[ask(),ask({launch:true}),ask({language:'ja'}),ask({},3999),ask({},5000),ask({},4000,()=>{})];
 tick(40);work.push(ask());tick(1);work.push(ask());tick(-80);work.push(ask());
 const port=ports[0];assert.equal(port.sent.length,8);
 for(let i=0;i<port.sent.length;i++)port.reply(i,{lanes:i+1});
 assert.deepEqual((await Promise.all(work)).map(m=>m.lanes),[1,2,3,4,5,6,1,7,8]);
});
test('translation disable rejects every waiter, keeps audio and ignores a late result',async t=>{
 const {ports,client,ask}=fixture(t);
 const pending=[ask(),ask()].map(p=>assert.rejects(p,/TRANSLATION_DISABLED/));
 const audio=client.request('decode',{translationEnabled:false});
 const cancel=client.cancelTranslations(),port=ports[0];
 const fresh=ask();
 assert.deepEqual(port.sent.map(m=>m.op),['prepare-text','decode','cancel-translation','prepare-text']);
 port.reply(3,{lanes:4,texts:'updated'});port.reply(0,{lanes:1,texts:'old'});port.reply(1,{text:'audio'});port.reply(2);
 await Promise.all([...pending,cancel,fresh]);assert.equal((await audio).text,'audio');
 assert.equal(client.lanes,4);assert.equal(client.texts,'updated');assert.equal(client.pending.size,0);
});
test('host errors clear shared state before retrying',async t=>{
 const {ports,client,ask}=fixture(t);
 const failed=[ask(),ask()].map(p=>assert.rejects(p,/not supported/));
 const port=ports[0];
 port.send({id:port.sent[0].id,ok:false,error:'not supported'});
 await Promise.all(failed);assert.equal(client.pending.size,0);
 const next=ask();assert.equal(port.sent.length,2);port.reply(1,{});await next;
});
