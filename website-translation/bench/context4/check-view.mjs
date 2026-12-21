import {createRequire} from 'node:module'
import {strict as assert} from 'node:assert'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
const {D,W,TMPDIR}=process.env
assert(W==='/Volumes/VLWeb471' && TMPDIR===W+'/tmp')
const {chromium}=createRequire(W+'/study4/tests.cjs')('playwright')
const bin=await chromium.launch({channel:'chromium',headless:true,env:{...process.env,HOME:W+'/study4/home',CFFIXED_USER_HOME:W+'/study4/home'},args:['--disable-background-networking','--disable-sync','--use-mock-keychain','--host-resolver-rules=MAP * ~NOTFOUND']})
try {
 const page=await bin.newPage({offline:true,viewport:{width:1140,height:820}})
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.on('request',r=>{if(!r.url().startsWith('file:'))errors.push('external request')})
 await page.goto(pathToFileURL(join(D,'validation/語境四/實測查閱.html')).href)
 for(const width of [320,390,1140]){
  await page.setViewportSize({width,height:800})
  for (const metric of ['日文','長頁','小頁重譯','冷頁','小頁','英文']) {
   await page.selectOption('#metric',metric)
   assert.equal(await page.locator('.bar').count(),3)
   assert.equal(await page.locator('#measure tr').count(),9)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
  }
  await page.selectOption('#topic','')
  await page.selectOption('#kind','all')
  assert.equal(await page.locator('article:visible').count(),36)
  assert.equal(await page.locator('.answer:visible').count(),144)
  for (const [opt,n] of Object.entries({versus:5,change:1,worse:2,title:12})) {
   await page.selectOption('#kind',opt)
   assert.equal(await page.locator('article:visible').count(),n)
  }
  await page.selectOption('#kind','change')
  assert.equal(await page.locator('article:visible').count(),await page.locator('article[data-flags~=change]').count())
  await page.selectOption('#topic','劇場')
  assert.equal(await page.locator('article:visible').count(),await page.locator('article[data-topic=劇場][data-flags~=change]').count())
  await page.selectOption('#topic','魚市')
  await page.selectOption('#kind','all')
  assert.equal(await page.locator('article:visible').count(),9)
  console.log('Local report',width,'filters and table OK')
 }
 assert.deepEqual(errors,[])
} finally {await bin.close()}
