import { FittingSelect } from './FittingSelect'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ToolIcon } from '../ToolIcon'
import { t, uiLocale } from '../../ui-language'
import { ALL_LANGUAGES, LANGUAGE_LABELS, type Language } from './shared'
import { playTtsAudio } from './tts-playback'

/** Matches VOICE_REPLY_SAMPLE_RATE / VOICE_REPLY_MAX_SECONDS in main/voice-reply.ts */
const SAMPLE_RATE = 16_000
const MAX_SECONDS = 30
const PLAYBACK_VOLUME = 1
const STORAGE_KEY = 'vocalume.voiceReply'

type Phase = 'idle' | 'requesting' | 'recording' | 'working'
interface Saved { from: Language; to: Language; output: string }

function loadSaved(): Saved {
  const fallback: Saved = { from: 'zh', to: 'ja', output: '' }
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<Saved>
    return {
      from: ALL_LANGUAGES.includes(value.from as Language) ? value.from as Language : fallback.from,
      to: ALL_LANGUAGES.includes(value.to as Language) ? value.to as Language : fallback.to,
      output: typeof value.output === 'string' ? value.output : fallback.output
    }
  } catch {
    return fallback
  }
}

/** Decode a recording to 16 kHz mono samples; the AudioContext resamples. */
async function toSamples(blob: Blob): Promise<Float32Array> {
  const context = new AudioContext({ sampleRate: SAMPLE_RATE })
  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer())
    return decoded.getChannelData(0).subarray(0, SAMPLE_RATE * MAX_SECONDS)
  } finally {
    await context.close().catch(() => undefined)
  }
}

/** Speak in your language; VocaLume says the translation on the chosen speaker or virtual microphone. */
export function VoiceReply({ shortcutPresses, enabled = true }: { shortcutPresses: number; enabled?: boolean }): React.JSX.Element {
  const [saved, setSaved] = useState<Saved>(loadSaved)
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [phase, setPhase] = useState<Phase>('idle')
  const [original, setOriginal] = useState('')
  const [translation, setTranslation] = useState('')
  const [voice, setVoice] = useState<{ audio: Float32Array; sampleRate: number } | null>(null)
  const [status, setStatus] = useState('')
  const recorder = useRef<MediaRecorder | null>(null)
  const limitTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const phaseRef = useRef<Phase>('idle')
  const mounted = useRef(false)
  const session = useRef(new AbortController())
  const changePhase = useCallback((next: Phase): void => {
    phaseRef.current = next
    setPhase(next)
  }, [])

  useEffect(() => {
    session.current = new AbortController()
    mounted.current = enabled
    if (!enabled) { changePhase('idle'); setStatus('') }
    return () => {
      session.current.abort()
      mounted.current = false
      clearTimeout(limitTimer.current)
      const media = recorder.current
      recorder.current = null
      if (media) {
        media.onstop = null
        media.onerror = null
        if (media.state !== 'inactive') media.stop()
        media.stream.getTracks().forEach(track => track.stop())
      }
      phaseRef.current = 'idle'
    }
  }, [enabled, changePhase])

  const update = (next: Partial<Saved>): void => {
    setSaved(previous => {
      const value = { ...previous, ...next }
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(value)) } catch { /* Keep the choice for this session. */ }
      return value
    })
  }

  useEffect(() => {
    const refresh = (): void => {
      navigator.mediaDevices.enumerateDevices()
        .then(list => setDevices(list.filter(device => device.kind === 'audiooutput' && device.deviceId !== 'default')))
        .catch(() => setDevices([]))
    }
    refresh()
    navigator.mediaDevices.addEventListener('devicechange', refresh)
    return () => navigator.mediaDevices.removeEventListener('devicechange', refresh)
  }, [])

  const play = useCallback(async (audio: Float32Array, sampleRate: number) => {
    try {
      await playTtsAudio(audio, sampleRate, PLAYBACK_VOLUME, saved.output, session.current.signal)
    } catch {
      if (mounted.current) setStatus('Could not play the voice.')
    }
  }, [saved.output])

  const finish = useCallback(async (blob: Blob) => {
    const { signal } = session.current
    changePhase('working')
    setStatus('Translating your speech…')
    try {
      const audio = await toSamples(blob)
      if (!mounted.current || signal.aborted) return
      const result = await window.api.voiceReply(audio, saved.from, saved.to)
      if (!mounted.current || signal.aborted) return
      setOriginal(result.original)
      setTranslation(result.translation)
      if (result.voiceError || !result.audio.length) {
        setVoice(null)
        setStatus(result.voiceError ?? 'No voice is available for this language.')
        return
      }
      setVoice({ audio: result.audio, sampleRate: result.sampleRate })
      setStatus('')
      await play(result.audio, result.sampleRate)
    } catch (err) {
      const message = err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : ''
      if (!signal.aborted && mounted.current) setStatus(message || 'Could not translate. Please try again.')
    } finally {
      if (!signal.aborted && mounted.current) changePhase('idle')
    }
  }, [saved.from, saved.to, play, changePhase])

  const start = useCallback(async () => {
    const { signal } = session.current
    if (!mounted.current || phaseRef.current !== 'idle' || saved.from === saved.to) return
    changePhase('requesting')
    setStatus('')
    let stream: MediaStream | undefined
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
      if (!mounted.current || signal.aborted) {
        stream.getTracks().forEach(track => track.stop())
        return
      }
      const chunks: Blob[] = []
      const media = new MediaRecorder(stream)
      const release = (): void => {
        clearTimeout(limitTimer.current)
        media.stream.getTracks().forEach(track => track.stop())
        recorder.current = null
      }
      media.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
      media.onstop = () => {
        release()
        void finish(new Blob(chunks, { type: media.mimeType }))
      }
      media.onerror = () => {
        media.onstop = null
        release()
        changePhase('idle')
        setStatus('Could not translate. Please try again.')
      }
      recorder.current = media
      media.start()
      changePhase('recording')
      limitTimer.current = setTimeout(() => { if (media.state === 'recording') media.stop() }, MAX_SECONDS * 1000)
    } catch {
      stream?.getTracks().forEach(track => track.stop())
      if (signal.aborted) return
      recorder.current = null
      if (mounted.current) {
        changePhase('idle')
        setStatus(stream ? 'Could not translate. Please try again.' : 'Allow microphone access to speak a reply.')
      }
    }
  }, [saved.from, saved.to, finish, changePhase])

  const stop = useCallback(() => {
    if (recorder.current?.state === 'recording') recorder.current.stop()
  }, [])

  const toggle = useCallback(() => {
    if (phaseRef.current === 'recording') stop()
    else void start()
  }, [start, stop])

  // Global shortcut presses arrive as a counter from the settings panel
  const handledPresses = useRef(0)
  useEffect(() => {
    if (shortcutPresses === handledPresses.current) return
    handledPresses.current = shortcutPresses
    toggle()
  }, [shortcutPresses, toggle])

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(translation)
      setStatus('Translation copied.')
    } catch {
      setStatus('Copy the selected translation manually.')
    }
  }

  const options = ALL_LANGUAGES.map(language => <option key={language} value={language}>{t(LANGUAGE_LABELS[language])}</option>)
  const [shortcut, setShortcut] = useState('')
  useEffect(() => {
    void window.api.getShortcutLabels().then(labels => setShortcut(labels['voice-reply']?.shortcut || '')).catch(() => {})
  }, [])
  const intro = {
    en: 'Speak in your language. VocaLume translates it and reads it aloud.',
    'zh-TW': '用你的語言說話，VocaLume 會翻譯並朗讀。', 'zh-CN': '用你的语言说话，VocaLume 会翻译并朗读。',
    ja: '話した内容を VocaLume が翻訳して読み上げます。', ko: '말한 내용을 VocaLume이 번역하고 읽어 줍니다.'
  }[uiLocale()]
  return <>
    <h2>{t('Voice reply')}</h2>
    <div className="text-translation voice-reply">
      <p className="settings-intro">{enabled && shortcut ? t('Speak in your language. VocaLume translates it and says it out loud. Press {0} anywhere to start and again to finish.', [shortcut]) : intro}</p>
      <div className="text-translation-languages">
        <label className="settings-field">
          {t('I speak')}
          <FittingSelect aria-label={t('I speak')} value={saved.from} disabled={phase !== 'idle'} onChange={event => update({ from: event.target.value as Language })}>{options}</FittingSelect>
        </label>
        <button type="button" aria-label={t('Swap languages')} title={t('Swap languages')} disabled={phase !== 'idle'}
          onClick={() => update({ from: saved.to, to: saved.from })}><ToolIcon name="swap" /></button>
        <label className="settings-field">
          {t('Say it in')}
          <FittingSelect aria-label={t('Say it in')} value={saved.to} disabled={phase !== 'idle'} onChange={event => update({ to: event.target.value as Language })}>{options}</FittingSelect>
        </label>
      </div>
      <label className="settings-field">
        {t('Play the voice on')}
        <FittingSelect aria-label={t('Play the voice on')} value={saved.output} disabled={phase !== 'idle'} onChange={event => update({ output: event.target.value })}>
          <option value="">{t('System default')}</option>
          {devices.map(device => <option key={device.deviceId} value={device.deviceId}>{device.label || device.deviceId}</option>)}
        </FittingSelect>
      </label>
      <p className="settings-intro">{t('To be heard in Zoom, Meet or Discord, play the voice on a virtual microphone such as BlackHole 2ch (Mac) or VB-CABLE (Windows), and choose it as the microphone in that app.')}</p>
      <button type="button" className="text-translation-primary" aria-pressed={phase === 'recording'}
        disabled={!enabled || (phase !== 'idle' && phase !== 'recording') || saved.from === saved.to} onClick={toggle}>
        <ToolIcon name={phase === 'recording' ? 'stop' : 'voice'} />
        {t(phase === 'recording' ? 'Stop and translate' : phase === 'working' ? 'Translating your speech…' : 'Start speaking')}
      </button>
      {original && <div className="text-translation-message">
        <label htmlFor="voice-reply-original">{t('You said')}</label>
        <span />
        <textarea id="voice-reply-original" className="settings-input" value={original} readOnly />
      </div>}
      {translation && <div className="text-translation-message">
        <label htmlFor="voice-reply-translation">{t('Translated message')}</label>
        <span>
          <button type="button" disabled={!enabled || !voice || phase !== 'idle'} onClick={() => voice && void play(voice.audio, voice.sampleRate)}>{t('Play again')}</button>
          {' '}
          <button type="button" onClick={copy}>{t('Copy translation')}</button>
        </span>
        <textarea id="voice-reply-translation" className="settings-input" value={translation} readOnly />
      </div>}
      <div role="status">{saved.from === saved.to ? t('Choose two different languages.') : phase === 'recording' ? t('Listening… press again to finish.') : status && t(status)}</div>
    </div>
  </>
}
