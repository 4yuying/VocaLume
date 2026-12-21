import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
const {W,D}=process.env
const {build}=await import(pathToFileURL(W+'/node_modules/esbuild/lib/main.js'))
await build({entryPoints:[W+'/study4/desktop-app/src/main/plamo-3-prompt.ts'],outfile:W+'/study5/prompt.mjs',bundle:true,external:['node-llama-cpp'],platform:'node',format:'esm'})
const {buildPlamo3Parts}=await import(pathToFileURL(W+'/study5/prompt.mjs'))
const rows=readFileSync(D+'/bench/context5/development.tsv','utf8').trim().split('\n')
const items=[]
for(const [i,row] of rows.entries()){
 const [from,h,prev,text]=row.split('\t')
 for (const [label,opt] of Object.entries({solo:'',last:prev,...(from==='ja'?{title:h+'。'}:{})})){
  const parts=buildPlamo3Parts(text,from,'zh',undefined,{pageHeading:opt}).map(s=>typeof s==='string'?[s,false]:[s.special,true])
  if(parts.some(x=>x[0].includes('tag|>context'))!==!!opt || !parts.some(x=>x[0]==='zh-hant'))throw Error('Bad prompt '+i+' '+label+' '+JSON.stringify(parts))
  items.push({id:items.length+10,n:i+1,label,text,parts,limit:250})
 }
}
console.log(JSON.stringify(items))
