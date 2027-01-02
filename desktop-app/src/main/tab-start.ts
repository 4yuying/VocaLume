import type { EngineConfig } from '../engines/types'

type TabStart = {
  platform: string
  arch: string
  owner: string
  source: string
  config: EngineConfig
  overlap: boolean
  speechReady: boolean
  textReady: boolean
  restricted: boolean
}

/** Start the engines independently only when both weights are already installed.
 * Overlap includes the translation switch, file/voice, target and adaptive routing checks. */
export function canOverlapTabStartup(t: TabStart): boolean {
  return t.owner === 'extension' && t.platform === 'darwin' && t.arch === 'arm64' &&
    t.source === 'ja' && t.overlap && !t.restricted && t.speechReady && t.textReady &&
    t.config.mode === 'cascade' && t.config.sttEngineId === 'haas-ja-fast' &&
    t.config.translatorEngineId === 'plamo-3'
}
