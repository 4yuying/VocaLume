import { LlamaWorkerTranslator, type GGUFVariantConfig } from './LlamaWorkerTranslator'
import type { WorkerInitOptions } from '../../main/worker-pool'

export class CantoneseCaptionTranslator extends LlamaWorkerTranslator {
  readonly id = 'hunyuan-mt-3-cantonese'
  readonly name = 'Hy-MT3 Cantonese (Offline)'

  protected getVariants(): Record<string, GGUFVariantConfig> {
    return { Q4_K_M: {
      filename: 'Hy-MT3-1.8B-Q4_K_M.gguf',
      url: 'https://huggingface.co/tencent/Hy-MT3-1.8B-GGUF/resolve/02969629feae5b30a9c084179517a5de188f8862/Hy-MT3-1.8B-Q4_K_M.gguf',
      sha256: 'bae6e591103654ff43ef0de7d1492f6e6df1f955505f6bb2cc52e86fc399a942'
    } }
  }

  protected getModelSizeLabel(): string { return this.name }
  protected getExtraInitOptions(): Partial<WorkerInitOptions> {
    return { modelType: 'hunyuan-mt-3' }
  }
}
