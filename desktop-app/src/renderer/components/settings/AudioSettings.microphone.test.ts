import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { AudioSettings } from './AudioSettings'

const locale = vi.hoisted(() => ({ value: 'en' }))
vi.mock('../../ui-language', () => ({ t: (key: string) => key, uiLocale: () => locale.value }))

type Audio = Parameters<typeof AudioSettings>[0]['audio']
const a = { deviceId: 'A', label: 'Input A' }
const b = { deviceId: 'B', label: 'Input B' }
function render(overrides: Partial<Audio> = {}): string {
  const setSelectedDevice = vi.fn()
  const audio = {
    audioSource: 'microphone', selectedDevice: 'A', devices: [b], systemLoopbackInputs: [],
    systemLoopbackDeviceId: '', permissionError: null, ...overrides, setSelectedDevice
  } as Audio
  const html = renderToStaticMarkup(createElement(AudioSettings, {
    audio, showLevel: false, disabled: false, noiseSuppressionEnabled: false,
    onNoiseSuppressionChange: vi.fn(), platform: 'darwin', streamingIntervalMs: 800,
    onStreamingIntervalChange: vi.fn()
  }))
  expect(setSelectedDevice).not.toHaveBeenCalled()
  return html
}

it('represents a missing input without visually substituting the only available one', () => {
  for (const audioSource of ['microphone', 'both'] as const) {
    const missing = render({ audioSource })
    expect(missing).toMatch(/<option(?=[^>]*value="A")(?=[^>]*disabled="")(?=[^>]*selected="")[^>]*>/)
    expect(missing).toContain('<option value="B">Input B</option>')
    expect(missing).toContain('aria-describedby="missing-microphone"')
    expect(render({ audioSource, selectedDevice: 'B' })).toContain('selected="">Input B')
    const back = render({ audioSource, devices: [b, a] })
    expect(back).toContain('selected="">Input A')
    expect(back).not.toContain('missing-microphone')
  }
  expect(render({ audioSource: 'system' })).not.toContain('missing-microphone')
})

it('keeps device and permission warnings, without treating an unset preference as missing', () => {
  const html = render({ devices: [], permissionError: 'Permission denied' })
  expect(html).toContain('No audio devices found')
  expect(html).toContain('role="alert"')
  expect(html).toContain('Permission denied')
  expect(render({ selectedDevice: '', devices: [] })).not.toContain('missing-microphone')
})

it('gives distinct recovery text in all five languages', () => {
  const messages = new Set<string>()
  for (const language of ['en', 'zh-TW', 'zh-CN', 'ja', 'ko']) {
    locale.value = language
    const message = render().match(/<p id="missing-microphone"[^>]*>([^<]+)<\/p>/)?.[1]
    if (!message) throw new Error('Missing device guidance')
    messages.add(message)
  }
  locale.value = 'en'
  expect(messages.size).toBe(5)
})
