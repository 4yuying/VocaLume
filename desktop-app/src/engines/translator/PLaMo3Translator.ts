import { isGGUFDownloaded, PLAMO_3_VARIANTS } from '../model-downloader'
import { LlamaWorkerTranslator, type GGUFVariantConfig } from './LlamaWorkerTranslator'
import type { WorkerInitOptions } from '../../main/worker-pool'

export class PLaMo3Translator extends LlamaWorkerTranslator {
  readonly id = 'plamo-3'
  readonly name = 'PLaMo 3 Translate 0.8B'

  startDuringCapture(failed: (error: unknown) => void): boolean {
    const variant = PLAMO_3_VARIANTS[this.variant]
    if (!variant || !isGGUFDownloaded(variant.filename)) return false
    // Only the first request needing weights waits. Keep single-flight
    // initialization and retain the normal blocking path for new installs.
    this.captureLoad = this.initialize()
    void this.captureLoad.catch(error => { if (this.captureLoad) failed(error) })
    return true
  }

  protected getVariants(): Record<string, GGUFVariantConfig> {
    return PLAMO_3_VARIANTS
  }

  protected getModelSizeLabel(): string {
    return this.name
  }

  protected getExtraInitOptions(): Partial<WorkerInitOptions> {
    return { modelType: 'plamo-3' }
  }
}
