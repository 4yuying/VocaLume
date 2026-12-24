// Run after npm run build. Uses the real main, preload and renderer, with an
// empty Electron profile. No live engine, companion, updater or global shortcuts.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { _electron: electron } = require('playwright')
const output = path.resolve(process.argv[2] || 'ui-results')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vocalume-ui-'))
const report = { platform: process.platform, screens: [], failures: [] }
fs.mkdirSync(output, { recursive: true })

function inspect() {
  const tabs = [...document.querySelectorAll('[role=tab]')]
  const problems = []
  const labels = tabs.map(el => {
    const span = el.querySelector('span') || el
    const rect = el.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
    if (!el.contains(hit) || rect.left < -1 || rect.right > innerWidth + 1 ||
        el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) problems.push('tab: ' + el.innerText)
    const range = document.createRange()
    range.selectNodeContents(span)
    const rows = [...range.getClientRects()].map(r => [r.x,r.y,r.width].map(Math.round))
    if (rows.some(([x,,w]) => x < rect.left - 1 || x+w > rect.right + 1)) problems.push('label: ' + el.innerText)
    return { label: el.innerText.replace(/\s+/g, ' '), width: el.clientWidth, rows }
  })
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let node
  while ((node = walker.nextNode())) {
    const el = node.parentElement
    // Closed disclosure text can have layout rectangles as narrow as the
    // summary icon. Measure it separately when the user can actually see it.
    if (!el || !el.checkVisibility() || !el.getClientRects().length || el.closest('select,textarea,[hidden],script,style,legend')) continue
    for (const match of node.textContent.matchAll(/[A-Za-z]{2,32}/g)) {
      range.setStart(node, match.index)
      range.setEnd(node, match.index + match[0].length)
      const lines = new Set([...range.getClientRects()].filter(r=>r.width).map(r => Math.round(r.top)))
      if (lines.size > 1) problems.push('word: ' + match[0])
    }
  }
  for (const el of document.querySelectorAll('html,body,.settings-shell,.settings-layout,.settings-content,[role=tabpanel],.inspector,.workspace-canvas,.settings-tabs,button,label,summary')) {
    if (el.clientWidth && el.scrollWidth > el.clientWidth + 1) problems.push('overflow: ' + (el.id || el.className || el.tagName + ' ' + el.innerText.slice(0,40)))
  }
  const panel = document.querySelector('[role=tabpanel]:not([hidden])')
  const content = document.querySelector('.settings-content')
  const footer = document.querySelector('.settings-footer')
  if (footer?.getClientRects().length && getComputedStyle(content).overflowY==='visible' &&
      panel.getBoundingClientRect().bottom>footer.getBoundingClientRect().top+2) problems.push('covered by footer')
  for(const el of document.querySelectorAll('.device-suffix')) {
    if(el.getClientRects().length>1) problems.push('split device suffix')
  }
  const automatic = document.querySelector('.interface-language option[value=auto]').textContent
  const expected = { en:'Automatic', 'zh-TW':'自動', 'zh-CN':'自动', ja:'自動', ko:'자동' }
  if (automatic !== expected[document.documentElement.lang]) problems.push('automatic: ' + automatic)
  for (const el of document.querySelectorAll('.fitting-select > span')) {
    if (el.clientWidth && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)) problems.push('long option')
  }
  const sw = document.querySelector('.translation-switch')
  const sr = sw.getBoundingClientRect()
  if (!sw.contains(document.elementFromPoint(sr.x + sr.width / 2, sr.y + sr.height / 2))) problems.push('power switch')
  const reset = panel.querySelector('button[data-action="reset-position"]')
  const resetSize = reset && { label:reset.innerText, client:reset.clientWidth, scroll:reset.scrollWidth }
  return { resetSize, automatic, width: innerWidth, height: innerHeight, font: getComputedStyle(tabs[0]).fontFamily, labels, problems }
}

async function main() {
  const app = await electron.launch({
    args: [path.resolve(__dirname, '../e2e/isolated-bootstrap.cjs'), '--user-data-dir=' + profile,
      '--disable-gpu', '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'],
    env: { ...process.env, JTL_UI_PROFILE: profile, JTL_UI_TEST_COMPANION: '0', JTL_UI_BUILD: process.env.UI_PACKAGED_MAIN || '',
      SKIP_ONBOARDING: '1', ELECTRON_DISABLE_GPU: '1' }, timeout: 90000
  })
  try {
    // CDP page screenshots crop zoomed Electron windows at the CSS viewport.
    // Capture the native content surface and verify the point dimensions.
    const capture = async name => {
      const expected = name === 'default' || name.endsWith('-controls') ? null : name.split('-').at(-1)
      // Hover uses a brightness filter. Move off the tabs before comparing their pixels.
      await page.mouse.move(1, 1)
      for (let attempt = 1; attempt <= 5; attempt++) {
        // A visible DOM can still have a previous frame in the native compositor.
        const marker = await page.evaluate(async () => {
          await document.fonts.ready
          await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
          const tab = document.querySelector('.settings-tabs [aria-selected=true]')
          const rect = tab.getBoundingClientRect()
          const color = getComputedStyle(tab).backgroundColor.match(/[0-9.]+/g).map(Number)
          return { id:tab.id, color, x:rect.x, y:rect.y, w:rect.width, h:rect.height, width:innerWidth, height:innerHeight }
        })
        if (expected && marker.id !== 'settings-tab-'+expected) throw Error('Incorrect active tab: '+name)
        const result = await app.evaluate(async ({BrowserWindow,screen}, marker)=>{
          const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/index.html'))
          const pic=await win.capturePage()
          const content=win.getContentBounds()
          const scale=screen.getDisplayMatching(win.getBounds()).scaleFactor
          const size=pic.getSize()
          const png=pic.toPNG()
          const w=png.readUInt32BE(16), h=png.readUInt32BE(20)
          const bytes=pic.toBitmap()
          let hits=0, samples=0
          if (marker && bytes.length===w*h*4) {
            for (let i=1;i<=11;i++) for (let j=1;j<=5;j++) {
              const x=Math.floor((marker.x+marker.w*i/12)*w/marker.width)
              const y=Math.floor((marker.y+marker.h*j/6)*h/marker.height)
              if (x<0 || y<0 || x>=w || y>=h) continue
              const offset=(y*w+x)*4
              if ([0,1,2].every(k=>Math.abs(bytes[offset+2-k]-marker.color[k])<=4)) hits++
              samples++
            }
          }
          return { bytes:png.toString('base64'),size,scale,content,w,h,hits,samples }
        },expected ? marker : null)
        const {bytes,...evidence}=result
        const matches = (w,h) => [1,result.scale].some(scale=>Math.abs(w-result.content.width*scale)<=2 &&
          Math.abs(h-result.content.height*scale)<=2)
        const dimensions = matches(result.w,result.h) && matches(result.size.width,result.size.height)
        const painted = !expected || (result.samples>=12 && result.hits/result.samples>=0.25)
        if (attempt<5 && (!painted || !dimensions)) {
          await page.waitForTimeout(100)
          continue
        }
        if (!dimensions) report.failures.push([name,'capture size',result.size,result.content])
        if (!painted) report.failures.push([name,'tab was not painted'])
        report.captures.push({name,attempt,tab:marker.id,...evidence,dimensions,painted:expected?painted:null})
        fs.writeFileSync(path.join(output,name+'.png'),Buffer.from(bytes,'base64'))
        return
      }
    }
    let page
    for (let i = 0; i < 450 && !page; i++) {
      page = app.windows().find(w => w.url().endsWith('/index.html'))
      if (!page) await new Promise(resolve => setTimeout(resolve, 100))
    }
    if (!page) throw Error('Settings window missing')
    report.captures=[]
    await app.evaluate(({BrowserWindow})=>{
      const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/index.html'))
      win.webContents.setBackgroundThrottling(false)
    })
    page.on('pageerror', e => report.failures.push(e.message))
    await page.waitForSelector('.settings-tabs')
    await page.waitForSelector('.translation-switch[aria-disabled=false]')
    report.automatic = await page.locator('.interface-language select').inputValue()
    if(report.automatic!=='auto') report.failures.push('default preference')
    report.initialWindow = await app.evaluate(({ BrowserWindow })=>{
      const win = BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/index.html'))
      return { outer:win.getBounds(),content:win.getContentBounds(),minimum:win.getMinimumSize(),maximize:win.isMaximizable(),minimize:win.isMinimizable() }
    })
    await capture('default')
    await page.locator('#settings-tab-translate').focus()
    await page.keyboard.press('ArrowDown')
    await page.waitForSelector('#settings-tab-text[aria-selected=true]:focus')
    await page.keyboard.press('Home')
    await page.waitForSelector('#settings-tab-translate[aria-selected=true]:focus')
    const locales = process.env.UI_FULL ? ['en','zh-TW','ja','ko','zh-CN'] : ['en','zh-TW']
    const sizes = [[480,600,1],[520,720,1],[980,760,1],[1152,760,1],[520,720,1.25],[520,720,1.5],[980,760,1.5]]
    if (process.env.UI_FULL) sizes.push([480,600,1.5],[980,760,1.25],[980,760,2])
    for (const locale of locales) {
      await page.locator('.interface-language select').selectOption(locale)
      await page.waitForFunction(l => document.documentElement.lang === l, locale)
      const cases = sizes.slice()
      if (locale==='en' && process.env.UI_FULL) {
        for (const edge of [424,501,504,576,800,928]) {
          for (const offset of [-1,0,1]) cases.push(edge===424?[(edge+offset)*2,760,2]:[edge+offset,720,1])
        }
      }
      for (const [w,h,z] of cases) {
        const bounds = await app.evaluate(({ BrowserWindow },[w,h,z]) => {
          const win = BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/index.html'))
          win.setSize(w,h)
          win.webContents.setZoomFactor(z)
          return { outer:win.getBounds(), content:win.getContentBounds(), zoom:win.webContents.getZoomFactor() }
        },[w,h,z])
        await page.waitForTimeout(175)
        for (const tab of ['translate','text','files','subtitles','models','more']) {
          const name = [locale,w,z,tab].join('-')
          await page.locator('#settings-tab-'+tab).click({ timeout: 10000 })
          await page.locator('#settings-panel-'+tab).waitFor({state:'visible'})
          await page.evaluate(()=>{document.querySelector('.settings-shell').scrollTop=0})
          const result = await page.evaluate(inspect)
          const help = page.locator('#settings-panel-'+tab+' details.field-help:not([open])')
          if (await help.count()) {
            await help.evaluateAll(nodes => nodes.forEach(node => { node.dataset.testOpen = ''; node.open = true }))
            const expanded = await page.evaluate(inspect)
            result.helpWidths = await page.locator('details[data-test-open] > div').evaluateAll(nodes => nodes.map(el => el.clientWidth))
            result.problems.push(...expanded.problems.map(p => 'expanded: '+p))
            await page.locator('details[data-test-open]').evaluateAll(nodes => nodes.forEach(node => { node.open = false; delete node.dataset.testOpen }))
          }
          if (tab==='subtitles' && locale==='en' && [520,980].includes(w) && (z===1 || z===1.5)) {
            const reset = page.locator('[data-action=reset-position]')
            if (await reset.isVisible()) {
              await reset.scrollIntoViewIfNeeded()
              await reset.click({trial:true,timeout:5000})
              await capture(name+'-controls')
              await page.evaluate(()=>{document.querySelector('.settings-shell').scrollTop=0})
            }
          }
          if (result.labels.length !== 6 || (locale==='en' && result.labels.map(x=>x.label).join('|') !==
            'Live translation|Text translation|File translation|Subtitles & OBS|Models|Advanced settings')) result.problems.push('labels')
          if (Math.abs(result.width - bounds.content.width/z)>4 || Math.abs(bounds.zoom-z)>.02) result.problems.push('unexpected viewport')
          report.screens.push({name,bounds,...result})
          if (result.problems.length) report.failures.push([name,result.problems])
          if (result.problems.length || (tab==='translate' && ['en','zh-TW'].includes(locale)) || (w===980 && z===1 && locale==='en'))
            await capture(name)
        }
      }
    }
  } finally { await app.close() }
}

main().catch(e=>report.failures.push(e.stack)).finally(()=>{
  fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2))
  console.log(JSON.stringify({platform:report.platform,screens:report.screens.length,failures:report.failures.slice(0,15)}))
  if (report.failures.length) process.exitCode=1
})
