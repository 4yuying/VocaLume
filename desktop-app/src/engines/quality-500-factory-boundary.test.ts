import { expect, it, vi } from 'vitest'
import { validateManifest } from './plugin-loader'

vi.mock('electron', () => ({app:{}}))
vi.mock('../main/logger', () => ({createLogger: () => ({})}))

// Only validate synthetic metadata. Never discover, import or execute a plugin.
const metadata = {
  name: 'Synthetic', version: '1.0.0', description: 'Registration test',
  engineType: 'translator', entryPoint: 'unused.js'
}

it.each(['plamo-3', 'hunyuan-mt-3', 'hunyuan-mt-3-cantonese'])('reserves local translation id %s', engineId => {
  expect(validateManifest({...metadata, engineId})).toMatch(/reserved/)
  expect(validateManifest({...metadata, engineId, engineType: 'stt'})).toBeNull()
})

it('accepts a distinct translator even with a similar id', () => {
  expect(validateManifest({...metadata, engineId: 'custom-hunyuan-mt-3'})).toBeNull()
})
