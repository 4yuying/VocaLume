import { t } from '../../ui-language'
import React from 'react'

export function Section({ label, children, role, helpText }: { label: string; children: React.ReactNode; role?: string; helpText?: string }): React.JSX.Element {
  return (
    <section className="control-section" role={role} aria-label={t(label)}>
      <div className="section-heading">
        <h2>{t(label)}</h2>
        {helpText && <details className="field-help">
          <summary title={t(helpText)} aria-label={t("Help: {0}", [helpText])}>?</summary>
          <div>{t(helpText)}</div>
        </details>}
      </div>
      {children}
    </section>
  )
}
