import { join } from 'node:path'
import type { SpeechEvidence } from '../types'
import model from './korean-zipformer-model.json'

export const KOREAN_ZIPFORMER_REVISION = model.revision
export const KOREAN_ZIPFORMER_REPOSITORY = model.repository
export const KOREAN_ZIPFORMER_DIR = model.directory
// Byte counts for the chunk-32 files. Keep the publisher SHA checks on load.
export const KOREAN_ZIPFORMER_FILES = {
  encoder: { ...model.files.encoder, bytes: 156838446 },
  decoder: { ...model.files.decoder, bytes: 1544210 },
  joiner: { ...model.files.joiner, bytes: 1270777 },
  tokens: { ...model.files.tokens, bytes: 20844 }
} as const

export type KoreanZipformerRequest = { samples: Float32Array; sampleRate: number; evidence?: SpeechEvidence }

export function koreanZipformerConfig(modelDir: string) {
  return {
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: join(modelDir, KOREAN_ZIPFORMER_FILES.encoder.name),
        decoder: join(modelDir, KOREAN_ZIPFORMER_FILES.decoder.name),
        joiner: join(modelDir, KOREAN_ZIPFORMER_FILES.joiner.name)
      },
      tokens: join(modelDir, KOREAN_ZIPFORMER_FILES.tokens.name),
      numThreads: 2,
      provider: 'cpu',
      debug: 0,
      modelType: 'zipformer2'
    },
    decodingMethod: 'modified_beam_search',
    maxActivePaths: 8,
    enableEndpoint: 0
  }
}
