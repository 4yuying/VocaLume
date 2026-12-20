import { join } from 'path'
import { isGGUFDownloaded, getGGUFDir, PLAMO_3_VARIANTS } from '../engines/model-downloader'
import { workerPool } from './worker-pool'
import { performanceState } from './performance-state'
import { store } from './store'
import type { AppContext } from './app-context'

/** A short, shared lease while the user chooses text or enters a reply.
 * Never download a model, displace an active one, or start a second load. */
export async function prepareTextModel(ctx: AppContext, wanted: () => boolean): Promise<boolean> {
  const filename = PLAMO_3_VARIANTS.Q4_K_M.filename
  const eligible = (): boolean => {
    // Opening the panel is an explicit foreground action. At fair thermal
    // state the OS still permits speculative translation. Keep power-saving,
    // pressure, cooldown, active capture and unavailable models out.
    const state = performanceState()
    return wanted() && !ctx.pipelineStarting && !ctx.pipeline?.active &&
      !state.speculativeTranslationPaused && !state.lowPowerMode && !state.coolingDown &&
      isGGUFDownloaded(filename)
  }
  const modelPath = join(getGGUFDir(), filename)
  if (workerPool.isAlive && workerPool.loadedModelPath) return workerPool.loadedModelPath === modelPath
  if (!eligible()) return false
  await workerPool.warmIfIdle({
    modelPath, modelType: 'plamo-3', kvCacheQuant: store.get('slmKvCacheQuant') ?? true
  }, eligible).catch(() => {}) // A foreground request owns any load error.
  return workerPool.isAlive && workerPool.loadedModelPath === modelPath
}

/** Reuse the text model lease for an explicitly selected local livestream.
 * This never opens a URL, starts capture or requests a model download. */
export function prepareStreamModel(ctx: AppContext, visible: () => boolean): void {
  void prepareTextModel(ctx, () =>
    visible() && store.get('hasCompletedSetup') && store.get('audioSource') === 'stream' &&
    store.get('translationEngine') === 'offline-plamo3' &&
    !store.get('cloudRealtimeEnabled') && !store.get('geminiLiveEnabled') &&
    !!store.get('liveStreamUrl')?.trim()
  ).catch(() => {}) // Actual load errors belong to the foreground Start request.
}
