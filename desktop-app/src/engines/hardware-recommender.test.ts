import { expect, it, vi } from 'vitest'
import { recommendEngines } from './hardware-recommender'

vi.mock('../main/mac-engine-availability', () => ({ isMacAppleSpeechAvailable: () => false }))
vi.mock('./model-downloader', () => ({
  WHISPER_VARIANTS: { base: { filename: 'base.bin' }, 'kotoba-v2.0': { filename: 'kotoba.bin' } },
  PLAMO_3_VARIANTS: { Q4_K_M: { filename: 'plamo.gguf' } },
  LFM2_VARIANTS: {},
  isModelDownloaded: () => true,
  isGGUFDownloaded: () => true
}))

it.each([
  ['darwin', 'x64', 'AMD Radeon R9 M370X', 'whisper-local', 'offline-opus'],
  ['darwin', 'x64', 'Apple M4', 'whisper-local', 'offline-opus'],
  ['darwin', 'arm64', '', 'kotoba-whisper', 'offline-plamo3'],
  ['darwin', 'arm64', 'Apple M5', 'kotoba-whisper', 'offline-plamo3'],
  ['linux', 'x64', 'AMD Radeon RX', 'whisper-local', 'offline-opus'],
  ['win32', 'x64', 'AMD Radeon RX', 'whisper-local', 'offline-opus'],
  ['win32', 'x64', 'NVIDIA GeForce RTX', 'whisper-local', 'offline-plamo3']
])('uses the installed architecture for %s %s with GPU "%s"', (platform, arch, gpu, stt, translation) => {
  const host = Object.getOwnPropertyDescriptor(process, 'arch')!
  try {
    Object.defineProperty(process, 'arch', { value: arch, configurable: true })
    const info = { hasGpu: !!gpu, gpuNames: gpu ? [gpu] : [] }
    expect(recommendEngines(info, platform, 16_384, 'ja')).toMatchObject({
      sttEngine: stt, translationEngine: translation, needsDownload: false
    })
  } finally {
    Object.defineProperty(process, 'arch', host)
  }
})
