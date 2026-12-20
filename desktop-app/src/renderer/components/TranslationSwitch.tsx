import React from 'react'
import { t, uiLocale } from '../ui-language'

const labels = {
  en: ['On', 'Off', 'Inspector', 'Could not save the translation setting. Try again.'],
  'zh-TW': ['開啟', '關閉', '檢視器', '無法儲存翻譯開關設定，請再試一次。'],
  'zh-CN': ['开启', '关闭', '检查器', '无法保存翻译开关设置，请重试。'],
  ja: ['オン', 'オフ', 'インスペクタ', '翻訳設定を保存できませんでした。もう一度お試しください。'],
  ko: ['켬', '끔', '검사기', '번역 설정을 저장할 수 없습니다. 다시 시도하세요.']
}

export function inspectorLabel(): string { return labels[uiLocale()][2] }

export function TranslationSwitch({ enabled, pending, error, onToggle }: {
  enabled: boolean; pending: boolean; error: boolean; onToggle: () => void
}): React.JSX.Element {
  const [on, off, , message] = labels[uiLocale()]
  return <>
    <button type="button" className="translation-switch" role="switch" aria-checked={enabled}
      aria-label={t('Translation')} aria-disabled={pending} onClick={() => { if (!pending) onToggle() }}>
      <span>{t('Translation')}</span><span className="switch-track" />
      <span className="power-state">{enabled ? on : off}</span>
    </button>
    {error && <span className="power-error" role="alert">{message}</span>}
  </>
}
