import { lowerInferencePriority } from '../engines/inference-resources'
import { koreanZipformerConfig, type KoreanZipformerRequest } from '../engines/stt/korean-zipformer-model'
import type { STTResult } from '../engines/types'

interface OnlineStream { acceptWaveform(input: { samples: Float32Array; sampleRate: number }): void; inputFinished(): void }
interface OnlineRecognizerInstance {
  createStream(): OnlineStream; isReady(stream: OnlineStream): boolean; decode(stream: OnlineStream): void
  getResult(stream: OnlineStream): { text?: string }
}
interface SherpaRuntime { OnlineRecognizer: new (config: ReturnType<typeof koreanZipformerConfig>) => OnlineRecognizerInstance }

let recognizer: OnlineRecognizerInstance | undefined
let queue: Promise<void> = Promise.resolve()
lowerInferencePriority()
process.parentPort!.on('message', (event: { data: { type: string; id?: number; modelDir?: string; options?: KoreanZipformerRequest } }) => {
  const message = event.data
  queue = queue.then(async () => {
    try {
      if (message.type === 'init') {
        if (!message.modelDir) throw new Error('Missing Korean Zipformer model directory')
        const sherpa = (await import('sherpa-onnx-node')).default as SherpaRuntime
        recognizer = new sherpa.OnlineRecognizer(koreanZipformerConfig(message.modelDir))
        process.parentPort!.postMessage({ type: 'ready' })
      } else if (message.type === 'transcribe' && message.options) {
        if (!recognizer) throw new Error('Korean Zipformer is not initialized')
        const { samples, sampleRate } = message.options
        const stream = recognizer.createStream()
        const frameSamples = Math.max(1, Math.round(2560 * sampleRate / 16000))
        for (let offset = 0; offset < samples.length; offset += frameSamples) {
          stream.acceptWaveform({ samples: samples.subarray(offset, Math.min(offset + frameSamples, samples.length)), sampleRate })
          while (recognizer.isReady(stream)) recognizer.decode(stream)
        }
        stream.acceptWaveform({ samples: new Float32Array(Math.round(32 * 640 * sampleRate / 16000)), sampleRate })
        while (recognizer.isReady(stream)) recognizer.decode(stream)
        stream.inputFinished()
        while (recognizer.isReady(stream)) recognizer.decode(stream)
        const text = (recognizer.getResult(stream).text ?? '').trim()
        const result: STTResult | null = text ? { text, language: 'ko', isFinal: true, timestamp: Date.now() } : null
        process.parentPort!.postMessage({ type: 'result', id: message.id, result })
      }
    } catch (error) {
      process.parentPort!.postMessage({ type: message.type === 'init' ? 'fatal' : 'error', id: message.id, message: String(error) })
    }
  })
})
