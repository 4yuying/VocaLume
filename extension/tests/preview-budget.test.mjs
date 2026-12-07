import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PreviewBudget} from '../preview-budget.mjs';
import {SpeechWindows} from '../streaming.mjs';

test('slow recognition receives actual idle time, including when a decode exceeds 2.5 seconds',()=>{
 const b=new PreviewBudget();assert.equal(b.remainingMs(0),0);
 b.complete(5000,5000);
 assert.ok(b.intervalMs()>5800);
 assert.ok(b.remainingMs(5000)>880);
 assert.equal(b.remainingMs(10000),0);
 assert.ok(b.remainingMs(5000,{previewDutyCycle:.4})>=7500);
 assert.equal(b.intervalMs({previewsPaused:true}),Infinity);
 assert.equal(b.remainingMs(90000,{previewsPaused:true}),Infinity);
});

test('sustained slow recognition reduces optional load before a thermal warning',()=>{
 const b=new PreviewBudget();b.complete(2600,2600);
 assert.equal(b.dutyCycle(),.65);assert.equal(b.intervalMs(),4000);
 assert.ok(b.remainingMs(2600)>1300);
 assert.equal(b.dutyCycle({previewDutyCycle:.4}),.4);
 for(let i=0;i<20;i++)b.complete(100,3000+i*500);
 assert.equal(b.dutyCycle(),.85);
});

test('brief inference keeps normal responsiveness, and invalid timings do not poison the budget',()=>{
 const b=new PreviewBudget();b.complete(10,100);
 assert.equal(b.remainingMs(100),0);assert.equal(b.intervalMs(),500);
 b.complete(NaN,200);b.complete(-1,200);
 assert.equal(b.intervalMs(),500);
 assert.equal(b.remainingMs(100,{previewFloorMs:900}),890);
});

test('unchanged words reduce only optional refreshes; new words, finals and seeks reset that limit',()=>{
 const b=new PreviewBudget();b.complete(300,500);
 for(const text of ['今日は行きません','今日は、行きません。','今日は行きません…'])b.observeSource(text);
 assert.equal(b.intervalMs(),900);assert.ok(b.remainingMs(500)>=600);
 b.observeSource('今日は行きませんでした。');assert.equal(b.intervalMs(),500);
 for(let i=0;i<8;i++)b.observeSource('同じ文章です。');assert.equal(b.intervalMs(),1100);
 b.observeSource('同じ文章です。',true);assert.equal(b.intervalMs(),500);
 b.observeSource('同じ文章です。');b.resetSource();assert.equal(b.intervalMs(),500);
});

test('pausing previews retains all final acoustic utterances and flushes the last one',()=>{
 const windows=new SpeechWindows();windows.sentenceMode=true;windows.maxSamples=320000;
 const jobs=[],frame=new Float32Array(512).fill(.1);
 for(let utterance=0;utterance<3;utterance++){
  for(let i=0;i<45;i++){const job=windows.push(frame,.9,Infinity);if(job)jobs.push(job);}
  for(let i=0;i<45;i++){const job=windows.push(frame,0,Infinity);if(job)jobs.push(job);}
 }
 for(let i=0;i<30;i++)windows.push(frame,.9,Infinity);
 jobs.push(windows.finish());
 assert.equal(jobs.length,4);assert.ok(jobs.every(j=>j.final&&j.audio.length>0));
 assert.deepEqual(jobs.map(j=>j.utteranceId),[1,2,3,4]);
});

test('power saving spaces rolling previews to one a second and leaves admission alone',()=>{
 const normal=new PreviewBudget(),saving=new PreviewBudget({powerSave:true});
 for(const b of [normal,saving])b.complete(10,100);
 assert.equal(normal.intervalMs(),500);assert.equal(saving.intervalMs(),1000);
 assert.equal(saving.remainingMs(100),normal.remainingMs(100));
 assert.equal(saving.remainingMs(100,{previewFloorMs:900}),normal.remainingMs(100,{previewFloorMs:900}));
 assert.equal(saving.intervalMs({previewFloorMs:2500}),2500);
 assert.equal(saving.intervalMs({previewsPaused:true}),Infinity);
 const slow=new PreviewBudget({powerSave:true});slow.complete(2600,2600);assert.equal(slow.intervalMs(),4000);
 saving.powerSave=false;assert.equal(saving.intervalMs(),500);
});

test('power saving halves rolling previews but still hears a guided caption at its pause',()=>{
 const frame=new Float32Array(512).fill(.1),frames=seconds=>Math.round(seconds*16000/512);
 const hear=(windows,seconds,probability,interval)=>{
  const jobs=[];for(let i=0;i<frames(seconds);i++){const job=windows.push(frame,probability,interval,true);if(job)jobs.push(job);}return jobs;
 };
 const rolling=interval=>{const windows=new SpeechWindows({shortCues:true});hear(windows,.5,.01,interval);return hear(windows,4,.9,interval).length;};
 const normal=rolling(.5),saving=rolling(1);
 assert.ok(saving>0&&saving*2<=normal+1,`${saving} previews with power saving, ${normal} without`);
 // The last words of a guided caption are heard after a short pause, sooner
 // than the one-second spacing, so the caption can end on time.
 const windows=new SpeechWindows({shortCues:true});
 hear(windows,.5,.01,1);assert.equal(hear(windows,1.5,.9,1).length,1);
 windows.hint('今日は買い物に行きました',windows.utterance,windows.id,windows.clock,{pauseSamples:20000});
 assert.equal(hear(windows,.1,.9,1).length,0);
 const heard=hear(windows,.25,.01,1);
 assert.equal(heard.length,1);assert.equal(heard[0].final,false);
});
