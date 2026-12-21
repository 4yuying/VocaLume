import {build} from 'esbuild'
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const dir=process.env.B+'/直播進階版/source/desktop-app'
await build({entryPoints:[dir+'/src/main/plamo-3-prompt.ts'],outfile:'prompt.mjs',bundle:true,external:['node-llama-cpp'],platform:'node',format:'esm'})
const {buildPlamo3Parts}=await import('./prompt.mjs')
const data=JSON.parse(readFileSync(process.env.D+'/validation/V9.json'))
const job=(id,text,from='en',to='zh',glossary)=>({id,text,from,to,
 parts:buildPlamo3Parts(text,from,to,glossary).map(s=>typeof s==='string'?[s,false]:[s.special,true]),
 limit:Math.min(512,Math.max(64,text.length*4+32))})
const jobs=data.requests.map(m=>job(m.id,m.text,...m.direction.split('-'),m.glossary))
const head=jobs[23], all=jobs.slice(23)
assert.equal(all.length,42)
assert.equal(all[0].text,data.pages.find(p=>p.name==='long').rows.find(r=>r.prose).orig)
const shared=[job(501,'The committee approved the music festival on Tuesday.'),job(502,'The committee approved the museum project on Friday.')]
const mixed=[job(511,'明日は配達できません。','ja'),job(512,'The train leaves at eight.')]
const glossary=['星河','光谷'].map((target,i)=>job(521+i,'We visited Cedar on Monday.','en','zh',[{source:'Cedar',target}]))
const sets=[
 ['warm',[job(0,'こんばんは。','ja','ko')]],['single-ja',[jobs[11]]],['single-en',[jobs[2]]],
 ['all',all,true],['shared',shared],['mixed',mixed],['glossary',glossary],
 ['cancel',[{...shared[0],cancelAfter:2},shared[1]]],['reuse',shared],
 ['both',mixed.map(r=>({...r,cancelAfter:2}))],['reuseBoth',mixed]
].map(([name,jobs,firstAlone=false])=>({name,jobs,firstAlone}))
writeFileSync('inputs.json',JSON.stringify(sets,null,1))
