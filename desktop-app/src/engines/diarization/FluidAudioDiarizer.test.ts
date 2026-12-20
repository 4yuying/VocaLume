import { it, expect, vi } from 'vitest'
import { FluidAudioDiarizer } from './FluidAudioDiarizer'
import { SubprocessBridge } from '../SubprocessBridge'

vi.mock('electron', () => ({ app: { isPackaged: true } }))

it('does not start an offline bridge when pressure retires the live helper during initialization', async () => {
  let reject!: (err: Error) => void
  const init = vi.spyOn(SubprocessBridge.prototype, 'initialize').mockImplementationOnce(() =>
    new Promise<void>((_, fail) => { reject = fail })).mockResolvedValue(undefined)
  const stop = vi.spyOn(SubprocessBridge.prototype, 'dispose').mockResolvedValue(undefined)
  const engine = new FluidAudioDiarizer()
  Object.assign(engine, { fast: true })
  try {
    const task = engine.initialize()
    await engine.dispose()
    reject(new Error('Engine disposed'))
    await expect(task).rejects.toThrow('disposed')
    expect(init).toHaveBeenCalledTimes(1)
    expect(stop).toHaveBeenCalledOnce()
    await expect(engine.initialize()).rejects.toThrow('ended')
    expect(await engine.processAudio(new Float32Array(32000), 16000)).toBeNull()
  } finally { vi.restoreAllMocks() }
})

it('still falls back once for a real model error in an active session', async () => {
  const init = vi.spyOn(SubprocessBridge.prototype, 'initialize').mockRejectedValueOnce(new Error('unsupported model')).mockResolvedValue(undefined)
  const engine = new FluidAudioDiarizer()
  Object.assign(engine, { fast: true })
  try {
    await engine.initialize()
    expect(init).toHaveBeenCalledTimes(2)
    expect(engine.finalOnly).toBe(false)
  } finally { vi.restoreAllMocks() }
})
