import {build} from 'esbuild'
import {chromium} from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
if(process.env.PLAMO_AUTH!=='isolated')throw Error('Explicit UI agreement required')
const ext=path.resolve('sak'), user=path.resolve('officialBase')
const importer=await build({stdin:{contents:`import {importModelFile} from '@/engine/model/import-export'
import {OpfsModelFileStore} from '@/engine/model/file-store'
import {DEFAULT_MODEL_ID} from '@sakutto/models/catalog'
globalThis.importLocal=async file=>importModelFile({file,modelId:DEFAULT_MODEL_ID,store:await OpfsModelFileStore.open(),signal:new AbortController().signal})`,resolveDir:process.cwd()},write:false,bundle:true,platform:'browser',
 alias:{'@':path.resolve('upstream/src'),'@sakutto/core':path.resolve('upstream/packages/core/src'),'@sakutto/models':path.resolve('upstream/packages/models/src')},define:{'import.meta.env':'{}'}})
const ctx=await chromium.launchPersistentContext(user,{channel:'chromium',headless:true,locale:'zh-TW',args:['--use-mock-keychain','--disable-component-update','--disable-background-networking','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND','--disable-extensions-except='+ext,'--load-extension='+ext]})
try{
const sw=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker')
console.log(sw.url())
ctx.on('request',r=>{if(r.url().startsWith('http'))console.log('request',r.url().slice(0,120))})
await wait(500)
const p=ctx.pages().find(p=>p.url().includes('/onboarding.html'))||await ctx.newPage()
const onboarding=new URL('onboarding.html',sw.url()).href
await p.goto(onboarding)
await wait(700)
const inspect=()=>p.evaluate(()=>chrome.runtime.sendMessage({type:'model:inspect',modelId:'plamo-3-translate-0.8b-q4_k_m'}))
console.log(await inspect())
if((await inspect())?.state==='absent' || process.env.IMPORT){
 await p.evaluate(importer.outputFiles[0].text)
 await p.evaluate(()=>{const i=document.createElement('input');i.type='file';i.id='local-gguf';document.body.append(i)})
 await p.locator('#local-gguf').setInputFiles(process.env.M)
 console.log(await p.evaluate(()=>globalThis.importLocal(document.querySelector('#local-gguf').files[0])))
 await p.reload()
 await wait(950)
}
console.log((await p.locator('body').innerText()).slice(-800))
const button=p.locator('button[aria-describedby=start-notice]')
if(await button.count() && !(await sw.evaluate(async()=> (await chrome.storage.local.get('settings')).settings?.consent))){
 const notice=await p.locator('#start-notice').innerText()
 if(!/PLaMo (Community License|社群授權)/u.test(notice))throw Error(notice)
 const browser=p.locator('input[value=browser]')
 if(await browser.count())await browser.check()
 await button.click()
 await wait(2500)
 console.log((await p.locator('body').innerText()).slice(-450))
}
console.log(await inspect())
console.log(await sw.evaluate(async()=>{
 const {settings}=await chrome.storage.local.get('settings')
 if(settings?.consent?.license!=='plamo-community')throw Error('No consent')
 await chrome.storage.local.set({settings:{...settings,display:'bilingual',selectionReplace:true,targetLanguage:'zh-hant'}})
 return [settings.consent,await chrome.permissions.getAll()]
}))
console.log('request isolated fixture')
console.log(await Promise.race([p.evaluate(()=>chrome.permissions.request({origins:['https://example.invalid/*']})),wait(3500).then(()=>false)]))
console.log(await sw.evaluate(()=>chrome.permissions.getAll()))
} finally{await ctx.close()}
