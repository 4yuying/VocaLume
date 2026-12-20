// Model-level language-tag check, separate from the App's language picker.
import {resolve,join} from 'node:path'
import {readFile,writeFile} from 'node:fs/promises'
import {homedir} from 'node:os'
import {build} from 'esbuild'
import {getLlama, LlamaCompletion} from 'node-llama-cpp'
const output=process.argv[2]
if (!output) throw Error('Pass an output JSON path')
const promptModule=await build({entryPoints:['src/main/plamo-3-prompt.ts'],bundle:true,platform:'node',format:'esm',
  write:false,plugins:[{name:'runtime-module',setup(b){
    b.onResolve({filter:/^node-llama-cpp$/},()=>({path:import.meta.resolve('node-llama-cpp'),external:true}))
  }}]})
const {buildPlamo3Prompt}=await import('data:text/javascript;base64,'+Buffer.from(promptModule.outputFiles[0].contents).toString('base64'))
const [, ,source]=JSON.parse(await readFile('scripts/translation-unseen.json','utf8')).at(-1)
const gguf=join(homedir(),'Library/Application Support/live-translate/models/gguf/plamo-3-translate-0.8b-Q4_K_M.gguf')
const backend=await getLlama({gpu:'auto',maxThreads:4,build:'never',skipDownload:true})
try {
  const model=await backend.loadModel({modelPath:gguf})
  const context=await model.createContext({contextSize:2048,threads:4,flashAttention:true,experimentalKvCacheKeyType:'Q8_0',experimentalKvCacheValueType:'Q8_0'})
  const completion=new LlamaCompletion({contextSequence:context.getSequence()})
  const rows=[]
  for(const target of ['zh-Hant','zh-Hans']){
    const prompt=await buildPlamo3Prompt(source,'ja',target)
    const translation=await completion.generateCompletion(prompt,{temperature:0,maxTokens:128,customStopTriggers:['<|plamo:tag|>','<|plamo:bos|>'].map(s=>model.tokenize(s,true))})
    rows.push({source,target,translation,gpu:backend.gpu})
  }
  await writeFile(resolve(output),JSON.stringify(rows,null,2))
  console.log(rows)
} finally { await backend.dispose() }
