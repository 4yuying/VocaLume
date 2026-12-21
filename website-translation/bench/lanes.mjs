// Engine-only probe. Same inputs, prompt builder, temperature and KV options.
// No Electron/worker patch and no extension requests enter this process.
import {getLlama,LlamaCompletion} from 'node-llama-cpp'
import {build} from 'esbuild'
import fs from 'node:fs'
import {resolve} from 'node:path'
import {loadavg} from 'node:os'
import {execFileSync} from 'node:child_process'
const free=()=>Number(execFileSync('/usr/bin/memory_pressure',['-Q'],{encoding:'utf8'}).match(/(\d+)%/)?.[1]||0)
const D=process.env.D, name=process.argv[2]||'lanes'
const file=D+'/validation/'+name+'.json'
const report={runs:[],date:new Date(),load:loadavg()}
const save=()=>fs.writeFileSync(file,JSON.stringify(report,null,1))
await build({entryPoints:[D+'/source/desktop-app/src/main/plamo-3-prompt.ts'],outfile:'lanes/prompt.mjs',bundle:true,external:['node-llama-cpp'],platform:'node',format:'esm'})
const {buildPlamo3Prompt}=await import('file://'+resolve('lanes/prompt.mjs'))
const data=JSON.parse(fs.readFileSync(D+'/validation/V1.json'))
const from=name=>data.pages.find(j=>j.name===name).rows.filter(r=>r.prose)
const sets=[['ja',from('ja')],['en',from('long').slice(0,5)]]
const llama=await getLlama({gpu:'metal',maxThreads:4,build:'never',skipDownload:true})
const model=await llama.loadModel({modelPath:process.env.M})
report.gpu=llama.gpu;report.gpuLayers=model.gpuLayers
const stop=[model.tokenize('<|plamo:tag|>',true),model.tokenize('<|plamo:bos|>',true)]
const run=async(s,task,signal)=>{
 const prompt=await buildPlamo3Prompt(task.orig,task.src,'zh')
 const r=await s.generateCompletionWithMeta(prompt,{signal,customStopTriggers:stop,maxTokens:512,temperature:0})
 return {value:r.response,stop:r.metadata.stopReason}
}
const label={orig:'駅の正面で待っています。',src:'ja'}
try{
 for(const n of [1,2,4,4,2,1]){
  const headroom=free()
  if(n>1&&headroom<20){report.skipped??=[];report.skipped.push({n,headroom});save();continue}
  const ctx=await model.createContext({sequences:n,threads:4,contextSize:2048,flashAttention:true,experimentalKvCacheKeyType:'Q8_0',experimentalKvCacheValueType:'Q8_0'})
  try{
   const slots=Array.from({length:n},()=>new LlamaCompletion({contextSequence:ctx.getSequence(),autoDisposeSequence:true}))
   await Promise.all(slots.map(slot=>run(slot,label)))
   for(const [src,rows] of sets){
    const start=performance.now(),results=[]
    let next=0,rss=0
    await Promise.all(slots.map(async(slot,lane)=>{
     while(next<rows.length){
      const i=next++,task={orig:rows[i].orig,id:rows[i].k,src},signal=AbortSignal.timeout(30000)
      results[i]={lane,...task,...await run(slot,task,signal),ms:Math.round(performance.now()-start)}
      rss=Math.max(rss,process.memoryUsage.rss())
     }
    }))
    const row={n,src,headroom,load:loadavg(),first:results[0].ms,full:Math.max(...results.map(x=>x.ms)),rss,results}
    console.log(n,src,row.first,row.full,rss);report.runs.push(row);save()
   }
   if(n===2&&!report.cancel){
    const controller=new AbortController()
    const cancelled=run(slots[0],{orig:sets[1][1][1].orig,src:'en'},controller.signal).then(()=>false,()=>true)
    const sibling=run(slots[1],label)
    setTimeout(()=>controller.abort(),35)
    report.cancel={aborted:await cancelled,sibling:await sibling,reuse:await run(slots[0],label)}
    save()
   }
   for(const slot of slots)slot.dispose()
  }finally{await ctx.dispose()}
 }
}finally{await model.dispose();await llama.dispose();save()}
