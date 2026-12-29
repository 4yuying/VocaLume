import { FittingSelect } from './FittingSelect'
import React, { useEffect, useRef, useState } from 'react'
import { ToolIcon } from '../ToolIcon'
import { t } from '../../ui-language'
import { ALL_LANGUAGES, LANGUAGE_LABELS, type Language } from './shared'

const MAX_MESSAGE_LENGTH = 3000
const TYPING_DELAY_MS = 700

// A small, local hint for the text tab. Ambiguous Han-only names and
// short Latin labels still need an explicit source. Never save a guess.
export function guessTextLanguage(message: string): Language | undefined {
  const text = message.normalize('NFKC').replace(/https?:\/\/\S+|[\w.+-]+@[\w.-]+/gu, '')
  const has = (expression: RegExp): boolean => expression.test(text)
  const kana = has(/[\p{Script=Hiragana}\p{Script=Katakana}]/u)
  const hangul = has(/\p{Script=Hangul}/u)
  if (kana && hangul) return undefined
  if (kana) return 'ja'
  if (hangul) return 'ko'
  if (has(/\p{Script=Han}/u)) {
    if (has(/[這这個个了們们對对還还嗎吗與与在會会請请說说讓让著為为從从裡里你她謝谢]/u) &&
        (text.match(/\p{Script=Han}/gu)?.length ?? 0) >= 3) return 'zh'
    return undefined
  }
  if (has(/\p{Script=Thai}/u)) return 'th'
  if (has(/^[a-z\s\p{P}\p{N}]+$/iu) && has(/\b(?:the|is|are|this|it|we|they|you|please|hello|thanks|have|would|where|what|with|will|should|your|don't)\b/iu)) return 'en'
  return undefined
}

export function textDestination(source: Language | undefined, preferred: Language, automatic: boolean): Language {
  if (!automatic || !source || source !== preferred) return preferred
  return source === 'ja' ? 'zh' : 'ja'
}

// cancel-text acknowledges the abort signal, but the main process remains
// busy until translate-text settles. Only the latest edit can take that slot.
export async function runTextRequest(slot: { current: Promise<string> | undefined },
  current: () => boolean, send: () => Promise<string>): Promise<string | undefined> {
  if (slot.current) {
    try { await slot.current } catch { /* The previous caller handles its own error. */ }
  }
  if (!current()) return
  const request = send()
  slot.current = request
  try { return await request }
  finally { if (slot.current === request) slot.current = undefined }
}

interface Submission {
  message: string
  source: Language
  target: Language
  active: boolean
  enabled: boolean
  busy: boolean
  composing: boolean
}

export function canSubmitText({ message, source, target, active, enabled, busy, composing }: Submission): boolean {
  return active && enabled && !busy && !composing && source !== target &&
    message.length <= MAX_MESSAGE_LENGTH && message.trim().length > 0
}

export function TextTranslation({ active = true, enabled = true }: { active?: boolean; enabled?: boolean }): React.JSX.Element {
  const [choice, setSource] = useState<Language | 'auto'>('ja')
  const [preferred, setTarget] = useState<Language>('zh')
  const [pinned, setPinned] = useState(false)
  const [asYouType, setAsYouType] = useState(false)
  const armed = useRef(false)
  const [message, setMessage] = useState('')
  const [translation, setTranslation] = useState<string | null>(null)
  const [modelState, setModelState] = useState<'loading' | 'ready' | ''>('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [preview, setPreview] = useState('')
  // Composition input is visible in the controlled textarea before the IME commits it.
  // Keep native Enter handling, and guard a submit even before React renders again.
  const composing = useRef(false)
  const [inComposition, setInComposition] = useState(false)
  const markComposition = (value: boolean): void => {
    composing.current = value
    setInComposition(value)
  }
  const pending = useRef<number | undefined>(undefined)
  const inFlight = useRef<Promise<string> | undefined>(undefined)
  const automaticRequest = useRef(false)
  const revision = useRef(0)
  const input = useRef<HTMLTextAreaElement>(null)
  const output = useRef<HTMLTextAreaElement>(null)

  const cancel = (): void => {
    if (pending.current === undefined) return
    void window.api.cancelText(pending.current).catch(() => {})
    pending.current = undefined
    revision.current++
    setBusy(false)
    setPreview('')
  }
  useEffect(() => {
    setModelState('')
    if (!active || !enabled) {
      armed.current = false
      revision.current++
      markComposition(false)
      cancel()
      return
    }
    let closed = false
    let timer = setTimeout(() => setModelState('loading'), 120)
    void window.api.prepareText().catch(() => false).then(ready => {
      if (closed) return
      clearTimeout(timer)
      setModelState(ready ? 'ready' : '')
      // Readiness is a point-in-time acknowledgement, not a permanent lease.
      if (ready) timer = setTimeout(() => setModelState(''), 5000)
    })
    return () => {
      closed = true
      clearTimeout(timer)
    }
  }, [active, enabled])
  useEffect(() => () => cancel(), [])
  const clearResult = (): void => {
    armed.current = false
    cancel()
    revision.current++
    setTranslation(null)
    setStatus('')
  }

  const updateMessage = (value: string): void => {
    clearResult()
    if (!value.trim()) setPinned(false)
    armed.current = asYouType && active && enabled
    setMessage(value)
  }

  const paste = async (): Promise<void> => {
    const current = revision.current
    try {
      const text = await navigator.clipboard.readText()
      if (revision.current !== current) return
      if (!text.trim()) {
        setStatus('Clipboard has no text.')
        return
      }
      updateMessage(text)
      input.current?.focus()
    } catch {
      if (revision.current !== current) return
      setStatus('Paste directly into the message field.')
      input.current?.focus()
    }
  }

  const guess = choice === 'auto' && !inComposition ? guessTextLanguage(message) : undefined
  const source = choice === 'auto' ? guess : choice
  const target = textDestination(source, preferred, choice === 'auto' && !pinned)
  const submission = { message, source: source ?? target, target, active, enabled, busy }
  const translate = async (event?: React.FormEvent): Promise<void> => {
    event?.preventDefault()
    if (!source || pending.current !== undefined ||
        !canSubmitText({ ...submission, composing: composing.current || inComposition })) return
    armed.current = false
    const current = ++revision.current
    pending.current = current
    automaticRequest.current = event === undefined
    setBusy(true)
    setStatus('')
    setTranslation(null)
    try {
      const result = await runTextRequest(inFlight, () => pending.current === current,
        () => window.api.translateText(message, source, target, current, value => {
          if (pending.current === current) setPreview(value)
        }))
      if (result !== undefined && revision.current === current) setTranslation(result)
    } catch {
      if (revision.current === current) setStatus('Could not translate. Please try again.')
    } finally {
      if (pending.current === current) {
        pending.current = undefined
        setPreview('')
        setBusy(false)
      }
    }
  }

  // Only a new edit may arm the local request. Cancelling, switching
  // tabs, changing languages or restoring power must not replay a draft.
  useEffect(() => {
    if (!armed.current || !active || !enabled || !asYouType || busy || inComposition || !source) return
    const expected = revision.current
    const timer = setTimeout(() => {
      if (expected === revision.current && armed.current && !composing.current) void translate()
    }, TYPING_DELAY_MS)
    return () => clearTimeout(timer)
  }, [active, enabled, asYouType, busy, inComposition, message, source, target])

  const copy = async (): Promise<void> => {
    if (!translation?.trim()) return
    const current = revision.current
    try {
      await navigator.clipboard.writeText(translation)
      if (revision.current === current) setStatus('Translation copied.')
    } catch {
      if (revision.current !== current) return
      output.current?.focus()
      output.current?.select()
      setStatus('Copy the selected translation manually.')
    }
  }

  const options = ALL_LANGUAGES.map(language => <option key={language} value={language}>{t(LANGUAGE_LABELS[language])}</option>)
  return <>
    <h2>{t('Text translation')}
      <small aria-live="polite" data-model-state={modelState} style={{ fontSize: '0.7em', fontWeight: 400 }}>
        {modelState && ` · ${t(modelState === 'loading' ? 'Loading models...' : 'Engine ready')}`}
      </small>
    </h2>
    <form className="text-translation" onSubmit={translate}>
      <div className="text-translation-languages">
        <label className="settings-field">
          {t('Source language')}
          <FittingSelect aria-label={t('Source language')} value={choice} onChange={event => { clearResult(); setSource(event.target.value as Language | 'auto') }}>
            <option value="auto">{t('Auto-detect')}{guess ? ' · ' + t(LANGUAGE_LABELS[guess]) : ''}</option>
            {options}
          </FittingSelect>
        </label>
        <button type="button" aria-label={t('Swap languages')} title={t('Swap languages')} disabled={!source} onClick={() => {
          if (!source) return
          clearResult()
          setPinned(true)
          setSource(target)
          setTarget(source)
        }}><ToolIcon name="swap" /></button>
        <label className="settings-field">
          {t('Target language')}
          <FittingSelect aria-label={t('Target language')} value={target} onChange={event => { clearResult(); setPinned(true); setTarget(event.target.value as Language) }}>{options}</FittingSelect>
        </label>
      </div>
      <label className="text-translation-auto">
        <input type="checkbox" checked={asYouType} disabled={!enabled} onChange={event => {
          armed.current = false
          setAsYouType(event.target.checked)
          if (!event.target.checked && automaticRequest.current) cancel()
        }} />
        {t('Translate on device after typing')}
      </label>
      <div className="text-translation-message">
        <label htmlFor="text-translation-source">{t('Original message')}</label>
        <button type="button" onClick={paste}>{t('Paste')}</button>
        <textarea id="text-translation-source" className="settings-input" ref={input} value={message}
          onCompositionStart={() => { markComposition(true); cancel() }}
          onCompositionEnd={event => {
            markComposition(false)
            if (event.currentTarget.value !== message) updateMessage(event.currentTarget.value)
          }}
          onChange={event => updateMessage(event.target.value)} />
      </div>
      <button type="submit" className="text-translation-primary" disabled={!canSubmitText({ ...submission, composing: inComposition })}>
        {t(busy ? 'Translating message…' : 'Translate')}
      </button>
      <div className="text-translation-message">
        <label htmlFor="text-translation-result">{t('Translated message')}</label>
        <button type="button" disabled={!translation?.trim()} onClick={copy}>{t('Copy translation')}</button>
        <textarea id="text-translation-result" className="settings-input" ref={output} value={translation ?? preview} aria-busy={busy}
          readOnly={translation === null} onChange={event => { revision.current++; setTranslation(event.target.value); setStatus('') }} />
      </div>
      {busy && <button type="button" onClick={cancel}>{t('Cancel')}</button>}
      <div role="status">
        {message.length > MAX_MESSAGE_LENGTH ? t('Messages must be 3000 characters or fewer.')
          : !source && message.trim() && !inComposition ? t('Select the source language for this text.')
          : source === target ? t('Choose two different languages.') : status && t(status)}
      </div>
    </form>
  </>
}
