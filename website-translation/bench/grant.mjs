import {chromium} from 'playwright'
import {resolve} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
const ext=resolve('sak')
const ctx=await chromium.launchPersistentContext(resolve('officialBase'),{channel:'chromium',headless:false,timeout:125000,locale:'zh-TW',args:['--use-mock-keychain','--disable-component-update','--disable-background-networking','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND','--disable-extensions-except='+ext,'--load-extension='+ext]})
try{
 const sw=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker')
 const id=new URL(sw.url()).hostname
 const p=await ctx.newPage()
 await p.goto(new URL('manifest.json',sw.url()).href)
 await p.bringToFront()
 console.log('ready')
 console.log(await Promise.race([p.evaluate(()=>chrome.permissions.request({origins:['https://example.invalid/*']})),wait(100000).then(()=>false)]))
 console.log(await p.evaluate(()=>chrome.permissions.getAll()))
} finally{await ctx.close()}
