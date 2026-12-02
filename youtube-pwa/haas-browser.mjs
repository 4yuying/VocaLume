import { haasURL, haasCompactURL, savedModel } from './haas-plamo-models.mjs?v=17'

export async function loadHaas(report, compact) {
  // The local speech.cpp build must enable the FastConformer family.
  const { openSpeech } = await import('./haas-runtime/speech-asr.mjs')
  const blob = await savedModel(compact ? haasCompactURL : haasURL, report)
  const speech = await openSpeech()
  const model = speech.load(blob, { threads: 1 })
  return audio => model.transcribe(audio, 16_000).trim()
}
