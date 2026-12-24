// Load the production renderer three times against one fresh, private test profile.
// Disabled-state checks stop at the IPC guard, without opening a file or microphone.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const os = require('node:os')
const { _electron: electron } = require('playwright')
const output = path.resolve(process.argv[2] || 'ui-power')
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vocalume-power-'))
const report = { checks: [], platform: process.platform }
fs.mkdirSync(output, { recursive: true })

// Talk to this profile's real companion endpoint. Never use the normal
// home directory, registered host, audio capture or a translation provider.
async function checkCompanion(enabled) {
  const endpoint = process.platform === 'win32'
    ? '\\\\.\\pipe\\japanese-live-caption-' + require('node:crypto').createHash('sha256').update(profile).digest('hex').slice(0,20)
    : path.join(profile, 'desktop.sock')
  let socket
  for (let tries = 0; tries < 80; tries++) {
    const candidate = require('node:net').connect(endpoint)
    try { await require('node:events').once(candidate, 'connect'); socket=candidate; break }
    catch { candidate.destroy(); await new Promise(resolve=>setTimeout(resolve,50)) }
  }
  assert(socket, 'Private companion unavailable')
  const lines = require('node:readline').createInterface({input:socket})
  const replies = lines[Symbol.asyncIterator]()
  let id=0
  const send = async (op, fields={}) => {
    socket.write(JSON.stringify({id:++id,op,...fields})+'\n')
    const next=await replies.next()
    assert(!next.done)
    const reply=JSON.parse(next.value)
    assert.equal(reply.id,id)
    return reply
  }
  const deadline=setTimeout(()=>socket.destroy(),10000)
  try {
    const response=await send('status')
    assert.equal(response.result.translationEnabled,enabled)
    assert.equal(response.result.supportsTranscriptionOnly,true)
    if (!enabled) {
      for (const op of ['translate','prepare-text']) {
        const denied=await send(op,{text:'テスト'})
        assert.equal(denied.ok,false)
        assert.equal(denied.error,'TRANSLATION_DISABLED')
        assert.equal(denied.code,'TRANSLATION_DISABLED')
      }
    }
    assert.equal((await send('cancel-translation')).result.cancelled,true)
    assert.equal((await send('status')).result.translationEnabled,enabled)
    report.checks.push('real private companion '+(enabled?'on':'off'))
  } finally { clearTimeout(deadline); lines.close(); socket.destroy() }
}

async function boot(expectEnabled, visit) {
  const app = await electron.launch({
    args: [path.resolve(__dirname, '../e2e/isolated-bootstrap.cjs'), '--user-data-dir=' + profile,
      '--disable-gpu', '--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'],
    env: { ...process.env, JTL_UI_PROFILE: profile, JTL_UI_TEST_COMPANION: '1',
      JTL_UI_BUILD: process.env.UI_PACKAGED_MAIN || '', SKIP_ONBOARDING: '1', ELECTRON_DISABLE_GPU: '1' },
    timeout: 120000
  })
  try {
    let page
    for (let i=0; i<600 && !page; ++i) {
      page = app.windows().find(w=>w.url().endsWith('/index.html'))
      if (!page) await new Promise(resolve=>setTimeout(resolve,100))
    }
    assert(page,'No settings window')
    const sw = page.locator('.translation-switch')
    const ready = async on => {
      await page.waitForSelector('.translation-switch[aria-disabled=false][aria-checked='+JSON.stringify(String(on))+']')
      assert.equal(await page.evaluate(()=>window.api.getTranslationEnabled()),on)
    }
    await ready(expectEnabled)
    report.checks.push(expectEnabled ? 'startup enabled' : 'restart disabled')
    await checkCompanion(expectEnabled)
    await visit(page, sw, ready)
  } finally { await app.close() }
}

async function main() {
  await boot(true, async (page, sw, ready) => {
    const language = page.locator('.interface-language select')
    assert.equal(await language.inputValue(), 'auto')
    assert.match(await language.locator('option:checked').innerText(), /^(Automatic|自動|自动|자동)$/)
    await language.selectOption('en')
    await page.waitForFunction(()=>document.documentElement.lang==='en')
    await page.click('#settings-tab-text')
    const field = page.locator('#text-translation-source')
    const message = 'Keep this original text. 原文を残す。'
    await field.fill(message)
    await sw.focus()
    await page.keyboard.press('Space')
    await ready(false)
    assert.equal(await field.inputValue(), message)
    assert(await page.isDisabled('.text-translation-primary'))
    report.checks.push('automatic','space key','retained source','disabled submit')
    await page.screenshot({path:path.join(output,'off-text.png')})
    await page.click('#settings-tab-files')
    assert(await page.isDisabled('.file-open button'))
    await page.click('#settings-tab-translate')
    assert.equal(await page.locator('.transport').innerText(),'Start transcription')
    assert(await page.locator('.transport').isEnabled())
    const checks = await page.evaluate(async () => {
      const api = window.api
      const denied = async fn => {try {await fn();return false} catch (e) {return String(e).includes('TRANSLATION_DISABLED')}}
      return {
        noWarmup: await api.prepareText() === false,
        noText: await denied(()=>api.translateText('こんにちは','ja','zh',111)),
        noSpeechReply: await denied(()=>api.voiceReply(new Float32Array(0),'ja','zh')),
        noFile: (await api.pipelineStart({ mode:'cascade', mediaFileSession:true },false)).error==='TRANSLATION_DISABLED',
        noBypass: await api.saveSettings({translationEnabled:true}).then(()=>false,()=>true),
        invalidSwitch: await api.setTranslationEnabled('bad').then(()=>false,()=>true)
      }
    })
    for (const [k,ok] of Object.entries(checks)) {assert(ok,k);report.checks.push(k)}
    await ready(false)
    assert.equal(await page.locator('.caption-sample:visible > div').count(),1)
    assert.equal(await page.locator('.model-banner:visible').count(),0)
    assert(await page.getByText('Transcription only',{exact:true}).isVisible())
    await checkCompanion(false)
    await page.screenshot({path:path.join(output,'off-transcription.png')})
    await page.click('#settings-tab-subtitles')
    assert.equal(await page.locator('.caption-sample:visible > div').count(),1)
    report.checks.push('source-only preview on both tabs','no download invitation')
  })
  await boot(false, async (page, sw, ready) => {
    await sw.click()
    await ready(true)
    await page.click('#settings-tab-text')
    await page.fill('#text-translation-source','再開します。')
    assert(await page.isEnabled('.text-translation-primary'))
    report.checks.push('resume with fresh text')
  })
  await boot(true, async (page) => {
    assert.equal(await page.locator('.transport').innerText(),'Start translation')
    report.checks.push('restart enabled')
  })
}
main().catch(e=>{report.failure=e.stack;process.exitCode=1}).finally(()=>{
  fs.writeFileSync(path.join(output,'power.json'),JSON.stringify(report,null,2))
  console.log(report)
})
