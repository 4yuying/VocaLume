import { describe, it, expect, vi, beforeEach } from 'vitest'
import { release } from 'os'
import { existsSync } from 'node:fs'
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>()
  return { ...fs, existsSync: vi.fn(fs.existsSync) }
})
vi.mock('os', () => ({ release: vi.fn(() => '24.0.0') }))

// Mock naudiodon before importing VirtualMicManager
const mockOutput = {
  start: vi.fn(),
  write: vi.fn().mockReturnValue(true),
  quit: vi.fn()
}

vi.mock('naudiodon', () => {
  const mockDevices = [
    { id: 0, name: 'Built-in Output', maxOutputChannels: 2, defaultSampleRate: 48000 },
    { id: 1, name: 'Built-in Microphone', maxOutputChannels: 0, defaultSampleRate: 48000 },
    { id: 2, name: 'BlackHole 2ch', maxOutputChannels: 2, defaultSampleRate: 48000 },
    { id: 3, name: 'Soundflower (2ch)', maxOutputChannels: 2, defaultSampleRate: 44100 },
    { id: 4, name: 'External Speakers', maxOutputChannels: 2, defaultSampleRate: 48000 }
  ]

  // AudioIO must be a real class so `new` works
  class MockAudioIO {
    constructor() {
      return mockOutput
    }
  }

  return {
    getDevices: vi.fn(() => mockDevices),
    AudioIO: MockAudioIO,
    SampleFormatFloat32: 1
  }
})

// Must import after mock setup
import { VirtualMicManager } from './virtual-mic-manager'

describe('VirtualMicManager', () => {
  let manager: VirtualMicManager

  beforeEach(async () => {
    vi.clearAllMocks()
    manager = new VirtualMicManager()
    await manager.initialize()
  })

  it('should detect available virtual devices', () => {
    const devices = manager.listVirtualDevices()
    expect(devices).toHaveLength(2) // BlackHole + Soundflower
    expect(devices[0]!.name).toBe('BlackHole 2ch')
    expect(devices[1]!.name).toBe('Soundflower (2ch)')
  })

  it('does not fall back to a host module when the Mac package omitted naudiodon', async () => {
    vi.mocked(existsSync).mockReturnValueOnce(false)
    const packaged = new VirtualMicManager()
    await packaged.initialize('fixture.app/Contents/Resources/app.asar')
    expect(packaged.isAvailable()).toBe(false)
    expect(packaged.getStatus()).toMatchObject({ enabled: false, availableDevices: [] })
    await expect(packaged.enable(2)).rejects.toThrow('unavailable')
    expect(mockOutput.start).not.toHaveBeenCalled()
  })

  it('keeps the native bridge when bundled on a supported system', async () => {
    vi.mocked(existsSync).mockReturnValueOnce(true)
    const packaged = new VirtualMicManager()
    await packaged.initialize('fixture.app/Contents/Resources/app.asar')
    expect(packaged.isAvailable()).toBe(true)
  })

  it('disables incompatible PortAudio on macOS 26', async () => {
    const platform = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    vi.mocked(release).mockReturnValueOnce('25.0.0')
    try {
      const current = new VirtualMicManager()
      await current.initialize()
      expect(current.isAvailable()).toBe(false)
    } finally { Object.defineProperty(process, 'platform', { value: platform }) }
  })

  it('should not list non-virtual devices', () => {
    const devices = manager.listVirtualDevices()
    const names = devices.map((d) => d.name)
    expect(names).not.toContain('Built-in Output')
    expect(names).not.toContain('External Speakers')
  })

  it('should not list input-only devices', () => {
    const devices = manager.listVirtualDevices()
    const names = devices.map((d) => d.name)
    expect(names).not.toContain('Built-in Microphone')
  })

  it('should report available after initialization', () => {
    expect(manager.isAvailable()).toBe(true)
  })

  it('should enable output to a virtual device', async () => {
    await manager.enable(2) // BlackHole 2ch
    expect(manager.isEnabled()).toBe(true)

    const status = manager.getStatus()
    expect(status.enabled).toBe(true)
    expect(status.activeDeviceId).toBe(2)
    expect(status.activeDeviceName).toBe('BlackHole 2ch')
  })

  it('rejects a restored ID now assigned to speakers before closing the existing stream', async () => {
    await manager.enable(2, { restore: true })
    await expect(manager.enable(4, { restore: true })).rejects.toThrow(/virtual output/)
    expect(manager.getStatus()).toMatchObject({ enabled: true, activeDeviceId: 2 })
    expect(mockOutput.start).toHaveBeenCalledTimes(1)
    expect(mockOutput.quit).not.toHaveBeenCalled()
  })

  it('closes the first stream when two device switches are requested in one turn', async () => {
    await Promise.all([manager.enable(2), manager.enable(3)])
    expect(mockOutput.start).toHaveBeenCalledTimes(2)
    expect(mockOutput.quit).toHaveBeenCalledTimes(1)
    expect(manager.getStatus()).toMatchObject({ enabled: true, activeDeviceId: 3 })
  })

  it('should disable output', async () => {
    await manager.enable(2)
    await manager.disable()

    expect(manager.isEnabled()).toBe(false)
    const status = manager.getStatus()
    expect(status.activeDeviceId).toBeNull()
  })

  it('should reject enabling for non-existent device', async () => {
    await expect(manager.enable(99)).rejects.toThrow('not found')
  })

  it('should reject enabling for input-only device', async () => {
    await expect(manager.enable(1)).rejects.toThrow('no output channels')
  })

  it('should write audio to the virtual device', async () => {
    await manager.enable(2)
    const audio = new Float32Array([0.1, 0.2, 0.3, 0.4])
    manager.writeAudio(audio, 48000)

    expect(mockOutput.write).toHaveBeenCalled()
  })

  it('should not write audio when disabled', () => {
    const audio = new Float32Array([0.1, 0.2, 0.3])
    // Should not throw
    manager.writeAudio(audio, 48000)
  })

  it('should not write empty audio', async () => {
    await manager.enable(2)
    manager.writeAudio(new Float32Array(0), 48000)

    expect(mockOutput.write).not.toHaveBeenCalled()
  })

  it('should dispose cleanly', async () => {
    await manager.enable(2)
    await manager.dispose()

    expect(manager.isEnabled()).toBe(false)
    expect(manager.isAvailable()).toBe(false)
  })

  it('should return correct status', () => {
    const status = manager.getStatus()
    expect(status.enabled).toBe(false)
    expect(status.activeDeviceId).toBeNull()
    expect(status.availableDevices.length).toBe(2)
  })
})
