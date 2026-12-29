import { haasModels, haasPaths } from '../engines/stt/haas-library'
import { power } from './translation-power'
import { verified } from '../engines/speech-files'
import { profileFor } from '../model-catalog'
import { isLocalCaptionMode } from '../engine-selection'
import { liveDialoguePage } from '../engines/live-dialogue'
import { HaasJaEngine } from '../engines/stt/HaasJaEngine'
import { performanceState, subscribePerformanceState } from './performance-state'
import { store } from './store'
import type { AppContext } from './app-context'

// Only a never-used instance may be handed off. A captured voice, glossary,
// or request must never survive into a later stream.
let waiting: { engine: HaasJaEngine; release: () => void } | undefined

export function cancelStandby(): void {
  if (waiting) void takeRecognizer().dispose()
}

export function takeRecognizer(): HaasJaEngine {
  const slot = waiting
  waiting = undefined
  slot?.release()
  return slot?.engine ?? new HaasJaEngine(false)
}

export function prepareRecognizer(ctx: AppContext, visible: () => boolean): void {
  if (process.platform !== 'darwin' || process.arch !== 'arm64' || waiting || !power.enabled || !visible() ||
      ctx.pipelineStarting || ctx.pipeline?.active || !store.get('hasCompletedSetup') ||
      store.get('audioSource') !== 'stream' || !isLocalCaptionMode(store.get('translationEngine')) ||
      store.get('sttEngine') !== 'haas-ja-fast' || store.get('cloudRealtimeEnabled') ||
      store.get('geminiLiveEnabled') || store.get('adaptiveRoutingEnabled') ||
      !liveDialoguePage(store.get('liveStreamUrl') || '')) return
  const language = store.get('sourceLanguage')
  const profile = profileFor(store.get('speechSelections'), language)
  if (language !== 'ja' || (profile && !profile.startsWith('haas'))) return
  const pressure = performanceState()
  if (pressure.speculativeTranslationPaused || pressure.lowPowerMode || pressure.coolingDown) return
  const paths = haasPaths(true)
  if (!paths.ready) return
  if (profile === 'haas5' || profile === 'haas8') {
    const spec = haasModels[profile]
    if (!verified(paths.model, spec.bytes, spec.sha)) return
  }
  const engine = new HaasJaEngine(false)
  const expire = (): void => { if (waiting?.engine === engine) cancelStandby() }
  const timer = setTimeout(expire, 60_000)
  timer.unref()
  const unsubscribe = subscribePerformanceState(state => {
    if (state.lowPowerMode || state.speculativeTranslationPaused) expire()
  })
  // The foreground owner may still capture a transcript with translation off.
  // Drop this listener on handoff so a later toggle cannot retire its engine.
  const turn = power.signal
  turn.addEventListener('abort', expire, { once: true })
  waiting = { engine, release: () => {
    turn.removeEventListener('abort', expire)
    clearTimeout(timer)
    unsubscribe()
  } }
  // Never connect to the stream, open a mic or download a model here.
  void engine.prepareLive().catch(expire)
}
