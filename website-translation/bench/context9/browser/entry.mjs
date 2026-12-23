// This diagnostic page is bundled for the local synthetic fixture only.
import {createTranslator} from '@sakutto/core'
import {createWllamaRuntime} from '@sakutto/runtime-wllama'
import {connectReader,modelBytes} from './transport.mjs'

const report = globalThis.pilot = {
  release:'1.15.2',sdk:'1.15.1',context:USE_PAGE_CONTEXT,requests:[],batches:[],calls:[],
  started:0,ready:0,direct:USE_SDK_LINES,errors:[],cancelled:[]
}
let runtime, pending
async function start() {
  const model = document.querySelector('input').files[0]
  if (model?.size !== modelBytes) throw Error('Requires the verified PLaMo 3 Translate 0.8B Q4_K_M file')
  report.started = Date.now()
  runtime = await createWllamaRuntime(model,{backend:'webgpu'})
  Object.assign(report,{backend:runtime.backend,parallel:runtime.parallel,ready:Date.now()})
  if (runtime.backend !== 'webgpu') throw Error('Unexpected browser fallback')
  // Observe real model calls. Do not change prompts or token budgets.
  const observed = {...runtime, async complete(request) {
    const {prompt} = request
    const call = {start:Date.now(),n:prompt.length,
      context:prompt.includes('<|plamo:tag|>context'),glossary:prompt.includes('<|plamo:tag|>glossary'),
      src:/<\|plamo:tag\|>input<\|plamo:key\|>lang<\|plamo:val\|>(en|ja)<\|plamo:msg\|>/.exec(prompt)?.[1],
      traditional:prompt.includes('<|plamo:tag|>output<|plamo:key|>lang<|plamo:val|>zh-hant<|plamo:msg|>')}
    report.calls.push(call)
    try {return await runtime.complete(request)}
    finally {call.end = Date.now()}
  }}
  return createTranslator({runtime:observed})
}
chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'pilot-local' || port.sender?.id !== chrome.runtime.id || port.sender?.tab) return
  connectReader(port,() => pending ??= start(),report)
})
globalThis.disposePilot = async () => {await runtime?.dispose()}
