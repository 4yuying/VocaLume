import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { getModelsDir, modelsDirectoryPath } from './model-downloader'

vi.mock('electron', () => ({ app: { getPath: () => 'profile' } }))
vi.mock('node:fs', async () => ({
  ...await vi.importActual<typeof import('node:fs')>('node:fs'),
  existsSync: () => false,
  mkdirSync: vi.fn(() => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }) })
}))

it('resolves the startup library without creating it and still reports installation errors', () => {
  expect(modelsDirectoryPath()).toBe(join('profile', 'models'))
  expect(mkdirSync).not.toHaveBeenCalled()
  expect(getModelsDir).toThrow('ENOSPC')
})
