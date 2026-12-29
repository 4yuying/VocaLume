import { word } from './model-words'
import { FittingSelect } from './FittingSelect'
import { t } from '../../ui-language'
import React from 'react'
import { ToolIcon } from '../ToolIcon'
import { Section } from './Section'
import { ALL_LANGUAGES, LANGUAGE_LABELS, selectStyle } from './shared'
import type { Language, SourceLanguage } from './shared'

interface LanguageSettingsProps {
  sourceLanguage: SourceLanguage
  onSourceLanguageChange: (v: SourceLanguage) => void
  targetLanguage: Language
  onTargetLanguageChange: (v: Language) => void
  disabled: boolean
  transcriptionOnly?: boolean
}

export function LanguageSettings({
  sourceLanguage,
  onSourceLanguageChange,
  targetLanguage,
  onTargetLanguageChange,
  disabled,
  transcriptionOnly = false
}: LanguageSettingsProps): React.JSX.Element {
  return (
    <Section label={t("Language")}>
      <div className="text-translation-languages">
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--label)', marginBottom: '4px' }}>{t("Spoken language")} </div>
          <FittingSelect
            id="vl-spoken-language"
            value={sourceLanguage}
            onChange={(e) => {
              const newSource = e.target.value as SourceLanguage
              onSourceLanguageChange(newSource)
              if (!transcriptionOnly && newSource !== 'auto' && newSource === targetLanguage) {
                onTargetLanguageChange(newSource === 'yue' ? 'zh' : newSource === 'en' ? 'ja' : 'en')
              }
            }}
            style={selectStyle}
            disabled={disabled}
            aria-label={t("Spoken language")}
          >
            <option value="auto">{t("Auto-detect")}</option>
            <option value="yue">{t("Cantonese")}</option>
            {ALL_LANGUAGES.map((lang) => (
              <option key={lang} value={lang}>{lang === 'zh' ? word('zh') : t(LANGUAGE_LABELS[lang])}</option>
            ))}
          </FittingSelect>
        </div>
        <button type="button" aria-label={t("Swap translation languages")}
          title={sourceLanguage === 'auto' ? t("Choose a spoken language before swapping") : t("Swap languages")}
          disabled={disabled || transcriptionOnly || sourceLanguage === 'auto'}
          onClick={() => {
            if (disabled || transcriptionOnly || sourceLanguage === 'auto') return
            onSourceLanguageChange(targetLanguage)
            onTargetLanguageChange(sourceLanguage)
          }}
          ><ToolIcon name="swap" /></button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--label)', marginBottom: '4px' }}>{t("Translate into")} </div>
          <FittingSelect
            value={targetLanguage}
            onChange={(e) => {
              const newTarget = e.target.value as Language
              onTargetLanguageChange(newTarget)
              if (sourceLanguage !== 'auto' && sourceLanguage === newTarget) {
                onSourceLanguageChange(newTarget === 'yue' ? 'auto' : newTarget === 'en' ? 'ja' : 'en')
              }
            }}
            style={selectStyle}
            disabled={disabled || transcriptionOnly}
            aria-label={t("Translate into")}
          >
            <option value="yue">{t("Spoken Cantonese")} · Hy-MT3</option>
            {ALL_LANGUAGES.map((lang) => (
              <option key={lang} value={lang}>{t(LANGUAGE_LABELS[lang])}</option>
            ))}
          </FittingSelect>
        </div>
      </div>
    </Section>
  )
}
