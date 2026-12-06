import { connectWatchSettings } from './watch-settings.mjs?v=24'
import { activeCue, followCaptionFeed, parseWebVtt, parseYouTubeVideoId } from './captions.mjs'
import { createTranslator } from './translator.mjs?v=22'
import { createMicrophone } from './microphone.mjs?v=22'
import { createSpeechRecognizer } from './speech-recognizer.mjs?v=22'
const query = new URLSearchParams(location.search)
const requestedModels = query.get('models')
const modelProfile = requestedModels === 'compact' ? 'plamo-compact'
  : requestedModels === 'haas-plamo' || (!requestedModels && query.has('mic')) ? 'haas-plamo' : undefined
const microphoneMode = query.get('mic')
const speechModelProfile = !modelProfile || microphoneMode === 'lite' ? undefined
  : microphoneMode === 'haas-compact' || modelProfile === 'plamo-compact' ? 'haas-compact'
  : microphoneMode === 'haas' ? 'haas-plamo' : undefined

const byId = id => document.getElementById(id)
const playerHost = byId('player-frame')
const playerStatus = byId('player-status')
const landscapeButton = byId('landscape-toggle')
const landscapeViewport = matchMedia('(orientation: landscape) and (max-height: 540px) and (pointer: coarse)')
const phonePlayer = matchMedia('(pointer: coarse) and (max-width: 540px), (pointer: coarse) and (max-height: 540px)')
const captionStatus = byId('caption-status')
const modelStatus = byId('model-status')
const modelButton = byId('translation-toggle')
const stopButton = byId('stop-captions')
const microphoneButton = byId('microphone-toggle')
const microphoneStatus = byId('microphone-status')
const microphoneDiagnostic = byId('microphone-diagnostic')
const source = byId('source')
const target = byId('target')

let player
let playerReady = false
let videoId
let loadPlayerAPI
let captionMode
let captionRevision = 0
let lastLiveCue
let current
let captionCount = 1
let completedCaption
const recentCaptions = []
const historyPanel = byId('caption-history')
let targetLanguage = 'zh-hant'
let sequence = 0
let feed
let modelAbort
let translator
let processing = false
let pending
let rendered = 0
let skipped = 0
let measurement = 0
let microphoneSession
let audioSkipped = 0
const translations = new Map()
const samples = []

function updateLandscapePlayback(show = true) {
  const available = playerReady && landscapeViewport.matches
  const watching = available && show
  document.body.classList.toggle('landscape-playback', watching)
  landscapeButton.hidden = !available
  landscapeButton.textContent = watching ? '返回設定' : '橫屏觀看'
}

landscapeViewport.addEventListener('change', () => updateLandscapePlayback())
landscapeButton.addEventListener('click', () => {
  const watching = document.body.classList.contains('landscape-playback')
  updateLandscapePlayback(!watching)
  if (watching) window.scrollTo(0, 0)
})

function renderCaptionHistory() {
  const groups = captionCount > 1 ? recentCaptions.slice(-(captionCount - 1)) : []
  historyPanel.hidden = groups.length === 0
  historyPanel.replaceChildren(...groups.map(group => {
    const pair = document.createElement('div')
    const original = document.createElement('p')
    const translated = document.createElement('p')
    original.lang = 'ja'
    original.textContent = group.source
    translated.lang = group.language
    translated.textContent = group.translation
    pair.append(original, translated)
    return pair
  }))
}

const uiText = connectWatchSettings({
  onCountChange(count) {
    captionCount = count
    renderCaptionHistory()
  },
  plamo: Boolean(modelProfile),
  onTargetChange(language) {
    recentCaptions.length = 0
    completedCaption = undefined
    renderCaptionHistory()
    targetLanguage = language
    if (!current) return
    const cue = current
    current = undefined
    showCue(cue)
  }
})

function youtubeAPI() {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  if (!loadPlayerAPI) {
    loadPlayerAPI = new Promise((resolve, reject) => {
      const tag = document.createElement('script')
      tag.src = 'https://www.youtube.com/iframe_api'
      const timer = setTimeout(() => fail(), 12000)
      function fail() {
        clearTimeout(timer)
        tag.remove()
        reject(new Error('無法載入 YouTube 播放器。'))
      }
      tag.onerror = fail
      window.onYouTubeIframeAPIReady = () => {
        clearTimeout(timer)
        resolve(window.YT)
      }
      document.head.append(tag)
    }).catch(error => {
      loadPlayerAPI = undefined
      throw error
    })
  }
  return loadPlayerAPI
}

byId('player-form').addEventListener('submit', async event => {
  event.preventDefault()
  const id = parseYouTubeVideoId(byId('video-url').value)
  if (!id) {
    playerStatus.textContent = '請輸入 YouTube 的影片或直播網址。'
    return
  }
  const opening = ++sequence
  stopCaptions()
  videoId = id
  playerReady = false
  updateLandscapePlayback()
  player?.destroy()
  player = undefined
  playerHost.replaceChildren()
  playerHost.hidden = false
  playerStatus.textContent = '載入播放器…'
  try {
    const yt = await youtubeAPI()
    if (sequence !== opening) return
    const container = document.createElement('div')
    playerHost.replaceChildren(container)
    player = new yt.Player(container, {
      width: '100%',
      height: '100%',
      videoId: id,
      playerVars: { playsinline: 1, fs: phonePlayer.matches ? 0 : 1, origin: location.origin },
      events: {
        onReady() {
          if (sequence !== opening) return
          playerReady = true
          playerStatus.textContent = ''
          updateLandscapePlayback()
        },
        onError() {
          if (sequence !== opening) return
          playerReady = false
          updateLandscapePlayback()
          showCue(null)
          playerStatus.textContent = '這個影片目前無法嵌入播放。請試另一個影片。'
        },
        onStateChange() { if (sequence === opening) syncPlayer() }
      }
    })
  } catch (error) {
    if (sequence === opening) playerStatus.textContent = error.message
  }
})

function stopCaptions() {
  recentCaptions.length = 0
  completedCaption = undefined
  renderCaptionHistory()
  captionRevision++
  feed?.abort()
  feed = undefined
  microphoneDiagnostic.hidden = true
  if (microphoneSession) {
    const session = microphoneSession
    microphoneSession = undefined
    session.controller.abort()
    microphoneButton.setAttribute('aria-pressed', 'false')
    microphoneButton.textContent = '開始麥克風辨識'
    microphoneStatus.textContent = '麥克風已停止。'
  }
  captionMode = undefined
  lastLiveCue = undefined
  stopButton.hidden = true
  showCue(null)
  captionStatus.textContent = ''
}
stopButton.addEventListener('click', () => stopCaptions())

microphoneButton.addEventListener('click', async () => {
  if (microphoneSession) {
    stopCaptions()
    return
  }
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    microphoneStatus.textContent = '請用受 iPhone 信任的 HTTPS 測試網址開啟，才能使用麥克風。'
    return
  }
  stopCaptions()
  resetMetrics('microphone')
  const controller = new AbortController()
  const session = { controller, pending: undefined, running: false, recognizer: undefined, failures: 0 }
  microphoneSession = session
  captionMode = { type: 'microphone' }
  microphoneButton.setAttribute('aria-pressed', 'true')
  microphoneButton.textContent = '取消麥克風準備'
  microphoneStatus.textContent = '正在請求麥克風權限…'

  function fail(error) {
    if (microphoneSession !== session) return
    stopCaptions()
    microphoneStatus.textContent = error?.message || '麥克風辨識中斷，請重試。'
  }

  try {
    // Safari requires AudioContext startup from the user's click.
    await createMicrophone({
      signal: controller.signal,
      onError: fail,
      onLevel(rms) {
        if (microphoneSession !== session || !session.recognizer) return
        const level = rms > 0 ? Math.round(20 * Math.log10(rms)) : '−∞'
        microphoneDiagnostic.hidden = false
        microphoneDiagnostic.textContent = document.documentElement.lang === 'en'
          ? `${level} dBFS · Audio segments: ${session.audioSegments ?? 0} · Japanese captions: ${session.recognizedSegments ?? 0}`
          : `輸入音量 ${level} dBFS · 音訊片段 ${session.audioSegments ?? 0} · 日文字幕 ${session.recognizedSegments ?? 0}`
      },
      onAudio(pcm, timing) {
        if (microphoneSession !== session || !session.recognizer || document.hidden) return
        if (session.pending) {
          audioSkipped++
          reportMetrics()
        }
        session.audioSegments = (session.audioSegments ?? 0) + 1
        session.pending = { pcm, timing }
        void recognizeLatest(session, fail)
      }
    })
    if (microphoneSession !== session) return
    microphoneStatus.textContent = speechModelProfile ? '正在檢查已保存的 Haas-ja 模型…' : '正在準備 Whisper Tiny，首次約需下載 44 MB。'
    session.recognizer = await createSpeechRecognizer({
      modelProfile: speechModelProfile,
      signal: controller.signal,
      onProgress(progress) {
        if (microphoneSession !== session) return
        if (progress.status === 'initializing') {
          microphoneStatus.textContent = progress.file?.endsWith('.gguf') ? 'Haas-ja 已儲存，正在載入…' : '正在初始化日文辨識模型…'
        } else if (progress.status === 'saving') {
          microphoneStatus.textContent = Number.isFinite(progress.progress)
            ? `下載 Haas-ja 模型 ${Math.round(progress.progress)}%`
            : '正在下載並儲存日文辨識模型…'
        }
      }
    })
    if (microphoneSession !== session) return
    microphoneButton.textContent = '停止麥克風辨識'
    microphoneStatus.textContent = translator
      ? '正在收音。請用喇叭外放直播，或說一句日文。'
      : '正在收音，會先顯示日文。啟用翻譯即可顯示譯文。'
  } catch (error) {
    fail(error)
  }
})

async function recognizeLatest(session, fail) {
  if (session.running) return
  session.running = true
  try {
    while (microphoneSession === session && session.pending) {
      const { pcm, timing } = session.pending
      session.pending = undefined
      try {
        const text = (await session.recognizer.recognize(pcm)).trim()
        if (microphoneSession !== session || document.hidden) return
        session.failures = 0
        if (text) {
          session.recognizedSegments = (session.recognizedSegments ?? 0) + 1
          showCue({ text }, timing?.capturedAt)
        }
      } catch (error) {
        if (microphoneSession !== session) return
        if (++session.failures >= 3) {
          fail(error)
          return
        }
      }
    }
  } finally {
    session.running = false
  }
}

byId('feed-form').addEventListener('submit', async event => {
  event.preventDefault()
  const url = byId('feed-url').value.trim()
  if (!url || !videoId) {
    captionStatus.textContent = '請先開啟直播，再輸入創作者提供的字幕串流網址。'
    return
  }
  stopCaptions()
  if (!byId('audio-metrics').hidden) resetMetrics('cc')
  const connection = new AbortController()
  feed = connection
  captionMode = { type: 'live' }
  stopButton.hidden = false
  captionStatus.textContent = '等待創作者的字幕串流…'
  try {
    await followCaptionFeed(url, {
      signal: connection.signal,
      onOpen() {
        if (feed === connection) captionStatus.textContent = '字幕串流已連接，等待第一段字幕。'
      },
      onCue(cue) {
        if (feed !== connection || (cue.videoId && cue.videoId !== videoId)) return
        // A broadcaster may send several upcoming cues before the embedded
        // player reaches them. Keep a short, sorted lookahead for that stream.
        if (cue.start != null && cue.end != null) {
          const timed = captionMode.cues ??= []
          const items = timed.filter(item => item.id !== cue.id || item.start !== cue.start)
          items.push(cue)
          items.sort((a, b) => a.start - b.start)
          captionMode.cues = items.slice(-180)
          lastLiveCue = undefined
        } else {
          lastLiveCue = cue
        }
        captionStatus.textContent = ''
        syncPlayer()
      }
    })
    if (feed === connection) {
      feed = undefined
      captionStatus.textContent = '字幕串流已結束。'
    }
  } catch {
    if (feed === connection) {
      stopCaptions()
      captionStatus.textContent = '無法連接字幕串流。請確認網址可透過 HTTPS 從網頁讀取。'
    }
  }
})

byId('caption-file').addEventListener('change', async event => {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file) return
  if (!videoId) {
    captionStatus.textContent = '請先開啟與字幕檔對應的 YouTube 影片。'
    return
  }
  const opening = sequence
  const revision = captionRevision
  try {
    if (file.size > 2_000_000) throw new Error('VTT 檔案過大。')
    const cues = parseWebVtt(await file.text())
    if (sequence !== opening || captionRevision !== revision) return
    if (!cues.length) throw new Error('檔案沒有可讀取的 WebVTT 字幕。')
    stopCaptions()
    if (!byId('audio-metrics').hidden) resetMetrics('cc')
    captionMode = { type: 'replay', cues }
    stopButton.hidden = false
    captionStatus.textContent = `已載入 ${cues.length} 段字幕。播放影片後會同步顯示。`
    syncPlayer()
  } catch (error) {
    if (sequence === opening && captionRevision === revision) captionStatus.textContent = error.message
  }
})

byId('demo').addEventListener('click', async () => {
  stopCaptions()
  if (!byId('audio-metrics').hidden) resetMetrics('cc')
  player?.pauseVideo?.()
  const demo = { type: 'demo' }
  captionMode = demo
  stopButton.hidden = false
  try {
    const response = await fetch('./sample-ja.vtt')
    if (!response.ok) throw new Error('無法載入測試字幕。')
    const cues = parseWebVtt(await response.text())
    if (captionMode !== demo) return
    Object.assign(demo, { cues, started: performance.now(), end: cues.at(-1).end })
    captionStatus.textContent = '正在播放測試字幕。'
    syncPlayer()
  } catch {
    if (captionMode !== demo) return
    stopCaptions()
    captionStatus.textContent = '無法載入測試字幕。'
  }
})

function syncPlayer() {
  if (!captionMode) return
  if (document.hidden) {
    showCue(null)
    return
  }
  if (captionMode.type === 'demo') {
    if (!captionMode.cues) return
    const time = (performance.now() - captionMode.started) / 1000
    if (time >= captionMode.end) {
      stopCaptions()
      captionStatus.textContent = '測試字幕已播完。'
    } else {
      showCue(activeCue(captionMode.cues, time))
    }
    return
  }
  if (captionMode.type === 'microphone') return
  const state = playerReady && player?.getPlayerState?.()
  if (state === 0 || state === -1) {
    showCue(null)
    return
  }
  if (state !== 1) return
  if (captionMode.type === 'live' && lastLiveCue) {
    // Untimed broadcasts are independent of YouTube's per-viewer live delay.
    showCue(performance.now() - lastLiveCue.receivedAt < 10000 ? lastLiveCue : null)
  } else {
    showCue(activeCue(captionMode.cues ?? [], player.getCurrentTime()))
  }
}
setInterval(syncPlayer, 200)
document.addEventListener('visibilitychange', syncPlayer)
document.addEventListener('visibilitychange', () => {
  if (document.hidden && microphoneSession) stopCaptions()
})
window.addEventListener('pagehide', stopCaptions)

function showCaptionStatus(element, status) {
  element.dataset.captionStatus = status
  element.lang = document.documentElement.lang
  element.textContent = uiText(status)
}

function showCue(cue, capturedAt = performance.now()) {
  if (cue === current) return
  if (completedCaption) {
    recentCaptions.push(completedCaption)
    if (recentCaptions.length > 3) recentCaptions.shift()
    completedCaption = undefined
    renderCaptionHistory()
  }
  current = cue
  if (pending?.measurement === measurement) {
    skipped++
    reportMetrics()
  }
  pending = undefined
  if (cue) {
    delete source.dataset.captionStatus
    source.lang = 'ja'
    source.textContent = cue.text
  } else {
    showCaptionStatus(source, '等待字幕')
  }
  showCaptionStatus(target, !cue ? '等待翻譯' : translator ? '翻譯中…' : '翻譯未啟用')
  if (cue && translator) {
    pending = { cue, engine: translator, language: targetLanguage, captured: capturedAt, measurement }
    void translateLatest()
  }
}

async function translateLatest() {
  if (processing) return
  processing = true
  try {
    while (pending) {
      const request = pending
      pending = undefined
      try {
        const text = request.cue.text
        const key = request.language + '\n' + text
        let answer = translations.get(key)
        if (answer === undefined) {
          answer = await request.engine.translate(text, request.language)
          if (request.engine !== translator) continue
          translations.set(key, answer)
          if (translations.size > 180) translations.delete(translations.keys().next().value)
        }
        if (request.engine !== translator) continue
        if (request.cue !== current || request.language !== targetLanguage || document.hidden) {
          if (request.measurement === measurement) skipped++
          reportMetrics()
          continue
        }
        completedCaption = { source: text, translation: answer, language: request.language }
        delete target.dataset.captionStatus
        target.lang = request.language
        target.textContent = answer
        requestAnimationFrame(() => {
          if (request.engine !== translator || request.cue !== current || request.language !== targetLanguage || request.measurement !== measurement) return
          rendered++
          samples.push(performance.now() - request.captured)
          if (samples.length > 500) samples.shift()
          reportMetrics()
        })
      } catch {
        if (request.engine === translator && request.cue === current && request.language === targetLanguage) {
          showCaptionStatus(target, '這段字幕無法翻譯')
        }
      }
    }
  } finally {
    processing = false
  }
}

function reportMetrics() {
  const ordered = samples.toSorted((a, b) => a - b)
  const pick = fraction => ordered.length ? `${Math.round(ordered[Math.ceil(ordered.length * fraction) - 1])} ms` : '—'
  byId('sample-count').textContent = String(rendered)
  byId('median').textContent = pick(0.5)
  byId('p95').textContent = pick(0.95)
  byId('skipped').textContent = String(skipped)
  byId('audio-skipped').textContent = String(audioSkipped)
}
function resetMetrics(type) {
  measurement++
  samples.length = 0
  rendered = 0
  skipped = 0
  audioSkipped = 0
  const isMicrophone = type === 'microphone'
  byId('audio-metrics').hidden = !isMicrophone
  byId('latency-description').textContent = isMicrophone
    ? '從收完一段音訊到譯文出現。包含辨識與翻譯，不含收音分段時間。'
    : '從網頁取得可顯示字幕到譯文出現。模型下載與直播來源的延遲另計。'
  reportMetrics()
}
byId('reset-metrics').addEventListener('click', () => {
  resetMetrics(byId('audio-metrics').hidden ? 'cc' : 'microphone')
})

modelButton.addEventListener('click', async () => {
  if (modelAbort) {
    if (microphoneSession) stopCaptions()
    modelAbort.abort()
    modelAbort = undefined
    translator = undefined
    translations.clear()
    pending = undefined
    modelButton.textContent = '啟用手機翻譯'
    modelButton.setAttribute('aria-pressed', 'false')
    modelStatus.textContent = '翻譯已關閉，可測試純播放耗電。'
    showCaptionStatus(target, current ? '翻譯未啟用' : '等待翻譯')
    return
  }
  const operation = new AbortController()
  modelAbort = operation
  modelButton.textContent = '取消準備'
  if (modelProfile) void navigator.storage?.persist?.().catch(() => {})
  modelStatus.textContent = modelProfile ? '正在檢查已保存的 PLaMo 模型…' : '準備本機模型，首次約需下載 260 MB。'
  try {
    const result = await createTranslator({
      modelProfile,
      signal: operation.signal,
      onProgress(progress) {
        if (modelAbort !== operation) return
        const stage = progress.stage === 'ja-en' ? '日翻英' : progress.stage === 'en-zh' ? '英翻中' : ''
        if (progress.status === 'initializing') {
          modelStatus.textContent = progress.file?.endsWith('.gguf') ? 'PLaMo 已儲存，正在載入…' : `正在初始化${stage}模型。`
          return
        }
        if (progress.status === 'saving') {
          if (progress.file?.endsWith('.jsonl')) return
          modelStatus.textContent = Number.isFinite(progress.progress)
            ? `下載 PLaMo 模型 ${Math.round(progress.progress)}%`
            : `正在下載並儲存${stage}模型…`
        }
      }
    })
    if (modelAbort !== operation) {
      result.dispose?.()
      return
    }
    translator = result
    modelButton.textContent = '關閉手機翻譯'
    modelButton.setAttribute('aria-pressed', 'true')
    modelStatus.textContent = '本機翻譯已就緒。'
    if (microphoneSession?.recognizer) {
      microphoneStatus.textContent = '正在收音。請用喇叭外放直播，或說一句日文。'
    }
    const cue = current
    current = undefined
    showCue(cue ?? null)
  } catch (error) {
    if (modelAbort !== operation) return
    modelAbort = undefined
    modelButton.textContent = '啟用手機翻譯'
    modelStatus.textContent = error?.message || '模型無法啟動。請確認網路與裝置可用空間，再重試。'
  }
})

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(error => console.warn('VocaLume PWA', error))
}
