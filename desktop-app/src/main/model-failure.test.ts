import { expect, it } from 'vitest'
import { modelFailureReason } from './model-failure'

it('distinguishes local access, remote access, disk and connection failures without displaying exception text', () => {
  for (const code of ['EACCES', 'EPERM', 'EROFS']) {
    expect(modelFailureReason(Object.assign(new Error('private path'), { code, syscall: 'open' }))).toBe('fileAccess')
  }
  expect(modelFailureReason({ code: 'EACCES', syscall: 'connect' })).toBeUndefined()
  expect(modelFailureReason({ code: 'ETIMEDOUT' }, true)).toBeUndefined()
  expect(modelFailureReason({ code: 'ENOSPC' }, true)).toBe('diskFull')
  expect(modelFailureReason(new Error('Unavailable download 401'))).toBe('downloadAccess')
  expect(modelFailureReason(new Error('Unavailable download 403'))).toBe('downloadAccess')
  expect(modelFailureReason(new TypeError('fetch failed', { cause: { code: 'ENETUNREACH' } }))).toBe('downloadNetwork')
  expect(modelFailureReason(new Error('Unavailable download 404'))).toBeUndefined()
  expect(modelFailureReason(new Error('SHA256 mismatch'))).toBeUndefined()
})
