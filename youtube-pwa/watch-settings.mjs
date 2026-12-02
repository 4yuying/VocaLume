const labels = new Map([
  ['正在準備 Whisper Tiny，首次約需下載 44 MB。','Preparing Whisper Tiny. The first download is about 44 MB.'],
  ['正在檢查已保存的 PLaMo 模型…','Checking saved PLaMo model…'],
  ['正在檢查已保存的 Haas-ja 模型…','Checking saved Haas-ja model…'],
  ['PLaMo 已儲存，正在載入…','PLaMo is saved. Loading…'],
  ['Haas-ja 已儲存，正在載入…','Haas-ja is saved. Loading…'],
  ['字幕組數','Caption pairs'], ['橫屏字幕大小','Landscape caption size'], ['橫屏字幕區寬度','Landscape caption width'], ['橫屏字幕區高度','Landscape caption height'],
  ['網站配色','Website theme'], ['深綠','Dark green'], ['深藍','Dark blue'], ['深紫','Dark purple'], ['淺色','Light'],
  ['觀看直播','Watch a livestream'], ['即時字幕','Live captions'], ['其他字幕來源','Other caption sources'],
  ['先啟用翻譯，再開始收音。請用手機喇叭播放直播。','Enable translation, then start the microphone. Play the stream through your phone speaker.'],
  ['直播字幕','Live captions'], ['播放設定','Playback settings'], ['播放與字幕','Playback and captions'],
  ['YouTube 影片或直播網址','YouTube video or livestream URL'], ['開啟播放','Open video'],
  ['日文','Japanese'], ['繁中','Traditional Chinese'], ['等待字幕','Waiting for captions'], ['等待翻譯','Waiting for translation'],
  ['翻譯中…','Translating…'], ['翻譯未啟用','Translation is off'], ['這段字幕無法翻譯','Could not translate this caption'],
  ['長按移動字幕','Hold to move captions'], ['橫屏觀看','Landscape view'], ['返回設定','Back to settings'],
  ['語言與字幕外觀','Language and caption appearance'], ['介面語言','Interface language'], ['翻譯語言','Translation language'],
  ['字幕大小','Caption size'], ['原文字色','Source text color'], ['譯文字色','Translation color'], ['譯文底色','Translation background'],
  ['重設字幕位置','Reset caption position'], ['字幕來源與翻譯','Caption sources and translation'], ['字幕來源','Caption source'],
  ['播放直播時可接入創作者提供的字幕串流。回放可載入日文 WebVTT 字幕檔。','Connect a caption feed provided by the creator, or load a Japanese WebVTT file for a recording.'],
  ['字幕串流網址','Caption feed URL'], ['連接','Connect'], ['載入 .vtt','Load .vtt'], ['播放測試字幕','Play sample captions'], ['停止字幕','Stop captions'],
  ['開始麥克風辨識','Start microphone recognition'], ['停止麥克風辨識','Stop microphone recognition'], ['取消麥克風準備','Cancel microphone setup'],
  ['直播沒有 CC 時，可用喇叭外放，讓麥克風收音。語音在這台裝置上辨識。','Play the stream through the speaker so the microphone can hear it. Recognition runs on this device.'],
  ['啟用手機翻譯','Enable on-device translation'], ['關閉手機翻譯','Turn off translation'], ['取消準備','Cancel setup'],
  ['首次使用需下載翻譯模型。','Download the translation model on first use.'], ['本機翻譯已就緒。','On-device translation is ready.'],
  ['延遲測試','Latency test'], ['譯文數','Translations'], ['中位數','Median'], ['跳過譯文','Skipped translations'], ['跳過音訊段數','Skipped audio segments'], ['清除量測','Reset measurements'],
  ['從網頁取得可顯示字幕到譯文出現。模型下載與直播來源的延遲另計。','Time from caption availability to translated text. Model downloads and livestream delay are excluded.'],
  ['載入播放器…','Loading player…'], ['正在請求麥克風權限…','Requesting microphone access…'],
  ['麥克風已停止。','Microphone stopped.'], ['正在播放測試字幕。','Playing sample captions.'], ['測試字幕已播完。','Sample captions finished.'],
  ['正在收音。請用喇叭外放直播，或說一句日文。','Listening. Play the livestream through the speaker or speak Japanese.'],
  ['準備 Haas-ja，首次約需下載 656 MB。','Preparing Haas-ja. The first download is about 656 MB.'],
  ['準備 PLaMo 3 Translate 0.8B，首次約需下載 573 MB。','Preparing PLaMo 3 Translate 0.8B. The first download is about 573 MB.'],
  ['正在初始化日文辨識模型…','Initializing Japanese speech recognition…']
])
for (const [zh, en] of [
  ['請輸入 YouTube 的影片或直播網址。','Enter a YouTube video or livestream URL.'],
  ['這個影片目前無法嵌入播放。請試另一個影片。','This video cannot be embedded. Try another video.'],
  ['無法載入 YouTube 播放器。','Could not load the YouTube player.'],
  ['翻譯已關閉，可測試純播放耗電。','Translation is off. You can measure playback-only battery use.'],
  ['正在收音，會先顯示日文。啟用翻譯即可顯示譯文。','Listening for Japanese. Enable translation to see translated captions.'],
  ['正在準備日文辨識模型。首次使用需要下載。','Preparing Japanese speech recognition. A download is required on first use.'],
  ['準備本機模型，首次約需下載 260 MB。','Preparing the on-device model. The first download is about 260 MB.'],
  ['正在下載並儲存日文辨識模型…','Downloading and saving the Japanese speech model…'],
  ['從收完一段音訊到譯文出現。包含辨識與翻譯，不含收音分段時間。','Time from recorded audio segment to translated text. Includes recognition and translation.'],
  ['請先開啟直播，再輸入創作者提供的字幕串流網址。','Open a livestream, then enter the creator’s caption feed URL.'],
  ['等待創作者的字幕串流…','Waiting for the creator’s caption feed…'],
  ['字幕串流已連接，等待第一段字幕。','Caption feed connected. Waiting for the first caption.'],
  ['字幕串流已結束。','The caption feed ended.'],
  ['無法連接字幕串流。請確認網址可透過 HTTPS 從網頁讀取。','Could not connect to the caption feed. Check that the URL is accessible over HTTPS.'],
  ['請先開啟與字幕檔對應的 YouTube 影片。','Open the YouTube video that matches the caption file first.'],
  ['VTT 檔案過大。','The VTT file is too large.'],
  ['檔案沒有可讀取的 WebVTT 字幕。','The file does not contain readable WebVTT captions.'],
  ['無法載入測試字幕。','Could not load sample captions.'],
  ['正在初始化模型。','Initializing the model.'],
  ['正在初始化日翻英模型。','Initializing Japanese-to-English translation.'],
  ['正在初始化英翻中模型。','Initializing English-to-Chinese translation.']
]) labels.set(zh, en)

function englishLabel(text) {
  const download = text.match(/^下載 (Haas-ja|PLaMo) 模型 (\d+)%$/)
  if (download) return `Downloading ${download[1]}: ${download[2]}%`
  const cues = text.match(/^已載入 (\d+) 段字幕。播放影片後會同步顯示。$/)
  if (cues) return `Loaded ${cues[1]} captions. Start playback to see them.`
  const saving = text.match(/^正在下載並儲存(日翻英|英翻中)?模型…$/)
  if (saving) return 'Downloading and saving the translation model…'
  return labels.get(text)
}

const captionNames = {'zh-hant':'繁中','zh-hans':'简中',en:'English',ko:'한국어'}
labels.set('简中','Simplified Chinese')

export function connectWatchSettings({ plamo, onTargetChange, onCountChange }) {
  const preferences = {}
  try { Object.assign(preferences, JSON.parse(localStorage.getItem('vocalume-watch-settings') || '{}')) } catch {}
  const save = () => {
    try { localStorage.setItem('vocalume-watch-settings', JSON.stringify(preferences)) } catch {}
  }
  const find = id => document.getElementById(id)
  const ui = find('ui-language')
  const target = find('caption-language')
  const theme = find('site-theme')
  if (Array.from(theme.options).some(option => option.value === preferences.theme)) theme.value = preferences.theme
  document.documentElement.dataset.theme = theme.value
  theme.addEventListener('change', () => {
    document.documentElement.dataset.theme = theme.value
    preferences.theme = theme.value
    save()
  })
  target.querySelector('[value="ko"]').disabled = !plamo
  const count = find('caption-count')
  if (['1','2','3','4'].includes(preferences.count)) count.value = preferences.count
  const applyCount = () => onCountChange(Number(count.value))
  count.addEventListener('change', () => { preferences.count = count.value; save(); applyCount() })
  applyCount()
  const panel = find('movable-captions')
  const grip = find('caption-grip')
  const translation = find('target')
  const originals = new WeakMap()

  function localize() {
    document.documentElement.lang = ui.value
    document.title = ui.value === 'en' ? 'VocaLume Live Captions' : 'VocaLume 直播字幕'
    for (const element of document.querySelectorAll('[data-caption-status]')) {
      const original = element.dataset.captionStatus
      const localized = ui.value === 'en' ? englishLabel(original) ?? original : original
      element.lang = ui.value
      if (element.textContent !== localized) element.textContent = localized
    }
    for (const element of document.querySelectorAll('[aria-label]')) {
      if (!originals.has(element)) originals.set(element, element.getAttribute('aria-label'))
      const original = originals.get(element)
      element.setAttribute('aria-label', ui.value === 'en' ? labels.get(original) ?? original : original)
    }
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walk.nextNode()) {
      const node = walk.currentNode
      const text = node.data.trim()
      const original = originals.get(node) ?? text
      const english = englishLabel(original)
      if (!english) continue
      if (node.parentElement.matches('#source, #target')) continue
      originals.set(node, original)
      const localized = ui.value === 'en' ? english : original
      if (localized !== text) node.data = node.data.replace(text, localized)
    }
  }

  function updateTarget() {
    translation.previousElementSibling.textContent = captionNames[target.value]
    onTargetChange(target.value)
  }

  ui.value = preferences.ui === 'en' ? 'en' : 'zh-Hant'
  target.value = Object.hasOwn(captionNames, preferences.target) && (plamo || preferences.target !== 'ko')
    ? preferences.target : 'zh-hant'
  ui.addEventListener('change', () => { preferences.ui = ui.value; save(); localize() })
  target.addEventListener('change', () => { preferences.target = target.value; save(); updateTarget() })
  new MutationObserver(localize).observe(document.body, {childList: true, characterData: true, subtree: true})
  updateTarget()
  localize()

  for (const id of ['caption-size','source-color','target-color','caption-background','landscape-size','landscape-width','landscape-height']) {
    const input = find(id)
    const apply = () => (id === 'landscape-width' ? find('playback') : panel).style.setProperty(
      '--' + id, input.value + (['landscape-width','landscape-height'].includes(id) ? '%' : id.endsWith('size') ? 'px' : ''))
    if (preferences[id]) input.value = preferences[id]
    apply()
    input.addEventListener('input', () => { preferences[id] = input.value; apply(); save() })
  }

  let x = 0
  let y = 0
  let press
  const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value))
  function position(nextX, nextY) {
    const bounds = panel.parentElement.getBoundingClientRect()
    const box = panel.getBoundingClientRect()
    x = clamp(nextX, bounds.left - box.left + x, bounds.right - box.right + x)
    y = clamp(nextY, bounds.top - box.top + y, bounds.bottom - box.bottom + y)
    panel.style.setProperty('--caption-x', x + 'px')
    panel.style.setProperty('--caption-y', y + 'px')
  }
  position(preferences.x ?? 0, preferences.y ?? 0)
  new ResizeObserver(() => position(x, y)).observe(panel.parentElement)
  grip.addEventListener('pointerdown', event => {
    if (press || event.button !== 0) return
    const start = {id:event.pointerId, x:event.clientX, y:event.clientY, baseX:x, baseY:y}
    press = start
    grip.setPointerCapture(event.pointerId)
    start.timer = setTimeout(() => { start.active = true; grip.setAttribute('aria-pressed','true') }, 350)
  })
  grip.addEventListener('pointermove', event => {
    if (press?.id !== event.pointerId) return
    const dx = event.clientX - press.x
    const dy = event.clientY - press.y
    if (press.active) position(press.baseX + dx, press.baseY + dy)
    else if (Math.hypot(dx, dy) > 10) clearTimeout(press.timer)
  })
  for (const type of ['pointerup','pointercancel','lostpointercapture']) {
    grip.addEventListener(type, event => {
      if (press?.id !== event.pointerId) return
      clearTimeout(press.timer)
      press = undefined
      grip.removeAttribute('aria-pressed')
      Object.assign(preferences, {x,y})
      save()
    })
  }
  find('reset-caption-placement').addEventListener('click', () => {
    position(0,0)
    Object.assign(preferences, {x,y})
    save()
  })

  return text => ui.value === 'en' ? englishLabel(text) ?? text : text
}
