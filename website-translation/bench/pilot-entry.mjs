// Isolated experiment only. Uses the public SDK and local verified assets.
import {createTranslator} from '@sakutto/core'
import {createWllamaRuntime} from '@sakutto/runtime-wllama'
let engine, runtime
const jobs=new Map()
globalThis.pilot={version:'1.15.1',requests:[],errors:[],started:0}
async function load(){
 const model=document.querySelector('input').files[0]
 if(model?.size!==573126848)throw Error('No verified GGUF')
 pilot.started=Date.now()
 runtime=await createWllamaRuntime(model,{backend:'webgpu'})
 Object.assign(pilot,{backend:runtime.backend,parallel:runtime.parallel,ready:Date.now()})
 if(runtime.backend!=='webgpu')throw Error('Unexpected browser fallback')
 return createTranslator({runtime})
}
chrome.runtime.onConnect.addListener(port=>{
 if(port.name!=='pilot-local')return
 const send=msg=>{try{port.postMessage(msg)}catch{}}
 const cancel=()=>{for(const c of jobs.values())c.abort();jobs.clear()}
 port.onDisconnect.addListener(cancel)
 port.onMessage.addListener(async msg=>{
  const {op,id}=msg
  if(op==='cancel-translation')cancel()
  if(op!=='translate'){send({id,ok:true,result:{}});return}
  const entry={id,text:msg.text,start:Date.now(),direction:msg.direction}
  pilot.requests.push(entry)
  const c=new AbortController()
  jobs.set(id,c)
  try{
   const translator=await (engine??=load())
   const [src,tgt]=msg.direction.split('-')
   const opts={src,tgt:tgt==='zh'?'zh-hant':tgt,glossary:msg.youtubeGlossary||[],signal:c.signal,priority:msg.interactive?-2:0}
   let text='',last=0,done=false
   for await(const chunk of translator.translate([{id:String(id),text:msg.text}],opts)){
    c.signal.throwIfAborted()
    if(chunk.error)throw Error('Invalid result')
    if(chunk.restart)text=''
    if(chunk.textDelta){
     text+=chunk.textDelta
     if(msg.streamOutput&&Date.now()-last>75){last=Date.now();send({id,event:'text-preview',text})}
    }
    if(chunk.final!==undefined){text=chunk.final;done=true}
   }
   if(!done||!text)throw Error('Incomplete inference')
   c.signal.throwIfAborted()
   entry.end=Date.now();entry.value=text
   send({id,ok:true,result:{text}})
  }catch(e){
   pilot.errors.push([id,String(e)])
   send({id,ok:false,error:c.signal.aborted?'TRANSLATION_DISABLED':String(e)})
  }finally{jobs.delete(id)}
 })
})
globalThis.disposePilot=async()=>{await runtime?.dispose()}
