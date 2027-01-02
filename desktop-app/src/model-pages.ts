import type { LocalModel } from './model-catalog'
const whisper='https://huggingface.co/ggerganov/whisper.cpp'
const haas='https://huggingface.co/sakasegawa/Haas-ja-v1.0-GGUF'
export const modelPages:Record<LocalModel,string> = {
  haas5:haas, haas8:haas,
  qasr:'https://huggingface.co/sakasegawa/Qwen3-ASR-0.6B-GGUF',
  zipko:'https://huggingface.co/kangkyu/icefall-asr-ko-streaming-zipformer-174m',
  kotoba:'https://huggingface.co/kotoba-tech/kotoba-whisper-v2.0-ggml',
  turbo:whisper, base:whisper,
  plamo:'https://huggingface.co/pfnet/plamo-3-translate-0.8b-GGUF',
  hymt:'https://huggingface.co/tencent/Hy-MT3-1.8B-GGUF',
  sense:'https://huggingface.co/FunAudioLLM/SenseVoiceSmall'
}
