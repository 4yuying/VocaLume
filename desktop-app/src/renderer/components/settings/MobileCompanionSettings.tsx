import { useEffect, useState } from 'react'
import { t } from '../../ui-language'

type Status = Awaited<ReturnType<Window['api']['mobileCompanionStatus']>>

const WIFI_KEY = 'mobileCompanionWifi'

function savedWifi(): boolean {
  try { return localStorage.getItem(WIFI_KEY) === 'true' } catch { return false }
}

export function MobileCompanionSettings() {
  const [status, setStatus] = useState<Status>(null)
  const [wifi, setWifi] = useState(savedWifi)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState(false)

  useEffect(() => {
    let active = true
    void window.api.mobileCompanionStatus().then(value => {
      if (active) setStatus(value)
    }).catch(() => {
      if (active) setError(true)
    }).finally(() => {
      if (active) setBusy(false)
    })
    return () => { active = false }
  }, [])

  async function setEnabled(enabled: boolean) {
    setBusy(true)
    setError(false)
    try {
      setStatus(await window.api.setMobileCompanion(enabled, wifi))
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <details className="settings-disclosure">
      <summary>{t('Mobile companion')}</summary>
      <p>{t('Use your phone to translate text or read live captions from this computer.')}</p>
      <label>
        <input type="checkbox" checked={status?.wifi ?? wifi} disabled={busy || Boolean(status)} onChange={event => {
          setWifi(event.target.checked)
          try { localStorage.setItem(WIFI_KEY, String(event.target.checked)) } catch { /* Keep the choice for this session. */ }
        }} />
        {' '}{t('Allow phones on the same Wi-Fi')}
      </label>
      <p>{t('This connection is not encrypted. Use it only on Wi-Fi you trust.')}</p>
      <button type="button" disabled={busy} onClick={() => void setEnabled(!status)}>
        {t(status ? 'Stop mobile companion' : 'Start mobile companion')}
      </button>
      {status && <>
        <label className="settings-field">
          {t('Pairing code')}
          <input className="settings-input" value={status.pairingCode} readOnly onFocus={event => event.currentTarget.select()} />
        </label>
        {status.wifiUrls.map(address => (
          <label className="settings-field" key={address}>
            {t('Phone address')}
            <input className="settings-input" value={address} readOnly onFocus={event => event.currentTarget.select()} />
          </label>
        ))}
        {status.wifi && (status.wifiUrls.length > 0 ? <>
          <p>{t('Connect your phone to the same Wi-Fi, open this address in its browser and enter the pairing code.')}</p>
          <p>{t('The phone may turn its screen off over Wi-Fi. Set Auto-Lock to a longer time if it does.')}</p>
        </> : <p role="alert">{t('No Wi-Fi address was found. Connect this computer to Wi-Fi, then turn mobile companion off and on.')}</p>)}
        <label className="settings-field">
          {t('Local preview URL')}
          <input className="settings-input" value={status.url} readOnly onFocus={event => event.currentTarget.select()} />
        </label>
        <button type="button" disabled={busy} onClick={() => void window.api.openMobileCompanion().catch(() => setError(true))}>
          {t('Open local preview')}
        </button>
        {!status.wifi && <>
          <p>{t('On your phone, open the private HTTPS address from Tailscale Serve and enter the pairing code.')}</p>
          <p>{t('Forward the port shown above to your devices with Tailscale Serve. Keep VocaLume running on this computer.')}</p>
        </>}
      </>}
      {error && <p role="alert">{t('Could not open or configure the mobile companion. Check the local port and try again.')}</p>}
    </details>
  )
}
