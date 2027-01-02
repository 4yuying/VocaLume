import { power } from './translation-power'
import { isLocalCaptionMode } from '../engine-selection'
import { installedGGUFPath, PLAMO_3_VARIANTS, HY_MT3_VARIANTS } from '../engines/model-downloader'
import { workerPool } from './worker-pool'
import { performanceState } from './performance-state'
import { store } from './store'
import type { AppContext } from './app-context'

/** A short, shared lease while the user chooses text or enters a reply.
 * Never download a model, displace an active one, or start a second load. */
export async function prepareTextModel(ctx: AppContext, wanted: () => boolean, stream = false): Promise<boolean> {
  if (!power.enabled) return false
  const turn = power.signal
  // startPipeline routes Cantonese output to the Hy-MT3 caption worker.
  const cantonese = (): boolean => stream && store.get('targetLanguage') === 'yue'
  const useHyMt3 = (): boolean => cantonese() || store.get('translationEngine') === 'offline-hymt3'
  const useQuant = (): boolean => cantonese() || (store.get('slmKvCacheQuant') ?? true)
  const hyMt3 = useHyMt3(), kvCacheQuant = useQuant()
  const filename = (hyMt3 ? HY_MT3_VARIANTS : PLAMO_3_VARIANTS).Q4_K_M.filename
  const eligible = (): boolean => {
    // Opening the panel is an explicit foreground action. At fair thermal
    // state the OS still permits speculative translation. Keep power-saving,
    // pressure, cooldown, active capture and unavailable models out.
    const state = performanceState()
    return !turn.aborted && !ctx.pipelineStarting && !ctx.pipeline?.active &&
      !state.speculativeTranslationPaused && !state.lowPowerMode && !state.coolingDown &&
      wanted() && useHyMt3() === hyMt3 && useQuant() === kvCacheQuant
  }
  const loaded = workerPool.isAlive && workerPool.loadedModelPath
  // Avoid touching the model directory for an ineligible speculative load.
  if (!loaded && !eligible()) return false
  const modelPath = installedGGUFPath(filename)
  if (!modelPath) return false
  if (loaded) return loaded === modelPath
  await workerPool.warmIfIdle({
    modelPath, modelType: hyMt3 ? 'hunyuan-mt-3' : 'plamo-3', kvCacheQuant
  }, () => eligible() && installedGGUFPath(filename) === modelPath).catch(() => {}) // A foreground request owns any load error.
  return workerPool.isAlive && workerPool.loadedModelPath === modelPath
}

/** Reuse the text model lease for an explicitly selected local livestream.
 * This never opens a URL, starts capture or requests a model download. */
export function prepareStreamModel(ctx: AppContext, visible: () => boolean): void {
  const wanted = (): boolean =>
    visible() && store.get('hasCompletedSetup') && store.get('audioSource') === 'stream' &&
    isLocalCaptionMode(store.get('translationEngine')) &&
    !store.get('cloudRealtimeEnabled') && !store.get('geminiLiveEnabled') &&
    !!store.get('liveStreamUrl')?.trim()
  void prepareTextModel(ctx, wanted, true).catch(() => {}) // Actual load errors belong to the foreground Start request.
}
