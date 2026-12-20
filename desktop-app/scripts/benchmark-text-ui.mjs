// Run from desktop-app after npm run build. No network or personal profile needed.
import { _electron as electron } from 'playwright'
import { readFile, mkdir, mkdtemp, realpath, symlink, writeFile, access } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { resolve, join } from 'node:path'
import { homedir, tmpdir } from 'node:os'
const report = process.argv[2]
if (!report) throw Error('Pass an output JSON file')
// Electron resolves the macOS /var alias and uses a length-limited socket path.
const profile = await realpath(await mkdtemp(join(process.platform === 'darwin' ? '/private/tmp' : tmpdir(), 'vl-text-')))
const useHy = process.env.VL_TRANSLATOR === 'offline-hymt3'
const file = useHy ? 'Hy-MT3-1.8B-Q4_K_M.gguf' : 'plamo-3-translate-0.8b-Q4_K_M.gguf'
const model = resolve(process.env.VL_GGUF_DIR || join(homedir(), 'Library/Application Support/live-translate/models/gguf'), file)
await access(model)
await mkdir(join(profile, 'models/gguf'), {recursive:true})
await symlink(model, join(profile, 'models/gguf', file))
await writeFile(join(profile,'config.json'), JSON.stringify({
  isFirstRun:false, hasCompletedSetup:true, translationEngine: useHy ? 'offline-hymt3' : 'offline-plamo3',
  uiLanguageChoice:'en', slmKvCacheQuant:true, adaptiveRoutingEnabled:false,
  ttsEnabled:false, virtualMicEnabled:false, cloudRealtimeEnabled:false,
  glossaryTerms:[{source:'月島ユナ',target:'月島優奈'}]
}))
const samples = [
  '今日は少し早めに配信を終わります。',
  '来週の火曜日は配信しません。',
  '音が小さかったら教えてください。',
  '今日はゲームをやらないわけじゃないよ。',
  'まだチケットを買っていません。',
  '明日は19時からではなく、21時から始めます。',
  '月島ユナさんの新しい衣装が公開されました。',
  'イベントの参加費は1,280円で、先着35名です。',
  '配信が止まったらページを更新してね。',
  '今夜はメン限の雑談枠を取ります。',
  'さっきの試合、あと一歩で勝てたのに。',
  'この曲のタイトルはまだ発表できません。',
  '図書館は金曜日だけ午後6時に閉まります。',
  '雨が降らなければ、駅前で写真を撮りましょう。',
  '新しいマイクを使っているので、声が聞こえにくかったらコメントで教えてください。音量を調整してから、昨日の試合を一緒に振り返りたいと思います。',
  '今週は新しい企画の準備をしています。いつもより開始が遅くなるかもしれませんが、配信がお休みになるわけではありません。時間が決まったら、改めてお知らせします。見逃した方のためにアーカイブも残す予定です。',
  '先週、友達と海を見に行きました。\n\n帰りに小さな喫茶店でコーヒーを飲みました。\n今度は山にも行ってみたいです。',
  '音が小さかったら教えてください。'
]
// For a packaged smoke test use an isolated HOME *and* userData. Verify
// the native bridge directory resolution before starting a packaged process.
const binary = process.env.VL_APP_BIN
const env = {...process.env, JTL_UI_PROFILE:profile, JTL_UI_BUILD:resolve(process.env.VL_MAIN || 'out/main/index.js'),
  SKIP_ONBOARDING:'1', VOCALUME_CAPTION_TIMING:'1'}
if (binary) {
  env.HOME = profile
  env.CFFIXED_USER_HOME = profile
  const home = execFileSync(binary,['-p','require("node:os").homedir()'],{
    env:{...env, ELECTRON_RUN_AS_NODE:'1'},encoding:'utf8',timeout:30000}).trim()
  assert.equal(home,profile)
}
const args = ['--use-fake-device-for-media-stream','--use-mock-keychain','--no-first-run',
  '--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']
const instance = await electron.launch({
  ...(binary ? {executablePath:binary} : {}),
  args: [binary ? '--user-data-dir='+profile : resolve('e2e/isolated-bootstrap.cjs'), ...args],
  env, timeout:90000
})
let markReady
const ready = new Promise(resolve=>{markReady=resolve})
const rows = []
try {
  instance.process().stdout.on('data', chunk => {
    if (String(chunk).includes('Model phase ready')) markReady()
    for (const line of String(chunk).split('\n')) if (/backend=|inference budget|Model phase|Getting llama|Loading model|Model loaded/.test(line)) console.log(Date.now(),line.replace(/Loading model:.*/, "Loading model"))
  })
  const identity = await instance.evaluate(({app,powerMonitor})=>({thermal:powerMonitor.getCurrentThermalState(),packaged:app.isPackaged, version:app.getVersion(), profile:app.getPath('userData')}))
  assert.equal(identity.profile,profile)
  if (binary) {
    assert.equal(identity.packaged,true)
    assert.equal(identity.version,JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8')).version)
  }
  console.log('thermal:',identity.thermal,'packaged:',identity.packaged,'version:',identity.version)
  await instance.firstWindow()
  const deadline = Date.now()+60000
  let page
  while (!page && Date.now() < deadline) {
    for (const candidate of instance.windows()) {
      if (candidate.url().endsWith('/index.html') && await candidate.locator('#settings-tab-text').count()) page = candidate
    }
    if (!page) await new Promise(r=>setTimeout(r,100))
  }
  if (!page) throw Error('Settings window unavailable')
  await instance.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(w=>w.webContents.setBackgroundThrottling(false)))
  const selected = await page.evaluate(async () => (await window.api.getSettings()).translationEngine)
  assert.equal(selected, useHy ? 'offline-hymt3' : 'offline-plamo3')
  console.log(Date.now(),'opening panel', selected)
  await page.locator('#settings-tab-text').evaluate(button=>{
    window.panelTrace = {click: Date.now()}
    new MutationObserver(()=>{
      const node=document.querySelector('[data-model-state]')
      const key=node?.dataset.modelState
      if (key && !window.panelTrace[key]) window.panelTrace[key]={at:Date.now(),text:node.innerText}
    }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['data-model-state']})
    button.click()
  })
  if (process.env.WAIT_FOR_WARM === '1') {
    const timer = setTimeout(()=>markReady('timeout'),120000)
    const status = await ready
    clearTimeout(timer)
    assert.notEqual(status,'timeout','Panel did not warm the model')
    await page.waitForFunction(()=>window.panelTrace.ready, null, {timeout:5000})
    console.log(Date.now(),'panel warm')
  }
  if (process.env.PANEL_MS) await new Promise(done=>setTimeout(done,Number(process.env.PANEL_MS)))
  for (const source of samples.slice(0,Number(process.env.SAMPLES||samples.length))) {
    await page.locator('#text-translation-source').fill(source)
    if(!rows.length)console.log(Date.now(),"first request")
    const result = await page.evaluate(async () => {
      const output = document.querySelector('#text-translation-result')
      const button = output.form.querySelector('.text-translation-primary')
      const start = performance.now()
      button.click()
      let first, firstMs, previous = '', updates = 0, started = false
      while (performance.now()-start < 120000) {
        await new Promise(done=>requestAnimationFrame(done))
        const ms = Math.round(performance.now()-start)
        const value = output.value.trim()
        if (value !== previous) { previous = value; updates++ }
        if (!first && (value.match(/\p{Script=Han}/gu)||[]).length>=4) { first = value; firstMs = ms }
        if (button.disabled) started = true
        if (!button.disabled && (started || value || output.form.querySelector('[role=status]').innerText))
          return { first, firstMs, finalMs:ms, output:value, updates, error:output.form.querySelector('[role=status]').innerText }
      }
      throw Error('Text UI did not finish')
    })
    if (!rows.length) console.log('panelTrace',JSON.stringify(await page.evaluate(()=>window.panelTrace)))
    rows.push({source,...result})
    console.log(rows.length, result.firstMs, result.finalMs, result.output)
    await writeFile(report,JSON.stringify(rows,null,2))
  }
  if (process.env.VL_TRANSLATOR) {
    // Smoke check the local model and the rendered translations, not quality scores.
    assert.ok(rows.length > 0)
    for (const row of rows) {
      assert.ok(row.output && /\p{Script=Han}/u.test(row.output), 'Missing Chinese output for ' + row.source)
      assert.notEqual(row.output, row.source)
      assert.doesNotMatch(row.output, /<.?hy_|參考下面的翻譯|参考下面的翻译|\[V*NAME\d+\]/iu)
    }
  }
  if (process.env.TEST_CANCEL === '1') {
    const source = page.locator('#text-translation-source')
    const output = page.locator('#text-translation-result')
    const submit = page.locator('form.text-translation .text-translation-primary')
    for (const action of ['edit','language','cancel']) {
      await source.fill(samples[14].repeat(3) + action)
      await submit.evaluate(button=>button.click())
      await page.waitForFunction(()=>document.querySelector('#text-translation-result').value.length>0)
      assert.equal(await output.evaluate(el=>el.readOnly && el.parentElement.querySelector('button').disabled),true)
      if(action==='edit') await source.fill('新しい原文。')
      if(action==='language') await page.locator('form.text-translation .text-translation-languages button').evaluate(button=>button.click())
      if(action==='cancel') await page.locator('form.text-translation > button[type=button]').evaluate(button=>button.click())
      await page.waitForFunction(()=>!document.querySelector('form.text-translation .text-translation-primary').disabled)
      await page.waitForTimeout(300)
      assert.equal(await output.inputValue(),'')
      if(action==='language') await page.locator('form.text-translation .text-translation-languages button').evaluate(button=>button.click())
      console.log('PASS',action,'cleared preview and blocked provisional copy')
    }
  }
  if (process.argv[3]) {
    const cases = JSON.parse(await readFile('scripts/translation-unseen.json','utf8'))
    const results = []
    for (const [from,to,source] of cases) {
      const output = await page.evaluate(async ([from,to,text]) => {
        try { return {value:await window.api.translateText(text,from,to)} }
        catch (error) { return {error:String(error)} }
      },[from,to,source])
      results.push({from,to,source,...output})
    }
    await writeFile(process.argv[3],JSON.stringify(results,null,2))
  }
} finally { await instance.close() }
