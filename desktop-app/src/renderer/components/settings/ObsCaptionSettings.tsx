import { FittingSelect } from './FittingSelect'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { retainObsStatus, watchObsStatus } from './obs-status-watch'
import { obsCaptionTimeouts } from '../../../obs-caption-timeout'
import { t } from '../../ui-language'

type Status = Awaited<ReturnType<Window['api']['obsCaptionStatus']>>

export function ObsCaptionSettings({ active = true }: { active?: boolean }) {
  const disclosure = useRef<HTMLDetailsElement>(null)
  const [status, setStatus] = useState<Status>()
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [transport, setTransport] = useState<Status['transport']>('file')
  const [source, setSource] = useState('')

  useEffect(() => {
    void window.api.obsCaptionStatus().then(initial => {
      setStatus(initial)
      setTransport(initial.transport)
      setSource(initial.source)
    }).catch(() => setActionError('Could not configure OBS caption output.'))
  }, [])

  // The initial snapshot above owns the editable draft. Refresh only the
  // displayed status, and invalidate pre-save reads before committing a change.
  useLayoutEffect(() => {
    const panel = disclosure.current
    if (!panel || !active || busy || status?.transport !== 'push' || status.mode === 'off') return
    return watchObsStatus(panel, () => window.api.obsCaptionStatus(), next => {
      setStatus(previous => retainObsStatus(previous, next))
    })
  }, [active, busy, status?.transport, status?.mode])

  async function update(request: () => Promise<Status>) {
    setBusy(true)
    setActionError('')
    try {
      setStatus(await request())
    } catch {
      setActionError('Could not configure OBS caption output.')
    } finally {
      setBusy(false)
    }
  }

  async function applyTransport() {
    setBusy(true)
    setActionError('')
    try {
      const next = await window.api.configureObsCaptionTransport(transport, source)
      setStatus(next)
      if (next.error) setActionError(next.error)
    } catch {
      setActionError('Could not configure OBS caption output.')
    } finally {
      setBusy(false)
    }
  }

  const error = actionError || status?.error
  return (
    <details ref={disclosure} className="settings-disclosure">
      <summary>{t('OBS live captions')}</summary>
      <label className="settings-field">
        {t('OBS caption output')}
        <FittingSelect disabled={!status || busy} value={status?.mode ?? 'off'}
          onChange={event => {
            const mode = event.target.value as Status['mode']
            void update(() => window.api.configureObsCaptions(mode))
          }}>
          <option value="off">{t('Off')}</option>
          <option value="translation">{t('Translation only')}</option>
          <option value="bilingual">{t('Original and translation')}</option>
          <option value="source">{t('Original only')}</option>
        </FittingSelect>
      </label>
      {status && status.mode !== 'off' && (
        <>
          <label className="settings-field">
            {t('Clear OBS captions after')}
            <select disabled={busy} value={status.timeoutSeconds}
              onChange={event => {
                const seconds = Number(event.target.value)
                void update(() => window.api.setObsCaptionTimeout(seconds))
              }}>
              <option value="0">{t('Keep until the next caption')}</option>
              {obsCaptionTimeouts.map(seconds =>
                <option key={seconds} value={seconds}>{t('{0} 秒', [seconds])}</option>
              )}
            </select>
          </label>
          <label>
            <input type="checkbox" checked={status.hideDesktopOverlay} disabled={busy}
              onChange={event => {
                const enabled = event.target.checked
                void update(() => window.api.setObsOnly(enabled))
              }} />
            {t('Hide desktop subtitles while using OBS')}
          </label>
          {status.browserUrl && (
            <>
              <a href={new URL('./obs-browser-scene.json', import.meta.url).href} download="VocaLume Browser Captions.json">
                {t('Download OBS browser scene')}
              </a>
              {navigator.platform.startsWith('Mac')
                ? <p>{t('In OBS, import and select the downloaded scene collection, then quit and reopen OBS.')}</p>
                : <p>{t('In OBS, add a Browser source from the Sources panel and paste this URL.')}</p>}
              <label className="settings-field">
                {t('OBS Browser Source URL')}
                <input className="settings-input" value={status.browserUrl} readOnly />
              </label>
            </>
          )}
          <p>{t('In OBS, unlock and select the caption source, then drag it or use its red resize handles in the preview.')}</p>
          {status.pushAvailable && (
            <>
              <div className="settings-field">
                <label htmlFor="obs-output-method">{t('OBS output method')}</label>
                <FittingSelect id="obs-output-method" disabled={busy} value={transport}
                  onChange={event => setTransport(event.target.value as Status['transport'])}>
                  <option value="file">{t('Caption file')}</option>
                  <option value="push">{t('Direct push to OBS')}</option>
                </FittingSelect>
              </div>
              {transport === 'push' && (
                <>
                  <p>{t('In OBS, enable WebSocket with a password. Add a text source with Read from file turned off, then enter its exact name here.')}</p>
                  <label className="settings-field">
                    {t('OBS text source name')}
                    <input className="settings-input" value={source} maxLength={256} disabled={busy}
                      onChange={event => setSource(event.target.value)} />
                  </label>
                </>
              )}
              <button type="button" disabled={busy || (transport === 'push' && !source.trim()) ||
                (transport === 'file' && status.transport === 'file')} onClick={() => void applyTransport()}>
                {t('Apply OBS output method')}
              </button>
              <p role="status">{t(status.transport === 'push' ? 'Active: Direct push to OBS' : 'Active: Caption file')}</p>
            </>
          )}
          {status.transport === 'file' && transport === 'file' && (
            <>
              <p>{t('In OBS, add a Text source and enable Read from file. Select this file after enabling output.')}</p>
              <input className="settings-input" aria-label={t('OBS caption file path')} value={status.path} readOnly />
            </>
          )}
        </>
      )}
      {error && <p role="alert">{t(error)}</p>}
    </details>
  )
}
