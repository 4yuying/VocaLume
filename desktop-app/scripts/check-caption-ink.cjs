// Evaluate actual painted glyphs, not only computed foregrounds and DOM ranges.
// Compare the same font with outlines off and on in a disposable profile.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { _electron } = require('playwright')
const output = path.resolve(process.argv[2] || 'ui-ink')
const profile = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'vl-ink-'))
const report = {platform: process.platform, rows: [], failures: []}
fs.mkdirSync(output, {recursive:true})
async function run() {
  const app = await _electron.launch({
    args:[path.join(__dirname, '../e2e/isolated-bootstrap.cjs'), '--user-data-dir='+profile,
      '--disable-background-networking','--disable-gpu','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'],
    env:{...process.env,JTL_UI_PROFILE:profile, JTL_UI_TEST_COMPANION:'0',
      SKIP_ONBOARDING:'1', JTL_UI_BUILD:process.env.UI_PACKAGED_MAIN || ''},timeout:180000
  })
  try {
    let page
    for(let i=0;i<450&&!page;i++) {
      page=app.windows().find(w=>w.url().endsWith('/index.html'))
      if(!page)await new Promise(resolve=>setTimeout(resolve,100))
    }
    assert(page)
    page.setDefaultTimeout(90000)
    await page.waitForSelector('.translation-switch[aria-disabled=false]')
    await app.evaluate(({BrowserWindow})=>{
      const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/index.html'))
      win.setSize(980,760)
      win.webContents.setBackgroundThrottling(false)
    })
    const select=page.locator('.interface-language select')
    await page.click('#settings-tab-subtitles')
    const panel=page.locator('#settings-panel-subtitles')
    async function change(selector,n,value) {
      await panel.locator(selector).nth(n).evaluate((el,v)=>{
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,String(v))
        el.dispatchEvent(new Event('input',{bubbles:true}))
        el.dispatchEvent(new Event('change',{bubbles:true}))
      },value)
    }
    async function sample(name,expected) {
      const data=await page.evaluate(async()=>{
        await document.fonts.ready
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
        const rows=[...document.querySelectorAll('#settings-panel-subtitles .caption-sample > div')].map(el=>{
          const range=document.createRange()
          range.selectNodeContents(el)
          const {x,y,width,height}=range.getBoundingClientRect()
          const style=getComputedStyle(el)
          return {x,y,width,height, text:el.textContent, color:style.color.match(/[0-9]+/g).map(Number),
            size:style.fontSize,stroke:style.webkitTextStroke,order:style.paintOrder,shadow:style.textShadow}
        })
        return {rows,width:innerWidth,height:innerHeight}
      })
      assert.equal(data.rows.length,2)
      assert.deepEqual(data.rows.map(r=>r.color),expected)
      const result=await app.evaluate(async({BrowserWindow},data)=>{
        const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/index.html'))
        const image=await win.capturePage(), png=image.toPNG(), b=image.toBitmap()
        const w=png.readUInt32BE(16),h=png.readUInt32BE(20)
        const sx=w/data.width,sy=h/data.height
        return {bytes:png.toString('base64'), rows:data.rows.map(r=>{
          let count=0,total=0
          for(let y=Math.ceil(r.y*sy);y<(r.y+r.height)*sy;y++)
            for(let x=Math.ceil(r.x*sx);x<(r.x+r.width)*sx;x++) {
              const k=(y*w+x)*4
              if (Math.max(...r.color.map((c,i)=>Math.abs(c-b[k+2-i])))<58) count++
              total++
            }
          return {...r,count,total,fraction:count/total}
        })}
      },data)
      report.rows.push({name,rows:result.rows})
      if(name.startsWith('zh-TW-'))fs.writeFileSync(path.join(output,name+'.png'),Buffer.from(result.bytes,'base64'))
      return result.rows
    }
    for (const lang of ['zh-TW','en','ja','ko','zh-CN']) {
      await select.selectOption(lang)
      await page.waitForFunction(lang=>document.documentElement.lang===lang,lang)
      for (const size of [22,14]) {
        const custom=size===14
        const expected=custom?[[255,195,85],[130,225,255]]:[[255,255,255],[255,255,255]]
        await change('input[type=range]',0,size)
        await change('input[type=color]',0,custom?'#ffc355':'#ffffff')
        await change('input[type=color]',1,custom?'#82e1ff':'#ffffff')
        await change('input[type=color]',2,custom?'#330d28':'#000000')
        const enabled=panel.locator('.settings-check input[type=checkbox]').first()
        if(await enabled.isChecked())await enabled.click()
        const baseline=await sample(lang+'-'+size+'-off',expected)
        assert(baseline.every(r=>r.shadow==='none' && r.fraction>.006))
        await enabled.click()
        for(const width of [1,4]) {
          await change('input[type=range]',1,width)
          const name=lang+'-'+size+'-'+width
          const current=await sample(name,expected)
          for(const [i,row] of current.entries()) {
            if(row.shadow==='none' || row.count<baseline[i].count*.80)
              report.failures.push({name,i,baseline:baseline[i].count,actual:row.count})
          }
        }
      }
    }
  } finally { await app.close() }
}
run().catch(e=>report.failures.push(e.stack)).finally(()=>{
  fs.writeFileSync(path.join(output,'ink.json'),JSON.stringify(report,null,2))
  console.log('Pairs',report.rows.length,'Failures',report.failures.length)
  if(report.failures.length)process.exitCode=1
})
