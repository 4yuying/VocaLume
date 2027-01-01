import type { MacEngineAvailability } from '../../../engine-selection'
import type { ModelLanguage, ModelStatus } from '../../../model-catalog'
import type { useModelLibrary } from './ModelLibrary'

type Library = Pick<ReturnType<typeof useModelLibrary>, 'status' | 'offline' | 'pending' | 'pausing'>

// The initial Mac snapshot predates downloads, imports and changes to the model files.
export function macSpeechAvailability(mac: MacEngineAvailability | null, status?: Pick<ModelStatus, 'supported' | 'installed'>): MacEngineAvailability | null {
  if (!mac?.appleSilicon || !status) return mac
  const haasJa = status.supported.some(id => (id === 'haas5' || id === 'haas8') && status.installed.includes(id))
  return haasJa === mac.haasJa ? mac : { ...mac, haasJa }
}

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
