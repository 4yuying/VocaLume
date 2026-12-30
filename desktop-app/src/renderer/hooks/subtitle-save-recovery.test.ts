import { afterEach, expect, it, vi } from 'vitest'
import { useSubtitleSettings } from './useSubtitleSettings'

const hooks = vi.hoisted(() => ({
  state: [] as unknown[], cursor: 0,
  effect: (() => () => {}) as () => () => void
}))
vi.mock('react', () => ({
  useRef(initial: unknown) {
    const i = hooks.cursor++
    if (i === hooks.state.length) hooks.state.push({ current: initial })
    return hooks.state[i]
  },
  useState(initial: unknown) {
    const i = hooks.cursor++
    if (i === hooks.state.length) hooks.state.push(initial)
    return [hooks.state[i], (value: unknown) => { hooks.state[i] = value }]
  },
  useEffect(effect: typeof hooks.effect) { hooks.effect = effect }
}))
const render = () => { hooks.cursor = 0; return useSubtitleSettings() }
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0))
afterEach(() => { vi.unstubAllGlobals(); hooks.state.length = 0 })

it('rolls back a failed subtitle write, keeps newer shortcut sizes and ignores a late recovery read', async () => {
  const saved = { subtitleSettings: { fontSize: 22, sourceFont: 'serif', translatedTextColor: '#abcdef' } }
  let notify!: (value: unknown) => void
  const read = vi.fn(async () => saved)
  const write = vi.fn().mockRejectedValue(new Error('write failed'))
  vi.stubGlobal('navigator', { userAgent: 'Windows' })
  vi.stubGlobal('window', { api: {
    getSettings: read, saveSubtitleSettings: write,
    onSubtitleSettingsChanged: (listener: typeof notify) => { notify = listener; return () => {} }
  } })
  let view = render()
  const dispose = hooks.effect()
  await settle()
  const edit = (sourceFont: string) => {
    view = render()
    view.setSourceFont(sourceFont)
    view.setSubtitleTranslatedColor('#123456')
    view.setSubtitleSourceColor('#654321')
    view.accessibility.setHighContrast(true)
    view.pushSubtitleSettings({ sourceFont, translatedTextColor: '#123456',
      sourceTextColor: '#654321', accessibility: { highContrast: true } })
  }
  edit('mono')
  notify({ fontSize: 30 })
  await settle()
  expect(render()).toMatchObject({ subtitleIssue: 'save', sourceFont: 'serif',
    subtitleTranslatedColor: '#abcdef', subtitleSourceColor: '#ffffff', subtitleFontSize: 30,
    accessibility: { highContrast: false } })
  let finish!: (value: typeof saved) => void
  read.mockImplementationOnce(() => new Promise<typeof saved>(resolve => { finish = resolve }))
  edit('kai')
  await settle()
  write.mockResolvedValueOnce(undefined)
  edit('rounded')
  finish(saved)
  await settle()
  expect(render()).toMatchObject({ subtitleIssue: null, sourceFont: 'rounded',
    subtitleTranslatedColor: '#123456', subtitleSourceColor: '#654321', subtitleFontSize: 30,
    accessibility: { highContrast: true } })
  expect(write).toHaveBeenCalledTimes(3)
  dispose()
})

it('requires a fresh subtitle snapshot when a write and its recovery read both fail', async () => {
  const saved = { subtitleSettings: { captionMode: 'realtime', translatedTextColor: '#abcdef' } }
  const read = vi.fn(async () => saved)
  const write = vi.fn().mockRejectedValueOnce(new Error('write failed')).mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { userAgent: 'Windows' })
  vi.stubGlobal('window', { api: { getSettings: read, saveSubtitleSettings: write } })
  render()
  const dispose = hooks.effect()
  try {
    await settle()
    read.mockRejectedValueOnce(new Error('read failed'))
    const view = render()
    view.setSubtitleTranslatedColor('#123456')
    view.pushSubtitleSettings({ translatedTextColor: '#123456' })
    await settle()
    const failed = render()
    expect(failed).toMatchObject({ subtitleIssue: 'load', subtitleReady: false })
    failed.pushSubtitleSettings({ captionMode: 'record' })
    expect(write).toHaveBeenCalledTimes(1)

    failed.retrySubtitleLoad()
    await settle()
    const ready = render()
    expect(read).toHaveBeenCalledTimes(3)
    expect(ready).toMatchObject({ subtitleIssue: null, subtitleReady: true, subtitleTranslatedColor: '#abcdef' })
    ready.pushSubtitleSettings({ captionMode: 'record' })
    await settle()
    expect(write).toHaveBeenCalledTimes(2)
    expect(write).toHaveBeenLastCalledWith(expect.objectContaining({
      captionMode: 'record', translatedTextColor: '#abcdef'
    }))
  } finally {
    dispose()
  }
})
