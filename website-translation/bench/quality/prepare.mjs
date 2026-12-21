import {build} from 'esbuild'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
const {W,D}=process.env
const work=W+'/quality-dev', src=W+'/upstream/packages/core/src/engine'
const bundle=async(path,name)=>{
 const outfile=work+'/'+name+'.mjs'
 await build({entryPoints:[path],outfile,bundle:true,platform:'node',external:['node-llama-cpp'],format:'esm'})
 return import(pathToFileURL(outfile))
}
const {buildPlamo3Parts}=await bundle(work+'/desktop-app/src/main/plamo-3-prompt.ts','prompt-v')
const {buildTranslationPrompt}=await bundle(src+'/prompt/pfml3.ts','prompt-s')
const {chunkForTranslation}=await bundle(src+'/text/sentences.ts','chunk-s')
await import(pathToFileURL(work+'/extension/reader/text-tools.js'))
const T=globalThis.VocaLumeReaderText
const extra=process.argv.includes('--extra')
const input=JSON.parse(fs.readFileSync(D+'/bench/quality/'+(extra?'extra':'dev')+'.json'))
const tests=[],audit=[]
for(const [i,[lang,title,original]] of input.entries()){
 const from=T.directionFor(original,'zh',lang).split('-')[0]
 assert.equal(lang,from)
 const vChunks=T.readerParts(original,lang==='en'?420:230),sChunks=chunkForTranslation(original)
 const getParts=(text,context='',auto=false)=>{
  const parts=buildPlamo3Parts(text,lang,'zh',T.readingTerms(text,lang+'-zh',title,[],false)).map(x=>typeof x==='string'?[x,false]:[x.special,true])
  if(auto)for(const p of parts)if(p[1])p[0]=p[0].replace('<|plamo:key|>lang<|plamo:val|>'+lang+'<|plamo:msg|>','<|plamo:msg|>')
  if(context)parts.splice(1,0,['<|plamo:tag|>context<|plamo:msg|>',true],[context,false])
  return parts
 }
 const vPrompt=getParts(original).map(x=>x[0]).join('')
 const sPrompt=buildTranslationPrompt({text:original,src:lang,tgt:'zh-hant'})
 audit.push({id:i+1,lang,vChunks,sChunks,vPrompt,sPrompt,same:vPrompt===sPrompt})
 const sentences=Array.from(new Intl.Segmenter(lang,{granularity:'sentence'}).segment(original),s=>s.segment.trim())
 for(const [name,chunks,context,auto]of extra?[['base',vChunks,'',false],['heading',vChunks,title,false],['tw',vChunks,'台灣讀者閱讀的文章。',false],['article',vChunks,'文章標題：'+title,false],['regional',vChunks,'台灣讀者閱讀的文章。標題：'+title,false]]:[['base',vChunks,'',false],['heading',vChunks,title,false],['auto',vChunks,'',true],['sentence',sentences,'',false],['both',sentences,title,false]]){
  for(const text of chunks)tests.push({id:tests.length+1,n:i+1,name,parts:getParts(text,context,auto),limit:Math.min(512,Math.max(64,text.length*4+32))})
 }
}
fs.writeFileSync(work+(extra?'/extra.json':'/prompts.json'),JSON.stringify(tests))
fs.writeFileSync(D+'/validation/context-'+(extra?'extra-':'')+'audit.json',JSON.stringify(audit,null,2))
console.log(audit.filter(x=>x.same).length,audit.length,tests.length)
