import type { ModelLanguage } from '../../../model-catalog'
import type { useModelLibrary } from './ModelLibrary'

type Library = Pick<ReturnType<typeof useModelLibrary>, 'status' | 'offline' | 'pending' | 'pausing'>

export function assignedHaasHints(spoken: ModelLanguage | undefined, library: Library, disabled: boolean):
  'hidden' | 'disabled' | 'enabled' {
  const { status, offline, pending, pausing } = library
  if (spoken !== 'ja' || !status || status.speechLocked || status.invalidSelections?.includes(spoken)) return 'hidden'

  // The library retains missing choices so the user can restore the exact variant.
  const id = status.active[spoken]
  if ((id !== 'haas5' && id !== 'haas8') || !status.supported.includes(id) ||
      !status.installed.includes(id) || status.failure === id) return 'hidden'

  // A failed status poll leaves the previous snapshot on screen.
  return disabled || offline || pending || pausing || status.busy ? 'disabled' : 'enabled'
}
