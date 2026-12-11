/** HY-MT1.5 is trained with user-only translation prompts, not the wrapper's
 * default helpful-assistant system message. Clear it on creation and reuse. */
export function resetTranslationHistory(
  session: { setChatHistory(history: []): void; resetChatHistory(): void },
  modelType: string
): void {
  if (['hunyuan-mt-15', 'hunyuan-mt-2', 'hunyuan-mt-3'].includes(modelType)) session.setChatHistory([])
  else session.resetChatHistory()
}

/** Small translation models can translate reference history instead of the input.
 * Keep terminology but do not prepend earlier utterances to these models. */
export function translationContextForModel<T extends { previousSegments?: unknown[]; sourceContext?: string; streamTerms?: string[] }>(
  context: T | undefined, modelType: string
): T | undefined {
  if (!context || !['hunyuan-mt-15', 'hunyuan-mt-2', 'hunyuan-mt-3'].includes(modelType)) return context
  // The adjacent source question is used by conservative reply rules only.
  // Passing it into this small model caused question/answer leakage in A/B tests.
  const safe = { ...context, previousSegments: [] }
  delete safe.sourceContext
  // Stream names reach these models through the glossary; the extra name-list
  // instruction is translated or echoed by them, like reference history is.
  delete safe.streamTerms
  return safe
}
