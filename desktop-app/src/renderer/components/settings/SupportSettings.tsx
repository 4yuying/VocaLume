import { localizedWebsiteUrl } from '../../../../../extension/website-language.mjs'
import { t, useUiLanguage } from '../../ui-language'
import React, { useState } from 'react'
import { Section } from './Section'

const links = {
  bug: 'https://github.com/4yuying/VocaLume/issues/new?template=bug-report.yml',
  translation: 'https://github.com/4yuying/VocaLume/issues/new?template=translation-quality.yml',
  privacy: 'https://github.com/4yuying/VocaLume/blob/main/docs/legal/privacy.md'
}

const actionStyle: React.CSSProperties = {
  minHeight: '40px', padding: '7px 10px', borderRadius: '6px', border: '1px solid var(--line)',
  background: 'var(--inset)', color: 'var(--text)', cursor: 'pointer', fontSize: '0.75rem'
}

export function SupportSettings(): React.JSX.Element {
  const preference = useUiLanguage()
  const [message, setMessage] = useState('')
  const open = async (url: string): Promise<void> => {
    const result = await window.api.openSupportUrl(url)
    if (result.error) setMessage(result.error)
  }
  const exportDiagnostics = async (): Promise<void> => {
    const result = await window.api.exportDiagnostics()
    if (result.success) setMessage('Diagnostics exported. Review the file before attaching it to a report.')
    else if (result.error) setMessage(result.error)
  }
  return (
    <Section label={t("Support & Privacy")}>
      <p style={{ color: 'var(--label)', fontSize: '0.75rem', lineHeight: 1.5 }}>{t("Diagnostic exports exclude API keys, microphone audio, captions, and translation text.")} </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
        <button type="button" style={actionStyle} onClick={() => open(localizedWebsiteUrl(preference))}>{t("Official website")}</button>
        <button style={actionStyle} onClick={exportDiagnostics}>{t("Export Diagnostics")}</button>
        <button style={actionStyle} onClick={() => open(links.bug)}>{t("Report a Problem")}</button>
        <button style={actionStyle} onClick={() => open(links.translation)}>{t("Report Translation Quality")}</button>
        <button style={actionStyle} onClick={() => open(links.privacy)}>{t("Privacy Information")}</button>
      </div>
      {message && <p role="status" style={{ color: 'var(--link)', fontSize: '0.75rem' }}>{t(message)}</p>}
    </Section>
  )
}
