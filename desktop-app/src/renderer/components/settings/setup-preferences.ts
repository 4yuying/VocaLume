import type { EngineMode, Language, SourceLanguage } from './shared'

export interface SetupDraft {
  sourceLanguage?: SourceLanguage
  targetLanguage?: Language
  engineMode?: EngineMode
}

export async function readSetup(api: Pick<Window['api'], 'quickStartIsCompleted'>): Promise<'done' | 'required' | 'error'> {
  try { return await api.quickStartIsCompleted() === true ? 'done' : 'required' }
  catch { return 'error' }
}

// Commit the completion flag and just the edited fields in the same store.set.
// A failed second IPC must never leave a discarded draft in the preferences.
export async function persistSetup(api: Pick<Window['api'], 'saveSettings' | 'quickStartSkip'>,
  draft: SetupDraft | undefined): Promise<void> {
  if (!draft) {
    if (!(await api.quickStartSkip()).success) throw new Error('Setup incomplete')
    return
  }
  const changes: Record<string, unknown> = { hasCompletedSetup: true }
  if (draft.sourceLanguage) changes.sourceLanguage = draft.sourceLanguage
  if (draft.targetLanguage) changes.targetLanguage = draft.targetLanguage
  if (draft.engineMode) changes.translationEngine = draft.engineMode
  await api.saveSettings(changes)
}
