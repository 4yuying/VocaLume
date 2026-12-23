import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {SpeechResultFilter,cleanText} from '../stream-core.mjs';
import {Agreement,DecodeQueue,Measurements} from '../streaming.mjs';
import {PreviewBudget} from '../preview-budget.mjs';

function graph(hold=true) {
  const popup = {id:'vl',url:'chrome-extension://vl/popup.html'};
  const contexts=[],automations=[];
  let listen;
  const chrome={runtime:{id:'vl',getURL:path=>'chrome-extension://vl/'+path,sendMessage:async()=>({ok:true}),onMessage:{addListener:fn=>listen=fn}}};
  class Worker {postMessage(){} terminate(){}}
  class Node {
    connections=[];
    connect(target){this.connections.push(target);return target;}
    disconnect(){this.stopped=true;}
  }
  class AudioWorkletNode extends Node {port={};}
  class AudioContext {
    constructor(){contexts.push(this);this.sampleRate=48000;this.currentTime=6;this.destination={};this.audioWorklet={addModule:async()=>{}};}
    resume(){}
    async close(){this.closed=true;}
    createMediaStreamSource(){return this.source=new Node();}
    createGain(){
      const effect=this.effect=new Node();
      effect.gain={value:1,
        ...(hold&&{cancelAndHoldAtTime:t=>automations.push(['hold',t])}),
        cancelScheduledValues:t=>automations.push(['cancel',t]),
        setValueAtTime:(v,t)=>automations.push(['anchor',v,t]),
        linearRampToValueAtTime:(v,t)=>{automations.push(['ramp',v,t]);effect.gain.value=v;}};
      return effect;
    }
  }
  const stream=async()=>{const track={stop(){this.stopped=true;}};return {getTracks:()=>[track],getAudioTracks:()=>[track]};};
  const src=fs.readFileSync(new URL('../offscreen.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
  vm.runInNewContext(src,{chrome,Worker,DesktopWorker:Worker,AudioContext,AudioWorkletNode,navigator:{mediaDevices:{getUserMedia:stream}},
    SpeechResultFilter,cleanText,Agreement,DecodeQueue,Measurements,PreviewBudget,performance:{now:()=>0},
    setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){}});
  const call=m=>new Promise(reply=>listen(m,{},reply));
  const start=(session='A',mode='browser')=>call({type:'offscreen-start',streamId:'fake',mode,session,tabId:9});
  const adjust=(action='read',options={},sender=popup)=>{
    let result;
    listen({type:'tab-playback',action,tabId:9,session:'A',...options},sender,x=>result=x);
    return result;
  };
  return {adjust,start,call,automations,contexts,popup,AudioWorkletNode};
}
for(const mode of ['browser','desktop']){
  test(mode+' changes only playback gain, recovers the last level and stops cleanly',async()=>{
    const h=graph();
    assert.equal(h.adjust().ok,false);
    assert.equal((await h.start('A',mode)).ok,true);
    const {source,effect,destination}=h.contexts[0];
    assert.equal(source.connections.length,2);
    assert.equal(source.connections[0],effect);
    assert.ok(source.connections[1] instanceof h.AudioWorkletNode);
    assert.deepEqual(effect.connections,[destination]);
    assert.equal(h.adjust().text.level,100);
    for(const [op,level,expected] of [['set',34,34],['toggle',null,0],['toggle',null,34],['set',0,0],['toggle',null,34],['set',100,100]]){
      assert.equal(h.adjust(op,{level}).text.level,expected);
      assert.equal(h.adjust().text.level,expected);
      assert.deepEqual(h.automations.slice(-2),[['hold',6],['ramp',expected/100,6.015]]);
    }
    await h.call({type:'offscreen-stop'});
    assert.ok(effect.stopped&&source.stopped&&h.contexts[0].closed);
    assert.equal(h.adjust('toggle').ok,false);
  });
}
test('only own popup, matching tab and current session may change volume',async()=>{
  const h=graph();
  await h.start();
  for(const sender of [{},{...h.popup,id:'other'},{...h.popup,url:'https://example.invalid/'},{...h.popup,url:h.popup.url+'?fake'}])
    assert.equal(h.adjust('set',{level:9},sender),undefined);
  for(const level of [NaN,-5,101,null,undefined,1.1,'50',Infinity])
    assert.equal(h.adjust('set',{level}).ok,false);
  for(const opt of [{tabId:8},{tabId:'9'},{session:'old'},{session:null}])
    assert.equal(h.adjust('toggle',opt).ok,false);
  assert.equal(h.adjust('fake').ok,false);
  assert.equal(h.automations.length,0);
  h.adjust('set',{level:70});
  await h.call({type:'offscreen-reset',session:'B'});
  assert.equal(h.adjust('toggle').ok,false);
  assert.equal(h.adjust('read').text.level,70);
  assert.equal(h.adjust('toggle',{session:'B'}).text.level,0);
  await h.start('C');
  assert.equal(h.adjust('read').text.level,100);
  assert.equal(h.adjust('toggle',{session:'B'}).ok,false);
});
test('rapid slider changes replace scheduled ramps on older audio engines',async()=>{
  const h=graph(false);await h.start();
  for(let level=1;level<=90;level++)h.adjust('set',{level});
  assert.equal(h.adjust().text.level,90);
  assert.deepEqual(h.automations.slice(-3),[['cancel',6],['anchor',.89,6],['ramp',.90,6.015]]);
});
