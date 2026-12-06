import { execFile } from 'child_process'
import { mkdtemp, readFile, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import type { Language, TTSEngine, TTSResult } from '../types'
import { createLogger } from '../../main/logger'

const log = createLogger('system-voice-tts')
const SYNTHESIS_TIMEOUT_MS = 20_000
const MAC_SAMPLE_RATE = 24_000

/** BCP-47 tags handed to the operating system when picking a voice. */
const LANGUAGE_TAGS: Record<Language, string> = {
  yue: 'yue-HK',
  ja: 'ja-JP', en: 'en-US', zh: 'zh-TW', ko: 'ko-KR', fr: 'fr-FR', de: 'de-DE', es: 'es-ES', pt: 'pt-BR',
  ru: 'ru-RU', it: 'it-IT', nl: 'nl-NL', pl: 'pl-PL', ar: 'ar-SA', th: 'th-TH', vi: 'vi-VN', id: 'id-ID'
}

/** Preferred macOS voices; any installed voice for the locale is the fallback. */
const MAC_VOICES: Partial<Record<Language, string[]>> = {
  ja: ['Kyoko', 'Otoya'],
  zh: ['Meijia', 'Tingting'],
  ko: ['Yuna'],
  en: ['Samantha']
}

type Run = (file: string, args: string[]) => Promise<string>
type MacVoice = { name: string; locale: string }

const run: Run = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: SYNTHESIS_TIMEOUT_MS, windowsHide: true }, (error, stdout) => {
    if (error) reject(error)
    else resolve(String(stdout))
  })
})

/**
 * Speaks with the voices built into macOS or Windows.
 * Free and offline, and unlike Kokoro it covers Japanese, Chinese and Korean.
 */
export class SystemVoiceTTSEngine implements TTSEngine {
  readonly id = 'system-voice'
  readonly name = 'System voice'
  private macVoices: Promise<MacVoice[]> | null = null

  constructor(private readonly exec: Run = run, private readonly platform = process.platform) {}

  static supported(platform = process.platform): boolean {
    return platform === 'darwin' || platform === 'win32'
  }

  async initialize(): Promise<void> {
    if (!SystemVoiceTTSEngine.supported(this.platform)) throw new Error('System voices need macOS or Windows')
  }

  async synthesize(text: string, language: Language): Promise<TTSResult> {
    const spoken = text.trim()
    if (!spoken) return { audio: new Float32Array(0), sampleRate: MAC_SAMPLE_RATE }
    const dir = await mkdtemp(join(tmpdir(), 'vocalume-voice-'))
    const file = join(dir, 'speech.wav')
    const t0 = performance.now()
    try {
      if (this.platform === 'darwin') {
        const voice = await this.macVoice(language)
        await this.exec('/usr/bin/say', ['-v', voice, '-o', file,
          '--file-format=WAVE', `--data-format=LEF32@${MAC_SAMPLE_RATE}`, '--', spoken])
      } else {
        // -EncodedCommand (UTF-16LE Base64) keeps quotes and CJK text intact; Windows PowerShell
        // re-parses a plain -Command argument and splits it at embedded double quotes.
        const script = Buffer.from(windowsScript(file, spoken, LANGUAGE_TAGS[language]), 'utf16le').toString('base64')
        await this.exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', script])
      }
      const result = parseWav(await readFile(file))
      log.info(`System voice: ${(performance.now() - t0).toFixed(0)}ms, ${spoken.length} chars, ${language}`)
      return result
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  /** Prefer the requested region before falling back to another region for the language. */
  private async macVoice(language: Language): Promise<string> {
    this.macVoices ??= this.exec('/usr/bin/say', ['-v', '?']).then(list => {
      return list.split('\n').flatMap(line => {
        const match = /^(.+?)\s+([a-z]{2,3}_[A-Za-z]+)\s+#/.exec(line)
        return match ? [{ name: match[1].trim(), locale: match[2].replace('_', '-') }] : []
      })
    }).catch(err => {
      this.macVoices = null
      throw err
    })
    const voices = await this.macVoices
    const locale = LANGUAGE_TAGS[language]
    const preferredNames = MAC_VOICES[language] ?? []
    const exact = voices.filter(voice => voice.locale === locale)
    const sameLanguage = voices.filter(voice => voice.locale.startsWith(`${language}-`))
    for (const match of [exact, sameLanguage]) {
      const preferred = preferredNames.find(name => match.some(voice => voice.name === name))
      const voice = preferred ?? match[0]?.name
      if (voice) return voice
    }
    throw new Error(`No installed system voice for ${locale}`)
  }

  async dispose(): Promise<void> {
    this.macVoices = null
  }
}

/** PowerShell for System.Speech; values are passed as single-quoted literals. */
export function windowsScript(file: string, text: string, tag: string): string {
  const quote = (value: string): string => `'${value.replace(/'/g, "''")}'`
  return [
    'Add-Type -AssemblyName System.Speech',
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    '$voices = $s.GetInstalledVoices() | Where-Object { $_.Enabled }',
    `$v = $voices | Where-Object { $_.VoiceInfo.Culture.Name -eq ${quote(tag)} } | Select-Object -First 1`,
    `if (-not $v) { $v = $voices | Where-Object { $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq ${quote(tag.slice(0, 2))} } | Select-Object -First 1 }`,
    `if (-not $v) { throw ${quote(`No installed system voice for ${tag}`)} }`,
    '$s.SelectVoice($v.VoiceInfo.Name)',
    `$s.SetOutputToWaveFile(${quote(file)})`,
    `$s.Speak(${quote(text)})`,
    '$s.Dispose()'
  ].join('; ')
}

/** Read mono or stereo 16-bit PCM or 32-bit float WAV into mono float samples. */
export function parseWav(buffer: Buffer): TTSResult {
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Not a WAV file')
  let offset = 12, format = 0, channels = 1, sampleRate = 0, bits = 0
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4)
    const size = buffer.readUInt32LE(offset + 4)
    const body = offset + 8
    if (id === 'fmt ') {
      format = buffer.readUInt16LE(body)
      channels = buffer.readUInt16LE(body + 2)
      sampleRate = buffer.readUInt32LE(body + 4)
      bits = buffer.readUInt16LE(body + 14)
      if (format === 0xfffe && size >= 40) format = buffer.readUInt16LE(body + 24)
    } else if (id === 'data') {
      const end = Math.min(buffer.length, body + size)
      const bytes = bits / 8
      if (!sampleRate || !channels || !((format === 3 && bits === 32) || (format === 1 && bits === 16))) throw new Error('Unsupported WAV format')
      const frames = Math.floor((end - body) / (bytes * channels))
      const audio = new Float32Array(frames)
      for (let frame = 0; frame < frames; frame++) {
        let sum = 0
        for (let channel = 0; channel < channels; channel++) {
          const at = body + (frame * channels + channel) * bytes
          sum += format === 3 ? buffer.readFloatLE(at) : buffer.readInt16LE(at) / 32768
        }
        audio[frame] = sum / channels
      }
      return { audio, sampleRate }
    }
    offset = body + size + (size % 2)
  }
  throw new Error('WAV file has no audio data')
}
