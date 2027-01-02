import type { ModelStatus } from '../model-catalog'

// Send only a known recovery hint to the model library, never a path or a raw exception.
export function modelFailureReason(error: unknown, localImport = false): ModelStatus['failureReason'] {
  if (!error || typeof error !== 'object') return
  const { code, syscall, message, cause } = error as NodeJS.ErrnoException
  if (code === 'ENOSPC' || code === 'EDQUOT') return 'diskFull'
  if (syscall !== 'connect' && (code === 'EACCES' || code === 'EPERM' || code === 'EROFS')) return 'fileAccess'
  if (localImport) return
  if (message === 'Unavailable download 401' || message === 'Unavailable download 403') return 'downloadAccess'
  // fetch usually wraps the connection error in a TypeError.
  const networkCode = code ?? (cause as NodeJS.ErrnoException | undefined)?.code
  if (['ENETUNREACH', 'ENETDOWN', 'EAI_AGAIN', 'ENOTFOUND', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT'].includes(networkCode ?? '')) return 'downloadNetwork'
}
