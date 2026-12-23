import {chromium} from 'playwright'
import {strict as assert} from 'node:assert'
import {readFile,mkdtemp,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
const tmp=await mkdtemp('/Volumes/VLWeb471/study6/tmp/view-')
const report=process.argv[2]
const url='https://example.invalid/report'
const ctx=await chromium.launchPersistentContext(tmp,{headless:true,channel:'chromium',args:['--host-resolver-rules=MAP * ~NOTFOUND','--disable-background-networking','--no-first-run','--use-mock-keychain']})
const results=[],trips=[],errors=[]
try{
  const html=await readFile(report,'utf8')
  await ctx.route('**/*',route=>{
   trips.push(route.request().url())
   if(route.request().url()!==url)return route.abort()
   return route.fulfill({body:html,contentType:'text/html; charset=utf-8'})
  })
  const page=await ctx.newPage()
  page.on('pageerror',e=>errors.push(String(e)))
  await page.goto(url)
  const shown=page.locator('article:visible')
  assert.equal(await shown.count(),36)
  for(const width of [320,390,768,1024,1280]){
    await page.setViewportSize({width,height:800})
    await page.locator('#reset').click()
    const geometry=await page.evaluate(()=>({outer:innerWidth,scroll:document.documentElement.scrollWidth,overflow:[...document.querySelectorAll('article,.metric,.line,.score,.track')].filter(e=>e.scrollWidth>e.clientWidth+1).length}))
    assert.equal(geometry.outer,geometry.scroll)
    assert.equal(geometry.overflow,0)
    await page.selectOption('#language','ja');assert.equal(await shown.count(),18)
    await page.selectOption('#language','en');assert.equal(await shown.count(),18)
    await page.selectOption('#group','misses');const misses=await shown.count()
    await page.fill('#search','XYZNonexistent');assert.equal(await shown.count(),0)
    await page.locator('#reset').click();assert.equal(await shown.count(),36)
    if(width===390||width===1280){await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:join(tmp,'view-'+width+'.png')})}
    results.push({...geometry,misses})
  }
  assert.deepEqual(errors,[]);assert.deepEqual(trips,[url])
  await writeFile(join(tmp,'results.json'),JSON.stringify({results,trips,errors},null,2))
  console.log(tmp,results)
}finally{await ctx.close()}
