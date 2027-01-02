import { t } from '../../ui-language'
import React, { useCallback, useEffect, useState } from 'react'
import { Section } from './Section'
import { buttonStyle } from './shared'

interface UpdateState {
  state: string
  version?: string
  progress?: number
  error?: string
  currentVersion?: string
  channel?: 'stable' | 'beta'
  installMode?: 'automatic' | 'browser'
  releaseUrl?: string
  managedDisabled?: boolean
}

export function UpdateStatus(): React.JSX.Element {
  const [update, setUpdate] = useState<UpdateState>({ state: 'idle' })

  useEffect(() => {
    // Load current status on mount
    window.api.updateGetStatus().then(setUpdate).catch((err: unknown) => {
      const e = err instanceof Error ? err : new Error(String(err))
      console.warn('[update-status] Failed to fetch update status:', e.message)
    })

    // Listen for status changes from main process
    const unsub = window.api.onUpdateStatus(setUpdate)
    return () => unsub()
  }, [])

  const handleCheck = useCallback(async () => {
    const result = await window.api.updateCheck()
    if (result.error) {
      setUpdate((previous) => ({ ...previous, state: 'error', error: result.error }))
    }
  }, [])

  const handleDownload = useCallback(async () => {
    const result = await window.api.updateDownload()
    if (result.error) {
      setUpdate((previous) => ({ ...previous, state: 'error', error: result.error }))
    }
  }, [])

  const handleInstall = useCallback(async () => {
    const result = await window.api.updateInstall()
    if (result.deferred) {
      setUpdate((prev) => ({
        ...prev,
        state: 'downloaded',
        error: 'Update will install when you quit the app'
      }))
    }
  }, [])

  const handleChannelChange = useCallback(async (event: React.ChangeEvent<HTMLSelectElement>) => {
    const channel = event.target.value as 'stable' | 'beta'
    setUpdate((previous) => ({ ...previous, channel, state: 'checking' }))
    const result = await window.api.updateSetChannel(channel)
    if (result.error) setUpdate((previous) => ({ ...previous, state: 'error', error: result.error }))
  }, [])

  if (update.managedDisabled) {
    return <Section label={t("App Updates")}><p role="status">{t("Auto-updates managed by organization")}</p></Section>
  }

  const channelControl = (
    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '10px' }}>
      <label htmlFor="update-channel" style={{ fontSize: '0.75rem', color: 'var(--label)' }}>{t("Update channel")}</label>
      <select id="update-channel" value={update.channel ?? 'beta'} onChange={handleChannelChange}
        style={{ background: 'var(--canvas)', color: 'var(--text)', border: '1px solid var(--line)', borderRadius: '6px', padding: '6px' }}>
        <option value="stable">{t("Stable")}</option>
        <option value="beta">{t("Beta")}</option>
      </select>
      {update.currentVersion && <span style={{ fontSize: '0.75rem', color: 'var(--dim)' }}>{t("Current v")}{update.currentVersion}</span>}
    </div>
  )

  // Don't render anything when idle and no update info
  if (update.state === 'idle' || update.state === 'not-available') {
    return (
      <Section label={t("App Updates")}>
        {channelControl}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ fontSize: '0.8125rem', color: 'var(--label)' }}>
            {update.state === 'not-available' && update.version
              ? t("Up to date (v{0})", [update.version])
              : t("No update info")}
          </span>
          <button
            onClick={handleCheck}
            style={{
              padding: '6px 12px',
              fontSize: '0.75rem',
              fontWeight: 600,
              background: 'var(--active)',
              color: 'var(--text)',
              border: 'none',
              borderRadius: '6px',
              cursor: 'pointer',
              minHeight: '44px'
            }}
          >{t("Check for Updates")} </button>
        </div>
      </Section>
    )
  }

  return (
    <Section label={t("App Updates")}>
      {channelControl}
      <div style={{
        background: 'var(--inset)',
        borderRadius: '5px',
        padding: '12px 16px',
        border: update.state === 'available' || update.state === 'downloaded'
          ? '1px solid var(--primary)'
          : '1px solid var(--active)'
      }}>
        {update.state === 'checking' && (
          <div style={{ fontSize: '0.8125rem', color: 'var(--label)' }}>{t("Checking for updates...")} </div>
        )}

        {update.state === 'available' && (
          <>
            <div style={{ fontSize: '0.8125rem', color: 'var(--text)', marginBottom: '8px' }}>{t("Version")} {update.version} {t("is available")} </div>
            <button
              onClick={handleDownload}
              style={{
                ...buttonStyle,
                background: 'var(--primary)',
                fontSize: '0.8125rem',
                padding: '8px',
                marginTop: 0
              }}
            >
              {update.installMode === 'browser' ? t("Open Verified Download Page") : t("Download Update")}
            </button>
          </>
        )}

        {update.state === 'downloading' && (
          <div>
            <div style={{ fontSize: '0.8125rem', color: 'var(--text)', marginBottom: '8px' }}>{t("Downloading update...")} {update.progress !== undefined ? `${update.progress}%` : ''}
            </div>
            <div style={{
              width: '100%',
              height: '6px',
              background: 'var(--active)',
              borderRadius: '3px',
              overflow: 'hidden'
            }}>
              <div style={{
                width: `${update.progress ?? 0}%`,
                height: '100%',
                background: 'var(--primary)',
                borderRadius: '3px',
                transition: 'width 0.3s ease'
              }} />
            </div>
          </div>
        )}

        {update.state === 'downloaded' && (
          <>
            <div style={{ fontSize: '0.8125rem', color: 'var(--text)', marginBottom: '8px' }}>{t("Version")} {update.version} {t("is ready to install")} </div>
            {update.error && (
              <div style={{ fontSize: '0.75rem', color: 'var(--warning)', marginBottom: '8px' }}>
                {t(update.error)}
              </div>
            )}
            <button
              onClick={handleInstall}
              style={{
                ...buttonStyle,
                background: 'var(--primary)',
                fontSize: '0.8125rem',
                padding: '8px',
                marginTop: 0
              }}
            >{t("Restart & Install")} </button>
          </>
        )}

        {update.state === 'error' && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', maxWidth: '100%' }}>
            <span style={{ fontSize: '0.75rem', color: 'var(--error)', wordBreak: 'break-word', minWidth: 0 }}>{t("Update check failed")}{update.error ? `: ${t(update.error)}` : ''}
            </span>
            <button
              onClick={handleCheck}
              style={{
                padding: '6px 12px',
                fontSize: '0.75rem',
                fontWeight: 600,
                background: 'var(--active)',
                color: 'var(--text)',
                border: 'none',
                borderRadius: '6px',
                cursor: 'pointer',
                minHeight: '44px'
              }}
            >{t("Retry")} </button>
          </div>
        )}
      </div>
    </Section>
  )
}
