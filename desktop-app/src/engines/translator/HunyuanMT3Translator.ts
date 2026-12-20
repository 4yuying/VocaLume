import { HY_MT3_VARIANTS, isGGUFDownloaded } from '../model-downloader'
import { LlamaWorkerTranslator, type GGUFVariantConfig } from './LlamaWorkerTranslator'
import type { WorkerInitOptions } from '../../main/worker-pool'

export class HunyuanMT3Translator extends LlamaWorkerTranslator {
  readonly id: string = 'hunyuan-mt-3'
  readonly name: string = 'Hy-MT3 1.8B (Offline)'

  startDuringCapture(failed: (error: unknown) => void): boolean {
    const variant = HY_MT3_VARIANTS[this.variant]
    if (!variant || !isGGUFDownloaded(variant.filename)) return false
    this.captureLoad = this.initialize()
    void this.captureLoad.catch(error => { if (this.captureLoad) failed(error) })
    return true
  }

  protected getVariants(): Record<string, GGUFVariantConfig> { return HY_MT3_VARIANTS }
  protected getModelSizeLabel(): string { return this.name }
  protected getExtraInitOptions(): Partial<WorkerInitOptions> {
    return { modelType: 'hunyuan-mt-3' }
  }
}
