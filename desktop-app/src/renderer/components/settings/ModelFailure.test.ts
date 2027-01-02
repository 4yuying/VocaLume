import { expect, it } from 'vitest'
import type { ModelStatus } from '../../../model-catalog'
import { downloadLabel, mergeModelStatus } from './ModelLibrary'
import { word } from './model-words'

it('updates recovery advice after another failure of the same model and clears it on retry', () => {
  const status: ModelStatus = { supported: ['base'], installed: [], active: {}, failure: 'base', failureReason: 'fileAccess' }
  const denied: ModelStatus = { ...status, failureReason: 'downloadAccess' }
  expect(downloadLabel(status)).toContain(word('fileAccess'))
  expect(mergeModelStatus(status, denied)).toBe(denied)
  expect(downloadLabel(denied)).toContain(word('downloadAccess'))
  expect(downloadLabel({ ...denied, failureReason: undefined })).toBe(word('failed') + ' · Whisper Base')
  expect(downloadLabel({ ...status, failure: 'haas5', localImport: true })).toContain(word('importFailed'))
  const retry: ModelStatus = { supported: ['base'], installed: [], active: {}, busy: 'base' }
  expect(downloadLabel(mergeModelStatus(denied, retry))).not.toContain(word('downloadAccess'))
})
