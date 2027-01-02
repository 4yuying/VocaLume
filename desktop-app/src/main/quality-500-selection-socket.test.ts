import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'
import { connect, type Server, type Socket } from 'net'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { companionEndpoint, startExtensionCompanion } from './extension-companion'
import type { AppContext } from './app-context'
import { store } from './store'

vi.mock('./store', () => ({ store: { get: vi.fn() } }))
vi.mock('./page-metal', async original => ({ ...await original<object>(), pageSupported: () => true }))
vi.mock('./worker-pool', () => ({ workerPool: { room: 8 } }))
vi.mock('./prepare-text-model', () => ({ prepareTextModel: vi.fn(async () => {}) }))
const inference = vi.hoisted(() => vi.fn())
const releaseHy = vi.hoisted(() => vi.fn())
const created = vi.hoisted(() => vi.fn())
vi.mock('../engines/translator/HunyuanMT3Translator', () => ({ HunyuanMT3Translator: class {
  async initialize() {}
  async dispose() { await releaseHy() }
  translate(...args: unknown[]) { return inference(...args) }
} }))
vi.mock('../engines/translator/HunyuanMT2Translator', () => ({ HunyuanMT2Translator: class {
  async initialize() {}
  async dispose() {}
  async translate(text: string) { return text }
} }))
const look = vi.hoisted(() => vi.fn())
vi.mock('../engines/translator/PLaMo3Translator', () => ({ PLaMo3Translator: class {
  constructor() { created() }
  async initialize() {}
  async dispose() {}
  translate(...args: unknown[]) { return inference(...args) }
  review(...args: unknown[]) { return look(...args) }
} }))

const RUN = 'f3d00ca4-4804-4109-8deb-8b89c45bd6ae:1'
type Running = { text: string; context: { rank?: number; webGroup?: string; signal: AbortSignal }; finish: () => void }
let directory: string, server: Server, socket: Socket, resources: string | undefined
let messages: Array<{ id: number; ok: boolean; error?: string; result?: { text?: string; lanes?: number } }>, running: Running[]
const pipeline = Object.assign(new EventEmitter(), { active: false, running: false })
const settings: Record<string, unknown> = {}
const send = (message: object): void => { socket.write(JSON.stringify(message) + '\n') }
const page = (id: number, extra = {}): void =>
  send({ id, op: 'translate', direction: 'en-zh', text: `Paragraph number ${id}.`, pagePrompt: true, pageRun: RUN, ...extra })
const until = (check: () => void): Promise<void> => vi.waitFor(check, { interval: 3, timeout: 2000 })
const reply = (id: number) => messages.find(m => m.id === id)

beforeEach(async () => {
  releaseHy.mockReset()
  inference.mockReset()
  created.mockClear()
  directory = mkdtempSync(join(tmpdir(), 'jtl-lanes-'))
  mkdirSync(join(directory, 'bridge-scripts/bin'), { recursive: true })
  writeFileSync(join(directory, 'bridge-scripts/bin/plamo-page'), '')
  resources = process.resourcesPath
  Object.defineProperty(process, 'resourcesPath', { value: directory, configurable: true })
  Object.assign(settings, { translationEngine: 'offline-plamo3', glossaryTerms: [] })
  Object.defineProperty(store, 'store', { get: () => settings, configurable: true })
  vi.mocked(store.get).mockImplementation(key => settings[key as string] as never)
  Object.assign(pipeline, { active: false, running: false })
  running = []
  messages = []
  inference.mockImplementation((text: string, _from: string, _to: string, context: Running['context']) =>
    new Promise((resolve, reject) => {
      context.signal.addEventListener('abort', () => reject(context.signal.reason), { once: true })
      running.push({ text, context, finish: () => resolve(`譯 ${text}`) })
    }))
  server = await startExtensionCompanion({ pipeline } as unknown as AppContext, directory)
  socket = connect(companionEndpoint(directory))
  socket.setEncoding('utf8')
  let buffer = ''
  socket.on('data', chunk => {
    buffer += chunk
    const lines = buffer.split('\n')
    buffer = lines.pop()!
    for (const line of lines) messages.push(JSON.parse(line))
  })
})
afterEach(async () => {
  Object.defineProperty(process, 'resourcesPath', { value: resources, configurable: true })
  Reflect.deleteProperty(store, 'store')
  vi.mocked(store.get).mockReset()
  socket.destroy()
  await new Promise<void>(resolve => server.close(() => resolve()))
  rmSync(directory, { recursive: true, force: true })
})

// prepare-text replies outside the command queue, after parsing earlier lines.
async function barrier(id: number): Promise<void> {
  send({ id, op: 'prepare-text' })
  await until(() => expect(reply(id)?.ok).toBe(true))
}

async function holdHy(): Promise<() => void> {
  settings.translationEngine = 'offline-hymt3'
  page(1)
  await until(() => expect(running).toHaveLength(1))
  let resume!: () => void
  const gate = new Promise<void>(resolve => { resume = resolve })
  releaseHy.mockImplementation(() => gate)
  settings.translationEngine = 'offline-plamo3'
  return resume
}

it('shares a blocked socket switch but still replies to each paragraph independently', async () => {
  const resume = await holdHy()
  try {
    running[0].finish()
    await until(() => expect(reply(1)?.ok).toBe(true))
    inference.mockImplementationOnce(async () => { throw new Error('one paragraph failed') })
    page(2)
    page(3)
    await barrier(20)
    await until(() => expect(releaseHy).toHaveBeenCalledTimes(1))
  } finally { resume() }
  await until(() => expect(running).toHaveLength(2))
  running[1].finish()
  await until(() => expect(messages.filter(m => m.id === 2 || m.id === 3)).toHaveLength(2))
  expect([reply(2)?.ok, reply(3)?.ok].sort()).toEqual([false, true])
  expect(inference.mock.calls[1][3].signal).not.toBe(inference.mock.calls[2][3].signal)
  expect(releaseHy).toHaveBeenCalledTimes(1)
  expect(created).toHaveBeenCalledTimes(1)
})

it('drains stale page lanes before switching Hy3 to Hy2 and back to PLaMo', async () => {
  const resume = await holdHy()
  try {
    page(2)
    await barrier(20)
    settings.translationEngine = 'offline-hymt2'
    running[0].finish()
    await until(() => expect(releaseHy).toHaveBeenCalledTimes(1))
    // Before the fix the stale lane remains open during Hy3.dispose().
    settings.translationEngine = 'offline-plamo3'
    page(3)
    await barrier(21)
  } finally { resume() }
  await until(() => expect(running).toHaveLength(2))
  running[1].finish()
  await until(() => expect([1, 2, 3].map(id => reply(id)?.ok)).toEqual([true, true, true]))
  expect(reply(2)?.result?.lanes).toBe(1)
  expect(releaseHy).toHaveBeenCalledTimes(1)
  expect(created).toHaveBeenCalledTimes(1)
})

it.each([false, true])('only coalesces until the lead replies, including failure = %s', async fail => {
  const lead = 'The lead stays the same.'
  const result = Promise.withResolvers<string>()
  inference.mockImplementationOnce(() => result.promise)
  page(1, { text: lead })
  page(2)
  page(3, { text: lead })
  await barrier(20)
  await until(() => expect(inference).toHaveBeenCalledTimes(2))
  if (fail) result.reject(new Error('invalid translation'))
  else result.resolve('第一段。')
  await until(() => expect([reply(1)?.ok, reply(3)?.ok]).toEqual([!fail, !fail]))

  // Keep paragraph 2 open and re-request the lead before the lease drains.
  page(4, { text: lead })
  page(5, { text: lead })
  await barrier(21)
  await until(() => expect(running).toHaveLength(2))
  expect(running[1].text).toBe(lead)
  running[1].finish()
  await until(() => expect([reply(4)?.ok, reply(5)?.ok]).toEqual([true, true]))
  expect(reply(2)).toBeUndefined()
  running[0].finish()
  await until(() => expect(reply(2)?.ok).toBe(true))
  expect(inference).toHaveBeenCalledTimes(3)
  expect(messages.filter(m => m.id <= 5)).toHaveLength(5)
})

it('does not review a new glossary translation with an old unglossed draft', async () => {
  const text = 'Meet at the pier tomorrow.'
  look.mockReset().mockResolvedValue('舊稿')
  page(1, { text })
  await until(() => expect(running).toHaveLength(1))
  running[0].finish()
  await until(() => expect(reply(1)?.ok).toBe(true))
  page(2, { text, op: 'review' })
  await until(() => expect(reply(2)?.result?.text).toBe('舊稿'))

  const terms = [{ source: 'pier', target: '棧橋' }]
  settings.glossaryTerms = terms
  page(3, { text })
  await until(() => expect(running).toHaveLength(2))
  expect(running[1].context).toMatchObject({ glossary: terms })
  running[1].finish()
  await until(() => expect(reply(3)?.ok).toBe(true))
  page(4, { text, op: 'review' })
  await until(() => expect(reply(4)?.result?.text).toBe(''))
  settings.glossaryTerms = []
  page(5, { text, op: 'review', youtubeGlossary: terms })
  await until(() => expect(reply(5)?.result?.text).toBe(''))
  expect(look).toHaveBeenCalledOnce()
})
