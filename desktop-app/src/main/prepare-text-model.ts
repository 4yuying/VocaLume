import { power } from './translation-power'
import { join } from 'path'
import { isLocalCaptionMode } from '../engine-selection'
import { isGGUFDownloaded, getGGUFDir, PLAMO_3_VARIANTS, HY_MT3_VARIANTS } from '../engines/model-downloader'
import { workerPool } from './worker-pool'
import { performanceState } from './performance-state'
import { store } from './store'
import type { AppContext } from './app-context'

/** A short, shared lease while the user chooses text or enters a reply.
 * Never download a model, displace an active one, or start a second load. */
export async function prepareTextModel(ctx: AppContext, wanted: () => boolean): Promise<boolean> {
  if (!power.enabled) return false
  const turn = power.signal
  const hyMt3 = store.get('translationEngine') === 'offline-hymt3'
  const filename = (hyMt3 ? HY_MT3_VARIANTS : PLAMO_3_VARIANTS).Q4_K_M.filename
  const eligible = (): boolean => {
    // Opening the panel is an explicit foreground action. At fair thermal
    // state the OS still permits speculative translation. Keep power-saving,
    // pressure, cooldown, active capture and unavailable models out.
    const state = performanceState()
    return !turn.aborted && wanted() && (store.get('translationEngine') === 'offline-hymt3') === hyMt3 &&
      !ctx.pipelineStarting && !ctx.pipeline?.active &&
      !state.speculativeTranslationPaused && !state.lowPowerMode && !state.coolingDown &&
      isGGUFDownloaded(filename)
  }
  const modelPath = join(getGGUFDir(), filename)
  if (workerPool.isAlive && workerPool.loadedModelPath) return workerPool.loadedModelPath === modelPath
  if (!eligible()) return false
  await workerPool.warmIfIdle({
    modelPath, modelType: hyMt3 ? 'hunyuan-mt-3' : 'plamo-3', kvCacheQuant: store.get('slmKvCacheQuant') ?? true
  }, eligible).catch(() => {}) // A foreground request owns any load error.
  return workerPool.isAlive && workerPool.loadedModelPath === modelPath
}

/** Reuse the text model lease for an explicitly selected local livestream.
 * This never opens a URL, starts capture or requests a model download. */
export function prepareStreamModel(ctx: AppContext, visible: () => boolean): void {
  void prepareTextModel(ctx, () =>
    visible() && store.get('hasCompletedSetup') && store.get('audioSource') === 'stream' &&
    isLocalCaptionMode(store.get('translationEngine')) &&
    !store.get('cloudRealtimeEnabled') && !store.get('geminiLiveEnabled') &&
    !!store.get('liveStreamUrl')?.trim()
  ).catch(() => {}) // Actual load errors belong to the foreground Start request.
}
