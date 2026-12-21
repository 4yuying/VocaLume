import {createRequire} from 'node:module'
import {strict as assert} from 'node:assert'
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
const {D,W,TMPDIR}=process.env
assert(W==='/Volumes/VLWeb471' && TMPDIR===W+'/tmp')
const {chromium}=createRequire(W+'/study5/tests.cjs')('playwright')
const bin=await chromium.launch({channel:'chromium',headless:true,env:{...process.env,HOME:W+'/study5/home',CFFIXED_USER_HOME:W+'/study5/home'},args:['--disable-background-networking','--disable-sync','--use-mock-keychain','--host-resolver-rules=MAP * ~NOTFOUND']})
try {
 const page=await bin.newPage({offline:true,viewport:{width:1140,height:820}})
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.on('request',r=>{if(!r.url().startsWith('file:'))errors.push('external request')})
 await page.goto(pathToFileURL(join(D,'validation/語境五/實測查閱.html')).href)
 for(const width of [320,390,1140]){
  await page.setViewportSize({width,height:800})
  for (const metric of ['日文','長頁','小頁重譯','冷頁','小頁','英文']) {
   await page.selectOption('#metric',metric)
   assert.equal(await page.locator('.bar').count(),3)
   assert.equal(await page.locator('#measure tr').count(),9)
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
  }
  await page.selectOption('#topic','')
  for(const [which,expected] of [['quiet','1173'],['primary','1223']]) {
   await page.selectOption('#round',which)
   for(const item of ['冷頁','英文','長頁','小頁','小頁重譯','日文']){
    await page.selectOption('#metric',item)
    assert.equal(await page.locator('#summary tr').count(),3)
    assert.equal(await page.locator('#measure tr').count(),9)
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
   }
   assert.equal(await page.locator('#summary tr').nth(1).locator('td').last().textContent(),expected)
  }
  await page.selectOption('#kind','all')
  assert.equal(await page.locator('article:visible').count(),36)
  assert.equal(await page.locator('.answer:visible').count(),144)
  for (const opt of ['versus','change','worse','title','dispute','loss']) {
   const n=await page.locator('article[data-flags~='+opt+']').count()
   await page.selectOption('#kind',opt)
   assert.equal(await page.locator('article:visible').count(),n)
  }
  await page.selectOption('#kind','change')
  assert.equal(await page.locator('article:visible').count(),await page.locator('article[data-flags~=change]').count())
  await page.selectOption('#topic','植物染')
  assert.equal(await page.locator('article:visible').count(),await page.locator('article[data-topic=植物染][data-flags~=change]').count())
  await page.selectOption('#topic','泳池')
  await page.selectOption('#kind','all')
  assert.equal(await page.locator('article:visible').count(),9)
  console.log('Local report',width,'filters and table OK')
 }
 assert.deepEqual(errors,[])
} finally {await bin.close()}
