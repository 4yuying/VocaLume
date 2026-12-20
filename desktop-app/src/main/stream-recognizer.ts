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
  if (process.platform !== 'darwin' || process.arch !== 'arm64' || waiting || !visible() ||
      ctx.pipelineStarting || ctx.pipeline?.active || !store.get('hasCompletedSetup') ||
      store.get('audioSource') !== 'stream' || !isLocalCaptionMode(store.get('translationEngine')) ||
      store.get('sttEngine') !== 'haas-ja-fast' || store.get('cloudRealtimeEnabled') ||
      store.get('geminiLiveEnabled') || store.get('adaptiveRoutingEnabled') ||
      !liveDialoguePage(store.get('liveStreamUrl') || '')) return
  const pressure = performanceState()
  if (pressure.speculativeTranslationPaused || pressure.lowPowerMode || pressure.coolingDown) return
  const engine = new HaasJaEngine(false)
  const expire = (): void => { if (waiting?.engine === engine) cancelStandby() }
  const timer = setTimeout(expire, 60_000)
  timer.unref()
  const unsubscribe = subscribePerformanceState(state => {
    if (state.lowPowerMode || state.speculativeTranslationPaused) expire()
  })
  waiting = { engine, release: () => { clearTimeout(timer); unsubscribe() } }
  // Never connect to the stream, open a mic or download a model here.
  void engine.prepareLive().catch(expire)
}
