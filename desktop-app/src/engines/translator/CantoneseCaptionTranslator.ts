import { HunyuanMT3Translator } from './HunyuanMT3Translator'

/** Keep the established Cantonese route and its dedicated worker prompt. */
export class CantoneseCaptionTranslator extends HunyuanMT3Translator {
  readonly id = 'hunyuan-mt-3-cantonese'
  readonly name = 'Hy-MT3 Cantonese (Offline)'
}
