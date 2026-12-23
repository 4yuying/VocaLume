import {chromium} from 'playwright';import fs from 'node:fs'
const b=await chromium.launch({executablePath:process.env.CHROME,headless:true,args:['--headless=new',...(process.argv[2]==='mute'?['--mute-audio']:[]),'--autoplay-policy=no-user-gesture-required']})
const p=await b.newPage();await p.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<video></video>'}));await p.goto('https://live.example.test/')
console.log(process.argv[2]||'normal',JSON.stringify(await p.evaluate(async b64=>{
 const out=[];
 for(const [how,vol] of [['before',1],['before',.5],['before',.0001],['before',0],['after',.5],['after',.01],['after',.0001],['swap',.0001]]){
  document.body.innerHTML='<video></video>';const v=document.querySelector('video');v.src=URL.createObjectURL(new Blob([Uint8Array.from(atob(b64),x=>x.charCodeAt(0))],{type:'audio/wav'}));await new Promise(r=>v.onloadedmetadata=r)
  if(how==='before')v.volume=vol
  const t=v.captureStream().getAudioTracks()[0]
  let track=t;await v.play();if(!track)track=v.captureStream().getAudioTracks()[0]
  if(!track){out.push([how,vol,'no track']);continue}
  if(how!=='before'){await new Promise(r=>setTimeout(r,150));v.volume=vol}
  const rd=new MediaStreamTrackProcessor({track}).readable.getReader();let peak=0,n=0;const end=Date.now()+2200
  while(Date.now()<end){const x=await Promise.race([rd.read(),new Promise(r=>setTimeout(()=>r({late:1}),400))]);if(x.late||x.done)continue;const f=x.value,a=new Float32Array(f.numberOfFrames);f.copyTo(a,{planeIndex:0,format:'f32-planar'});for(const y of a)peak=Math.max(peak,Math.abs(y));n++;f.close()}
  out.push([how,vol,+peak.toFixed(5),n]);v.pause()
 }
 return out},fs.readFileSync('sample.wav').toString('base64'))));await b.close()
