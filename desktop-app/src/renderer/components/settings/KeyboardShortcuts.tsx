import { t, uiLocale } from '../../ui-language'
import React, { useEffect, useState } from 'react'
import { Section } from './Section'

interface ShortcutLabel {
  action: string
  shortcut: string
}

export function KeyboardShortcuts(): React.JSX.Element {
  const [shortcuts, setShortcuts] = useState<Record<string, ShortcutLabel> | null>(null)

  useEffect(() => {
    window.api.getShortcutLabels().then(setShortcuts).catch(() => setShortcuts({}))
  }, [])

  if (!shortcuts) return <div style={{ color: 'var(--dim)', fontSize: '0.75rem' }}>{t("Loading shortcuts...")}</div>

  if (!Object.keys(shortcuts).length) return <p className="settings-intro" role="status">{{
    en: 'No global shortcuts are active.', 'zh-TW': '目前沒有啟用的全域快捷鍵。', 'zh-CN': '目前没有启用的全局快捷键。',
    ja: '有効なグローバルショートカットはありません。', ko: '활성화된 전역 단축키가 없습니다.'
  }[uiLocale()]}</p>

  return (
    <Section label={t("Keyboard Shortcuts")}>
      <div style={containerStyle}>
        {Object.values(shortcuts).map((s) => (
          <div key={s.shortcut} style={rowStyle}>
            <span style={actionStyle}>{t(s.action)}</span>
            <kbd style={kbdStyle}>{s.shortcut}</kbd>
          </div>
        ))}
      </div>
    </Section>
  )
}

const containerStyle: React.CSSProperties = {
  background: 'var(--inset)',
  borderRadius: '6px',
  padding: '8px 12px',
  fontSize: '0.75rem'
}

const rowStyle: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  flexWrap: 'wrap', gap: '6px',
  alignItems: 'center',
  padding: '4px 0'
}

const actionStyle: React.CSSProperties = {
  color: 'var(--label)'
}

const kbdStyle: React.CSSProperties = {
  background: 'var(--active)',
  color: 'var(--text)',
  padding: '2px 8px',
  borderRadius: '4px',
  fontSize: '0.75rem',
  fontFamily: 'monospace',
  overflowWrap: 'anywhere',
  border: '1px solid var(--line)'
}
