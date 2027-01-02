import { afterEach, expect, it, vi } from 'vitest'
import { useEngineSettings } from './useEngineSettings'

const hooks = vi.hoisted(() => ({ state: [] as unknown[], index: 0, mounting: true }))
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useEffect: (effect: () => void) => { if (hooks.mounting) effect() },
  useCallback: (fn: unknown) => fn,
  useRef: (current: unknown) => ({ current }),
  useState(initial: unknown) {
    const slot = hooks.index++
    if (hooks.mounting) hooks.state[slot] = initial
    return [hooks.state[slot], (v: unknown) => {
      hooks.state[slot] = typeof v === 'function' ? v(hooks.state[slot]) : v
    }]
  }
}))

afterEach(() => {
  vi.unstubAllGlobals()
  hooks.state.length = hooks.index = 0
  hooks.mounting = true
})

for (const choice of [undefined, 'offline-plamo3', 'offline-hymt3', 'auto'] as const) {
  it('resolves delayed preferences after a model choice of ' + String(choice), async () => {
    let finish!: (value: { translationEngine: string }) => void
    const pending = new Promise<{ translationEngine: string }>(resolve => { finish = resolve })
    vi.stubGlobal('window', { api: { getSettings: () => pending } })
    const init = { setShowAdvanced: vi.fn(), setShowApiOptions: vi.fn() }
    const controls = useEngineSettings(init)
    if (choice) controls.setEngineMode(choice)
    finish({ translationEngine: 'online-public' })
    await pending
    hooks.index = 0
    hooks.mounting = false
    expect(useEngineSettings(init).engineMode).toBe(choice ?? 'online-public')
  })
}
