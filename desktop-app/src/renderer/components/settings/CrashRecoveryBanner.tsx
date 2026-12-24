import { t } from '../../ui-language'
import React from 'react'

interface CrashRecoveryBannerProps {
  isStarting: boolean
  onResume: () => void
  onDismiss: () => void
}

export function CrashRecoveryBanner({ isStarting, onResume, onDismiss }: CrashRecoveryBannerProps): React.JSX.Element {
  return (
    <div role="alert" aria-live="assertive" aria-atomic="true" style={{
      background: 'var(--inset)',
      border: '1px solid var(--warning)',
      borderRadius: '5px',
      padding: '12px 16px',
      marginBottom: '16px',
      fontSize: '0.8125rem'
    }}>
      <div style={{ color: 'var(--warning)', fontWeight: 600, marginBottom: '6px' }}>{t("Previous session ended unexpectedly")} </div>
      <div style={{ color: 'var(--label)', marginBottom: '8px' }}>{t("Resume with the same engine configuration?")} </div>
      <div style={{ display: 'flex', gap: '8px' }}>
        <button
          onClick={onResume}
          disabled={isStarting}
          style={{
            padding: '6px 16px',
            fontSize: '0.8125rem',
            fontWeight: 600,
            border: 'none',
            borderRadius: '6px',
            cursor: 'pointer',
            color: '#fff',
            background: 'var(--primary)',
            minHeight: '44px'
          }}
        >{t("Resume")} </button>
        <button
          onClick={onDismiss}
          style={{
            padding: '6px 16px',
            fontSize: '0.8125rem',
            fontWeight: 600,
            border: '1px solid var(--active)',
            borderRadius: '6px',
            cursor: 'pointer',
            color: 'var(--label)',
            background: 'transparent',
            minHeight: '44px'
          }}
        >{t("Dismiss")} </button>
      </div>
    </div>
  )
}
