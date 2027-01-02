import { afterEach, expect, it, vi } from 'vitest'
import { useSubtitleSettings } from './useSubtitleSettings'

const hook = vi.hoisted(() => ({
  slots: [] as unknown[], cursor: 0,
  effect: (() => () => {}) as () => () => void
}))
vi.mock('react', () => ({
  useState(initial: unknown) {
    const i = hook.cursor++
    if (i === hook.slots.length) hook.slots.push(initial)
    return [hook.slots[i], (value: unknown) => { hook.slots[i] = value }]
  },
  useRef(initial: unknown) {
    const i = hook.cursor++
    if (i === hook.slots.length) hook.slots.push({ current: initial })
    return hook.slots[i]
  },
  useEffect(effect: typeof hook.effect) { hook.effect = effect }
}))
const render = () => { hook.cursor = 0; return useSubtitleSettings() }
afterEach(() => { vi.unstubAllGlobals(); hook.slots.length = 0 })

it('never saves startup defaults over the stored pair while reading or retrying subtitle settings', async () => {
  const subtitleSettings = {
    fontSize: 26, sourceFont: 'serif', translatedFont: 'rounded',
    sourceTextColor: '#226677', translatedTextColor: '#ffbb44', captionMode: 'record'
  }
  let finish!: (value: { subtitleSettings: typeof subtitleSettings }) => void
  const pending = new Promise<{ subtitleSettings: typeof subtitleSettings }>(resolve => { finish = resolve })
  const read = vi.fn().mockRejectedValueOnce(new Error('unavailable')).mockReturnValueOnce(pending)
  const write = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { userAgent: 'Windows' })
  vi.stubGlobal('window', { api: { getSettings: read, saveSubtitleSettings: write } })
  const opening = render()
  const dispose = hook.effect()
  try {
    opening.pushSubtitleSettings({ fontSize: 28 })
    await new Promise(resolve => setTimeout(resolve, 0))
    const failed = render()
    expect(failed.subtitleIssue).toBe('load')
    expect(failed.subtitleReady).toBe(false)
    failed.retrySubtitleLoad()
    render().pushSubtitleSettings({ captionMode: 'realtime' })
    expect(write).not.toHaveBeenCalled()
    finish({ subtitleSettings })
    await pending
    const ready = render()
    expect(ready.subtitleReady).toBe(true)
    expect(ready.subtitleIssue).toBeNull()
    ready.pushSubtitleSettings({ fontSize: 28 })
    expect(write).toHaveBeenCalledTimes(1)
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ ...subtitleSettings, fontSize: 28 }))
  } finally {
    dispose()
  }
})
