import { describe, expect, it } from 'vitest'
import { writeFile } from 'fs/promises'
import { SystemVoiceTTSEngine, parseWav } from './SystemVoiceTTSEngine'

function wav(format: 1 | 3, channels: number, sampleRate: number, samples: number[]): Buffer {
  const bytes = format === 3 ? 4 : 2
  const data = Buffer.alloc(samples.length * bytes)
  samples.forEach((sample, i) => format === 3 ? data.writeFloatLE(sample, i * 4) : data.writeInt16LE(Math.round(sample * 32767), i * 2))
  const header = Buffer.alloc(44)
  header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8)
  header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(format, 20); header.writeUInt16LE(channels, 22)
  header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * channels * bytes, 28)
  header.writeUInt16LE(channels * bytes, 32); header.writeUInt16LE(bytes * 8, 34)
  header.write('data', 36); header.writeUInt32LE(data.length, 40)
  return Buffer.concat([header, data])
}

describe('parseWav', () => {
  it('reads 32-bit float mono as written by macOS say', () => {
    const result = parseWav(wav(3, 1, 24000, [0.5, -0.25]))
    expect(result.sampleRate).toBe(24000)
    expect(Array.from(result.audio)).toEqual([0.5, -0.25])
  })

  it('mixes 16-bit stereo down to mono as written by Windows SAPI', () => {
    const result = parseWav(wav(1, 2, 22050, [0.5, 0.5, -0.5, 0]))
    expect(result.sampleRate).toBe(22050)
    expect(result.audio[0]).toBeCloseTo(0.5, 3)
    expect(result.audio[1]).toBeCloseTo(-0.25, 3)
  })

  it('rejects files that are not WAV', () => {
    expect(() => parseWav(Buffer.from('not audio at all, just text'))).toThrow('Not a WAV file')
  })
})

describe('SystemVoiceTTSEngine on macOS', () => {
  it('picks the installed Japanese voice and returns its audio', async () => {
    const calls: string[][] = []
    const exec = async (_file: string, args: string[]): Promise<string> => {
      calls.push(args)
      if (args[1] === '?') return 'Albert              en_US    # Hello\nKyoko               ja_JP    # こんにちは\n'
      await writeFile(args[args.indexOf('-o') + 1], wav(3, 1, 24000, [0.1, 0.2]))
      return ''
    }
    const result = await new SystemVoiceTTSEngine(exec, 'darwin').synthesize('こんにちは', 'ja')
    expect(calls[1].slice(0, 2)).toEqual(['-v', 'Kyoko'])
    expect(calls[1].at(-1)).toBe('こんにちは')
    expect(result.audio).toHaveLength(2)
  })

  it('returns silence without calling the OS for empty text', async () => {
    const exec = async (): Promise<string> => { throw new Error('should not run') }
    const result = await new SystemVoiceTTSEngine(exec, 'darwin').synthesize('  ', 'ja')
    expect(result.audio).toHaveLength(0)
  })

  it('reads the modern voice listing, prefers Taiwan Mandarin, and shares the listing across replies', async () => {
    const selected: string[] = []
    let listings = 0
    const exec = async (_file: string, args: string[]): Promise<string> => {
      if (args[1] === '?') {
        listings++
        return 'Tingting            zh_CN    # 你好\nEddy (Chinese (Taiwan)) zh_TW    # 你好\n'
      }
      selected.push(args[1])
      await writeFile(args[args.indexOf('-o') + 1], wav(3, 1, 24000, [0.25]))
      return ''
    }
    const engine = new SystemVoiceTTSEngine(exec, 'darwin')
    await Promise.all([engine.synthesize('明天見', 'zh'), engine.synthesize('大家好', 'zh')])
    await expect(engine.synthesize('こんにちは', 'ja')).rejects.toThrow('No installed system voice for ja-JP')
    expect(selected).toEqual(['Eddy (Chinese (Taiwan))', 'Eddy (Chinese (Taiwan))'])
    expect(listings).toBe(1)
  })
})

describe('SystemVoiceTTSEngine on Windows', () => {
  it('passes the script as -EncodedCommand so quotes and CJK text survive', async () => {
    let args: string[] = []
    const exec = async (file: string, given: string[]): Promise<string> => {
      expect(file).toBe('powershell.exe')
      args = given
      const script = Buffer.from(given[given.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le')
      const out = /SetOutputToWaveFile\('(.+?)'\)/.exec(script)?.[1] ?? ''
      await writeFile(out, wav(1, 1, 22050, [0.25]))
      return ''
    }
    const text = `He said "it's 明日"`
    await new SystemVoiceTTSEngine(exec, 'win32').synthesize(text, 'en')
    expect(args).not.toContain('-Command')
    const script = Buffer.from(args[args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le')
    expect(script).toContain(`$s.Speak('He said "it''s 明日"')`)
    expect(script).toContain("throw 'No installed system voice for en-US'")
  })
})
