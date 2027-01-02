import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'
import { connect, type Server, type Socket } from 'net'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { companionEndpoint, startExtensionCompanion } from './extension-companion'
import type { AppContext } from './app-context'
import { LiveWorkPreempted, liveWork } from './live-work'
import { store } from './store'

vi.mock('./store', () => ({ store: { get: vi.fn() } }))
vi.mock('./page-metal', async original => ({ ...await original<object>(), pageSupported: () => true }))
vi.mock('./worker-pool', () => ({ workerPool: { room: 8 } }))
vi.mock('./prepare-text-model', () => ({ prepareTextModel: vi.fn(async () => {}) }))
const inference = vi.hoisted(() => vi.fn())
const look = vi.hoisted(() => vi.fn())
vi.mock('../engines/translator/PLaMo3Translator', () => ({ PLaMo3Translator: class {
  async initialize() {}
  async dispose() {}
  translate(...args: unknown[]) { return inference(...args) }
  review(...args: unknown[]) { return look(...args) }
} }))

const RUN = 'f3d00ca4-4804-4109-8deb-8b89c45bd6ae:1'
type Running = { text: string; context: { rank?: number; webGroup?: string; signal: AbortSignal; onPartial?: (text: string) => void }; finish: () => void }
let directory: string, server: Server, socket: Socket, resources: string | undefined
let messages: Array<{ id: number; ok: boolean; error?: string; result?: { text?: string; lanes?: number } }>, running: Running[]
let ctx: AppContext
const pipeline = Object.assign(new EventEmitter(), { active: false, running: false, getTranslatorForBackgroundText: vi.fn() })
const settings: Record<string, unknown> = {}
const send = (message: object): void => { socket.write(JSON.stringify(message) + '\n') }
const page = (id: number, extra = {}): void =>
  send({ id, op: 'translate', direction: 'en-zh', text: `Paragraph number ${id}.`, pagePrompt: true, pageRun: RUN, ...extra })
const until = (check: () => void): Promise<void> => vi.waitFor(check, { interval: 3, timeout: 2000 })
const reply = (id: number) => messages.find(m => m.id === id)
const texts = (): string[] => running.map(r => r.text)

beforeEach(async () => {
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
  pipeline.getTranslatorForBackgroundText.mockReset()
  ctx = { pipeline } as unknown as AppContext
  server = await startExtensionCompanion(ctx, directory)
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

it('fills every lane at once, refills one by one, and keeps twenty page texts apart from other requests', async () => {
  for (let id = 1; id <= 21; id++) page(id)
  await until(() => expect(reply(21)).toMatchObject({ ok: false, error: 'Desktop queue is full; please retry' }))
  await until(() => expect(running).toHaveLength(8))
  // The full page backlog leaves the ordinary places free.
  send({ id: 30, op: 'prepare-text' })
  await until(() => expect(reply(30)).toMatchObject({ ok: true, result: { lanes: 8 } }))
  running[2].finish()
  await until(() => expect(reply(3)).toMatchObject({ ok: true, result: { text: '譯 Paragraph number 3.', lanes: 8 } }))
  await until(() => expect(texts()).toHaveLength(9))
  expect(texts()[8]).toBe('Paragraph number 9.')
  page(22)
  await until(() => { while (running.some(r => r)) running.splice(0).forEach(r => r.finish()); expect(messages.filter(m => m.ok)).toHaveLength(22) })
})

it('starts a selection beside a full page and tells the decoder who is being watched', async () => {
  page(1, { opening: true })
  for (let id = 2; id <= 12; id++) page(id)
  await until(() => expect(running).toHaveLength(8))
  send({ id: 40, op: 'translate', direction: 'ja-zh', text: '選んだ文です。', interactive: true })
  await until(() => expect(running).toHaveLength(9))
  const [opening, next] = running, selection = running[8]
  expect(opening.context.rank).toBe(1)
  expect(next.context).toMatchObject({ rank: 0, webGroup: expect.stringContaining(RUN) })
  expect(selection.text).toBe('選んだ文です。')
  expect(selection.context.rank).toBe(1)
  expect(selection.context).not.toHaveProperty('webGroup')
  selection.finish()
  await until(() => expect(reply(40)).toMatchObject({ ok: true }))
  expect(running).toHaveLength(9)
  running[0].finish()
  await until(() => expect(running).toHaveLength(10))
})

it('lets a paragraph with personal terms share the decoder without a page group', async () => {
  settings.glossaryTerms = [{ source: 'number 2', target: '二號' }]
  page(1)
  page(2)
  await until(() => expect(running).toHaveLength(2))
  expect(running[0].context).toHaveProperty('webGroup')
  expect(running[1].context).not.toHaveProperty('webGroup')
  expect(running[1].context).toMatchObject({ rank: 0, glossary: settings.glossaryTerms })
})

it('reports one lane while captions own the hardware or another engine is chosen', async () => {
  pipeline.active = true
  send({ id: 1, op: 'prepare-text' })
  await until(() => expect(reply(1)).toMatchObject({ ok: true, result: { lanes: 1 } }))
  pipeline.active = false
  settings.translationEngine = 'offline-hymt3'
  send({ id: 2, op: 'prepare-text' })
  await until(() => expect(reply(2)).toMatchObject({ ok: true, result: { lanes: 1 } }))
})

it.each(['admitted', 'withdrawn before admission', 'withdrawn behind the first final'])(
  'keeps one page retry with the second caption %s', async second => {
    pipeline.active = pipeline.running = true
    const model = { translate: inference }
    pipeline.getTranslatorForBackgroundText.mockReturnValue(model)
    const work = liveWork(ctx)
    const caption = (text: string, waiting?: AbortSignal) =>
      work.run('final', async signal => model.translate(text, 'ja', 'zh', { signal }), waiting)
    const turn = new AbortController()
    const withdrawn = new Error('Withdrawn')
    const body = 'Paragraph number 1.'
    page(1, { streamOutput: true })
    await until(() => expect(texts()).toEqual([body]))
    const first = caption('字幕一')
    await until(() => expect(texts()).toEqual([body, '字幕一']))
    expect(running[0].context.signal.aborted).toBe(true)
    if (second === 'withdrawn behind the first final') {
      const queued = caption('字幕二', turn.signal)
      turn.abort(withdrawn)
      await expect(queued).rejects.toBe(withdrawn)
    }
    running[1].finish()
    await expect(first).resolves.toBe('譯 字幕一')

    // Hold the actual retry. Two finals queued together would only interrupt the page once.
    await until(() => expect(texts()).toEqual([body, '字幕一', body]))
    const retry = running[2].context
    expect(retry.signal).not.toBe(running[0].context.signal)
    expect(retry.rank).toBeUndefined()
    expect(retry.webGroup).toBeUndefined()
    expect(reply(1)).toBeUndefined()
    if (second === 'admitted') {
      const next = caption('字幕二')
      await until(() => expect(texts()).toEqual([body, '字幕一', body, '字幕二']))
      expect(retry.signal.aborted).toBe(true)
      running[3].finish()
      await expect(next).resolves.toBe('譯 字幕二')
      await until(() => expect(reply(1)).toMatchObject({ ok: false, error: new LiveWorkPreempted().message }))
    } else {
      if (second === 'withdrawn before admission') {
        turn.abort(withdrawn)
        await expect(caption('字幕二', turn.signal)).rejects.toBe(withdrawn)
      }
      expect(retry.signal.aborted).toBe(false)
      running[2].finish()
      await until(() => expect(reply(1)).toMatchObject({ ok: true, result: { text: `譯 ${body}`, lanes: 1 } }))
    }

    // A new document must get its own answer, with no extra retry or late preview.
    page(2, { pageRun: RUN.replace(/:1$/, ':2') })
    const expected = [body, '字幕一', body, ...(second === 'admitted' ? ['字幕二'] : []), 'Paragraph number 2.']
    await until(() => expect(texts()).toEqual(expected))
    running[0].context.onPartial!('stale preview')
    running.at(-1)!.finish()
    await until(() => expect(reply(2)?.result?.text).toBe('譯 Paragraph number 2.'))
    expect(messages.map(m => m.id)).toEqual([1, 2])
  }
)

it('one failed paragraph neither stops nor repeats the others', async () => {
  for (let id = 1; id <= 4; id++) page(id)
  await until(() => expect(running).toHaveLength(4))
  inference.mockImplementationOnce(async () => { throw Error('翻譯服務回傳格式不正確') })
  page(5)
  await until(() => expect(reply(5)).toMatchObject({ ok: false, error: '翻譯服務回傳格式不正確' }))
  running.forEach(r => r.finish())
  await until(() => expect([1, 2, 3, 4].map(id => reply(id)?.ok)).toEqual([true, true, true, true]))
  expect(running).toHaveLength(4)
})

it('answers a review beside a full page, and gives it up for captions', async () => {
  const waiting: Array<{ text: string; context: { signal: AbortSignal; pageHeading?: string }; finish: (text: string) => void }> = []
  look.mockReset().mockImplementation((text: string, _from: string, _to: string, context: { signal: AbortSignal }) =>
    new Promise((resolve, reject) => {
      context.signal.addEventListener('abort', () => reject(context.signal.reason), { once: true })
      waiting.push({ text, context, finish: resolve })
    }))
  const review = (id: number, extra = {}): void => page(id, { op: 'review', text: `Paragraph number ${id - 100}.`, ...extra })
  // Without a translator there is nothing to look at, and nothing is loaded for it.
  review(100)
  await until(() => expect(reply(100)).toMatchObject({ ok: true, result: { text: '' } }))
  expect(look).not.toHaveBeenCalled()
  for (let id = 1; id <= 20; id++) page(id)
  await until(() => expect(running).toHaveLength(8))
  for (let id = 101; id <= 113; id++) review(id)
  // Wait for both review admission and delivery of the overflow reply to the socket client.
  await until(() => {
    expect(waiting).toHaveLength(12)
    expect(reply(113)).toMatchObject({ ok: true, result: { text: '' } })
  })
  expect(running).toHaveLength(8)
  waiting[0].finish('更好的譯文')
  await until(() => expect(reply(101)).toMatchObject({ ok: true, result: { text: '更好的譯文' } }))
  expect(waiting[0].text).toBe('Paragraph number 1.')
  // A selection, a caption or another engine never gets here.
  review(120, { interactive: true, pagePrompt: undefined, pageRun: undefined })
  await until(() => expect(reply(120)).toMatchObject({ ok: true, result: { text: '' } }))
  send({ id: 200, op: 'decode', audio: '' })
  await until(() => expect(waiting.slice(1).every(w => w.context.signal.aborted)).toBe(true))
  await until(() => expect(reply(112)).toMatchObject({ ok: true, result: { text: '' } }))
  pipeline.active = true
  review(121)
  await until(() => expect(reply(121)).toMatchObject({ ok: true, result: { text: '' } }))
  expect(waiting).toHaveLength(12)
})

it('keeps page tasks separate and ignores a late review after cancellation or a glossary change', async () => {
  const text = 'Paragraph number 1.'
  page(1)
  page(2, { text, pageRun: RUN.replace(/:1$/, ':2') })
  await until(() => expect(running).toHaveLength(2))
  expect(running[0]!.context.webGroup).toBeTruthy()
  expect(running[1]!.context.webGroup).toBeTruthy()
  expect(running[0]!.context.webGroup).not.toBe(running[1]!.context.webGroup)
  running.forEach(r => r.finish())
  await until(() => expect([reply(1)?.ok, reply(2)?.ok]).toEqual([true,true]))

  const gate = Promise.withResolvers<string>()
  look.mockReset().mockReturnValueOnce(gate.promise)
  page(3, { op: 'review', text })
  await until(() => expect(look).toHaveBeenCalledOnce())
  send({ id: 4, op: 'cancel-translation' })
  await until(() => expect(reply(4)?.ok).toBe(true))
  gate.resolve('已取消的結果')
  await until(() => expect(reply(3)?.result?.text).toBe(''))
  settings.glossaryTerms = [{ source: 'Paragraph', target: '段落' }]
  page(5, { op: 'review', text })
  await until(() => expect(reply(5)?.result?.text).toBe(''))
  expect(look).toHaveBeenCalledOnce()
})

it.each(['release-capture', 'stop'])('keeps a retried paragraph when an unowned %s arrives', async op => {
  // Stay on the serial text path, even on a device with a page helper.
  const text = 'A'.repeat(1001)
  page(1, { text })
  await until(() => expect(texts()).toEqual([text]))
  send({ id: 2, op: 'translate', direction: 'ja-zh', text: '字幕', liveCaption: true })
  await until(() => expect(texts()).toEqual([text, '字幕']))
  expect(running[0].context.signal.aborted).toBe(true)
  running[1].finish()
  await until(() => expect(texts()).toEqual([text, '字幕', text]))
  await until(() => expect(reply(2)?.ok).toBe(true))

  send({ id: 3, op, ...(op === 'release-capture' && { subscription: 'retired' }) })
  // Status bypasses the queue, so the reader can still hold the model here.
  send({ id: 4, op: 'status' })
  await until(() => expect(reply(4)?.ok).toBe(true))
  expect(running[2].context.signal.aborted).toBe(false)
  running[2].finish()
  await until(() => expect([reply(1)?.ok, reply(3)?.ok]).toEqual([true, true]))
  expect(messages.filter(m => m.id === 1)).toHaveLength(1)
  expect(texts()).toEqual([text, '字幕', text])
})
