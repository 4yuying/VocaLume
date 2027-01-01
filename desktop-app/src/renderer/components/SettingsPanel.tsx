import { GlossarySettings } from './settings/GlossarySettings'
import { FileTranslationSettings } from './settings/FileTranslationSettings'
import { TextTranslation } from './settings/TextTranslation'
import { VoiceReply } from './settings/VoiceReply'
import { useFileTranslation } from '../hooks/useFileTranslation'
import { ObsCaptionSettings } from './settings/ObsCaptionSettings'
import { MobileCompanionSettings } from './settings/MobileCompanionSettings'
import { t } from '../ui-language'
import React, { useEffect, useRef, useState } from 'react'
import { useSettingsState } from '../hooks/useSettingsState'
import { SettingsNavigation, SETTINGS_TABS, type SettingsTab } from './SettingsNavigation'
import './settings-panel.css'
import { ToolIcon } from './ToolIcon'
import { TranslationSwitch, inspectorLabel } from './TranslationSwitch'
import { CaptionStage } from './CaptionStage'
import { EXTENSION_CAPTION_DEFAULTS } from '../caption-style'
import { ModelLibrary, useModelLibrary, downloadLabel } from './settings/ModelLibrary'
import { assignedHaasHints, macSpeechAvailability } from './settings/haas-hints'
import { liveAudioNotice } from './settings/ConfigSummary'
import { word } from './settings/model-words'
import { persistSetup, readSetup, type SetupDraft } from './settings/setup-preferences'
import { observeSetupBars } from './settings/setup-scroll'
import { modelLanguage, modelNames, profileFor } from '../../model-catalog'
import { InterfaceLanguage } from './InterfaceLanguage'
import { sessionStatus, uiLocale, useUiLanguage } from '../ui-language'
import { SpeechToneSettings } from './settings/SpeechToneSettings'
import { resolveSettingsSpeechEngine } from './settings/STTSettings'
import {
  AudioSettings,
  LanguageSettings,
  STTSettings,
  TranslatorSettings,
  SubtitleSettings,
  TTSSettings,
  SessionControls,
  UpdateStatus,
  SupportSettings,
  CrashRecoveryBanner,
  ConfigSummary,
  EnterpriseSettings,
  KeyboardShortcuts,
  AccessibilitySettings,
  SpeakerSettings,
  CorrectionHistory,
} from './settings'

function SettingsPanel(): React.JSX.Element {
  useUiLanguage()
  const [enabled, setEnabled] = useState(false)
  const [saving, setSaving] = useState(true)
  const [powerError, setPowerError] = useState(false)
  const [inspectorOpen, setInspectorOpen] = useState(true)
  useEffect(() => {
    let valid = true
    void window.api.getTranslationEnabled().then(value => { if (valid) setEnabled(value) })
      .catch(() => { if (valid) setPowerError(true) })
      .finally(() => { if (valid) setSaving(false) })
    return () => { valid = false }
  }, [])
  const toggle = async (): Promise<void> => {
    if (saving) return
    setSaving(true)
    setPowerError(false)
    if (enabled) setEnabled(false)
    try { setEnabled(await window.api.setTranslationEnabled(!enabled)) }
    catch {
      setPowerError(true)
      setEnabled(await window.api.getTranslationEnabled().catch(() => false))
    } finally { setSaving(false) }
  }
  const [setupPending, setSetupPending] = useState(false)
  const setupLock = useRef(false)
  const power = <TranslationSwitch enabled={enabled} pending={saving || setupPending} error={powerError} onToggle={() => void toggle()} />
  const s = useSettingsState(enabled)
  const [selectedTab, setSelectedTab] = useState<SettingsTab>('translate')
  const [visited, setVisited] = useState<Partial<Record<SettingsTab, boolean>>>({ translate: true })
  // The native picker keeps the existing draft, target-language rules and keyboard behaviour.
  const focusSpokenLanguage = useRef(false)
  useEffect(() => {
    if (selectedTab !== 'translate' || !focusSpokenLanguage.current) return
    focusSpokenLanguage.current = false
    document.getElementById('vl-spoken-language')?.focus()
  }, [selectedTab])
  const [voiceReplyPresses, setVoiceReplyPresses] = useState(0)
  const contentRef = useRef<HTMLElement>(null)
  const selectTab = (tab: SettingsTab): void => {
    if (tab === 'subtitles') s.retrySubtitleLoad()
    setSelectedTab(tab)
    setInspectorOpen(true)
    setVisited(previous => ({ ...previous, [tab]: true }))
    if (contentRef.current) contentRef.current.scrollTop = 0
  }
  const [gerEnabled, setGerEnabled] = useState(false)
  useEffect(() => { window.api.getSettings().then(v => setGerEnabled(!!v.gerEnabled)) }, [])
  const disabled = s.isRunning || s.isStarting
  const { mediaJobId, translatePath, cancelMediaFile, watchFolder, toggleWatchFolder, rows, editCue, reviewFile, setReviewFile,
    playbackSource, fileLanguages } = useFileTranslation({
      disabled, enabled, handleStart: s.handleStart, handleStop: s.handleStop, setStatus: s.setStatus,
      sourceLanguage: s.sourceLanguage, targetLanguage: s.targetLanguage
    })

  const [setupError, setSetupError] = useState(false)
  const [showOnboarding, setShowOnboarding] = useState(false)
  const [draft, setDraft] = useState<SetupDraft>({})
  const library = useModelLibrary(showOnboarding || selectedTab === 'models')
  const profile = profileFor(library.status?.active, s.sourceLanguage)
  const spoken = modelLanguage(s.sourceLanguage)
  const haasHints = assignedHaasHints(spoken, library, disabled)
  const speechMac = macSpeechAvailability(s.macEngines, library.status)
  const invalidProfile = spoken && library.status?.invalidSelections?.includes(spoken)
  const transfer = (library.status && downloadLabel(library.status)) || (library.issue === 'error' && word('error'))
  const [onboardingChecked, setOnboardingChecked] = useState(false)
  const setupShell = useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    if (!setupShell.current) return
    return observeSetupBars(setupShell.current)
  }, [onboardingChecked, showOnboarding])

  // Only explicit shortcuts move focus. Normal tab navigation keeps its roving focus.
  const pendingLibraryFocus = useRef(false)
  function openLibrary(): void {
    if (!showOnboarding) selectTab('models')
    if (onboardingChecked && (showOnboarding || selectedTab === 'models')) {
      document.getElementById('vl-model-title')?.focus()
    } else {
      pendingLibraryFocus.current = true
    }
  }
  useEffect(() => {
    if (!pendingLibraryFocus.current || !onboardingChecked || (!showOnboarding && selectedTab !== 'models')) return
    pendingLibraryFocus.current = false
    document.getElementById('vl-model-title')?.focus()
  }, [onboardingChecked, showOnboarding, selectedTab])

  const transcriptionTitle = {
    en: 'Transcription only', 'zh-TW': '只轉錄原文', 'zh-CN': '仅转录原文', ja: '文字起こしのみ', ko: '받아쓰기 전용'
  }[uiLocale()]
  const pageTitle = t(showOnboarding ? 'Quick Start' : SETTINGS_TABS.find(tab => tab.id === selectedTab)!.label)
  useEffect(() => {
    if (onboardingChecked) document.title = s.platform === 'darwin' ? pageTitle : pageTitle + ' – VocaLume'
  }, [onboardingChecked, pageTitle, s.platform])

  // Decide whether to show the first-run Onboarding (#708)
  useEffect(() => {
    let current = true
    void readSetup(window.api).then(result => {
      if (!current) return
      // A failed startup read must not replay a queued recording shortcut.
      if (result !== 'done') startupShortcut.current = null
      setShowOnboarding(result !== 'done')
      setSetupError(result === 'error')
      setOnboardingChecked(true)
    })
    return () => { current = false }
  }, [])

  // Listen for global shortcut actions from main process (#551)
  const startupShortcut = useRef<string | null>(null)
  const powerLoaded = useRef(false)
  useEffect(() => {
    const handleShortcut = (action: string): void => {
      if (action === 'show-models') {
        // First-run setup already contains the library. Keep its draft intact.
        openLibrary()
        return
      }
      // Opening settings from a shortcut can race the initial IPC preference read.
      if (showOnboarding) { startupShortcut.current = null; return }
      if (!powerLoaded.current) { startupShortcut.current = action; return }
      if (saving || !onboardingChecked) return
      if (action === 'voice-reply-toggle') {
        if (!enabled) return
        selectTab('text')
        setVoiceReplyPresses(count => count + 1)
      } else if (action === 'toggle-capture-start' && !s.isRunning && !s.isStarting) {
        s.handleStart()
      } else if (action === 'toggle-capture-stop' && s.isRunning) {
        s.handleStop()
      }
    }
    if (onboardingChecked && !showOnboarding && !saving && !powerLoaded.current) {
      powerLoaded.current = true
      if (startupShortcut.current) handleShortcut(startupShortcut.current)
      startupShortcut.current = null
    }
    const unsub = window.api.onShortcutAction?.(handleShortcut)
    const unsubLang = window.api.onLanguageSwitched?.((data: { sourceLanguage: string; targetLanguage: string }) => {
      s.setSourceLanguage(data.sourceLanguage as never)
      s.setTargetLanguage(data.targetLanguage as never)
    })
    return () => {
      unsub?.()
      unsubLang?.()
    }
  }, [enabled, saving, onboardingChecked, showOnboarding, selectedTab, s.isRunning, s.isStarting, s.handleStart, s.handleStop])

  // A finished livestream ends the session with its last sentence already captioned.
  useEffect(() => s.audio.onSourceEnded(reason => {
    void s.handleStop().then(() => s.setStatus(reason))
  }))

  // Show nothing until we know whether to show Onboarding
  if (!onboardingChecked) {
    return <div style={containerStyle} />
  }

  const source = draft.sourceLanguage ?? s.sourceLanguage
  const target = draft.targetLanguage ?? s.targetLanguage
  const setupDisabled = setupPending || saving || disabled
  const liveNotice = liveAudioNotice(enabled, target, {
    cloudRealtimeEnabled: s.cloudRealtimeEnabled, hasOpenaiKey: Boolean(s.openaiApiKey),
    geminiLiveEnabled: s.geminiLiveEnabled, hasGeminiLiveKey: Boolean(s.geminiLiveApiKey)
  })
  const models = <ModelLibrary source={source} target={target} setup={showOnboarding} liveNotice={liveNotice}
    onEditSource={() => {
      if (showOnboarding) {
        document.getElementById('vl-spoken-language')?.focus()
      } else {
        focusSpokenLanguage.current = true
        selectTab('translate')
      }
    }}
    translation={draft.engineMode ?? s.engineMode}
    useTranslator={showOnboarding ? engineMode => setDraft(prev => ({ ...prev, engineMode })) : s.setEngineMode}
    library={library} disabled={showOnboarding ? setupDisabled : disabled} />

  if (showOnboarding) {
    async function finishSetup(save: boolean): Promise<void> {
      if (setupLock.current || setupPending || saving || (save && disabled)) return
      setupLock.current = true
      setSetupPending(true)
      setSetupError(false)
      try {
        await persistSetup(window.api, save ? draft : undefined)
        if (save) {
          if (draft.sourceLanguage) s.setSourceLanguage(draft.sourceLanguage)
          if (draft.targetLanguage) s.setTargetLanguage(draft.targetLanguage)
          if (draft.engineMode) s.setEngineMode(draft.engineMode)
        }
        setDraft({})
        setShowOnboarding(false)
        selectTab('translate')
      } catch {
        setSetupError(true)
      } finally {
        setupLock.current = false
        setSetupPending(false)
      }
    }
    return (
      <div className="setup-shell" ref={setupShell} data-os={s.platform}>
        <header className="settings-header">
          <h1><img src="./vocalume.png" alt="" />VocaLume</h1>
          {power}
          <InterfaceLanguage />
        </header>
        <main className="workspace-canvas model-workspace">
          <h2>{word('welcome')}</h2>
          <p>{word('intro')}</p>
          <LanguageSettings transcriptionOnly={!enabled} sourceLanguage={source}
            onSourceLanguageChange={sourceLanguage => setDraft(prev => ({ ...prev, sourceLanguage }))}
            targetLanguage={target}
            onTargetLanguageChange={targetLanguage => setDraft(prev => ({ ...prev, targetLanguage }))}
            disabled={setupDisabled} />
          {models}
          <div className="vl-setup-footer">
            {setupError && <p role="alert">{word('setupError')}</p>}
            <small id="setup-draft">{word('draft')}</small>
            <div className="vl-setup-actions">
              <button type="button" aria-describedby="setup-draft" disabled={setupPending || saving}
                onClick={()=>void finishSetup(false)}>{word('skip')}</button>
              <button type="button" className="vl-continue" disabled={setupDisabled}
                onClick={()=>void finishSetup(true)}>{word('next')}</button>
            </div>
          </div>
        </main>
      </div>
    )
  }

  const captionModeControl = (
    <>
          {s.subtitleIssue && <div role="alert">{s.subtitleIssue === 'save'
            ? t('Could not save settings: {0}', [t('Subtitles')])
            : t('Error: {0}', [t('Subtitles')])}</div>}
          {(s.platform === 'win32' || s.platform === 'darwin') && (
            <label className="settings-field caption-mode">
              {t('字幕顯示')}
              <select disabled={!s.subtitleReady} value={s.captionMode} onChange={event => {
                const mode = event.target.value === 'record' ? 'record' : 'realtime'
                s.setCaptionMode(mode)
                s.pushSubtitleSettings({ captionMode: mode })
              }}>
                <option value="realtime" title={t('單組字幕 · 等待完整譯文')}>{t('單組字幕')}</option>
                <option value="record" title={t('四組字幕 · 保留完整記錄')}>{t('四組字幕')}</option>
              </select>
            </label>
          )}
    </>
  )

  return (
    <div className="settings-shell" data-os={s.platform} data-inspector={inspectorOpen}>
      <header className="settings-header">
        <h1><img src="./vocalume.png" alt="" />VocaLume</h1>
        {power}
        <InterfaceLanguage />
        {selectedTab !== 'more' && selectedTab !== 'files' && selectedTab !== 'models' &&
          <button type="button" className="inspector-toggle" title={inspectorLabel()} aria-label={inspectorLabel()}
            aria-expanded={inspectorOpen} onClick={() => setInspectorOpen(open => !open)}>
            <ToolIcon name="inspector" />
          </button>}
      </header>
      <div className="settings-layout">
      <SettingsNavigation selected={selectedTab} onSelect={selectTab} />
      <main className="settings-content" ref={contentRef}>
        {transfer && selectedTab !== 'models' && <div className="settings-notice vl-transfer">
          <span role="status">{transfer}</span>
          <button type="button" onClick={openLibrary}>{word('models')}</button>
        </div>}
        {disabled && selectedTab !== 'text' && <div className="settings-notice">{enabled ? t("Translation is active. Stop to change languages or models; subtitle appearance can be adjusted now.") : transcriptionTitle}</div>}
        {s.crashedSession && !s.isRunning && <CrashRecoveryBanner isStarting={s.isStarting || !enabled} onResume={s.handleResume} onDismiss={s.handleDismissResume} />}
        <section id="settings-panel-translate" role="tabpanel" aria-labelledby="settings-tab-translate" tabIndex={0} hidden={selectedTab !== 'translate'}>
          <div className="workspace-canvas">
          <h2>{enabled ? t("What would you like to translate?") : transcriptionTitle}</h2>
          <LanguageSettings
            transcriptionOnly={!enabled}
            sourceLanguage={s.sourceLanguage}
            onSourceLanguageChange={s.setSourceLanguage}
            targetLanguage={s.targetLanguage}
            onTargetLanguageChange={s.setTargetLanguage}
            disabled={disabled}
          />

          {liveNotice && <p className="settings-notice" role="status">{liveNotice}</p>}
          <div className="stage-bar live-preview-bar">
            {captionModeControl}
            <span className="stage-name">{t('字幕外觀預覽')}</span>
            <button type="button" onClick={() => {
              selectTab('subtitles')
              document.getElementById('settings-tab-subtitles')?.focus()
            }}><ToolIcon name="more" />{t('字幕外觀')}</button>
          </div>
          <CaptionStage settings={s} monitor={selectedTab === 'translate'} transcriptionOnly={!enabled} />
          </div>
          <div className="inspector">
          <AudioSettings
        showLevel={selectedTab === 'translate'}
        audio={s.audio}
        disabled={disabled}
        noiseSuppressionEnabled={s.noiseSuppression.enabled}
        onNoiseSuppressionChange={s.noiseSuppression.setEnabled}
        platform={s.platform}
        streamingIntervalMs={s.streamingIntervalMs}
        onStreamingIntervalChange={(v) => {
          s.setStreamingIntervalMs(v)
          window.api.saveSettings({ streamingIntervalMs: v })
        }}
      />

          <GlossarySettings
            disabled={disabled || mediaJobId !== null}
            glossaryTerms={s.glossaryTerms}
            onGlossaryTermsChange={s.setGlossaryTerms}
            orgGlossaryTerms={s.orgGlossaryTerms}
            onOrgGlossaryTermsChange={s.setOrgGlossaryTerms}
          />
          </div>

        </section>
        <section id="settings-panel-files" role="tabpanel" aria-labelledby="settings-tab-files" tabIndex={0} hidden={selectedTab !== 'files'}>
          {visited.files && <FileTranslationSettings
            active={selectedTab === 'files'}
            disabled={!enabled || disabled || mediaJobId !== null}
            jobId={mediaJobId}
            watchFolder={watchFolder}
            onToggleWatchFolder={toggleWatchFolder}
            onTranslateFile={file => translatePath(window.api.getPathForFile(file), file.name)}
            onCancel={cancelMediaFile}
            rows={rows}
            onEditCue={editCue}
            playbackSource={playbackSource}
            fileLanguages={fileLanguages}
            review={reviewFile}
            onReview={setReviewFile}
          />}
        </section>
        <section id="settings-panel-subtitles" role="tabpanel" aria-labelledby="settings-tab-subtitles" tabIndex={0} hidden={selectedTab !== 'subtitles'}>
          {visited.subtitles && <>
            <div className="workspace-canvas">
              <h2>{t("Subtitles & OBS")}</h2>
              <CaptionStage settings={s} transcriptionOnly={!enabled} />
              <ObsCaptionSettings active={selectedTab === 'subtitles'} />
              <MobileCompanionSettings />
            </div>
            <div className="inspector">
          {captionModeControl}
          {s.subtitleReady && <>
          <SubtitleSettings
            sourceFont={s.sourceFont}
            onSourceFontChange={v => { s.setSourceFont(v); s.pushSubtitleSettings({ sourceFont: v }) }}
            translatedFont={s.translatedFont}
            onTranslatedFontChange={v => { s.setTranslatedFont(v); s.pushSubtitleSettings({ translatedFont: v }) }}
            fontSize={s.subtitleFontSize}
            onFontSizeChange={(v) => { s.setSubtitleFontSize(v); s.pushSubtitleSettings({ fontSize: v }) }}
            sourceColor={s.subtitleSourceColor}
            onSourceColorChange={(v) => { s.setSubtitleSourceColor(v); s.pushSubtitleSettings({ sourceTextColor: v }) }}
            translatedColor={s.subtitleTranslatedColor}
            onTranslatedColorChange={(v) => { s.setSubtitleTranslatedColor(v); s.pushSubtitleSettings({ translatedTextColor: v }) }}
            bgOpacity={s.subtitleBgOpacity}
            onBgOpacityChange={(v) => { s.setSubtitleBgOpacity(v); s.pushSubtitleSettings({ backgroundOpacity: v }) }}
            bgColor={s.subtitleBgColor}
            onBgColorChange={(v) => { s.setSubtitleBgColor(v); s.pushSubtitleSettings({ backgroundColor: v }) }}
            captionOpacity={s.captionOpacity}
            onCaptionOpacityChange={(v) => { s.setCaptionOpacity(v); s.pushSubtitleSettings({ captionOpacity: v }) }}
            showOutline={s.showOutline}
            onShowOutlineChange={(v) => { s.setShowOutline(v); s.pushSubtitleSettings({ showOutline: v }) }}
            outlineColor={s.outlineColor}
            onOutlineColorChange={(v) => { s.setOutlineColor(v); s.pushSubtitleSettings({ outlineColor: v }) }}
            outlineWidth={s.outlineWidth}
            onOutlineWidthChange={(v) => { s.setOutlineWidth(v); s.pushSubtitleSettings({ outlineWidth: v }) }}
            onResetAppearance={() => {
              const d = EXTENSION_CAPTION_DEFAULTS
              s.setSourceFont(d.sourceFont)
              s.setTranslatedFont(d.translatedFont)
              s.setSubtitleFontSize(d.fontSize)
              s.setSubtitleSourceColor(d.sourceTextColor)
              s.setSubtitleTranslatedColor(d.translatedTextColor)
              s.setShowOutline(d.showOutline)
              s.setOutlineColor(d.outlineColor)
              s.setOutlineWidth(d.outlineWidth)
              s.setSubtitleBgColor(d.backgroundColor)
              s.setSubtitleBgOpacity(d.backgroundOpacity)
              s.setCaptionOpacity(d.captionOpacity)
              s.setHideOnHover(false)
              s.pushSubtitleSettings({ ...d, hideOnHover: false })
            }}
            position={s.subtitlePosition}
            onPositionChange={(v) => { s.setSubtitlePosition(v); s.pushSubtitleSettings({ position: v }) }}
            lowPowerRendering={s.lowPowerRendering}
            onLowPowerRenderingChange={(v) => { s.setLowPowerRendering(v); s.pushSubtitleSettings({ lowPowerRendering: v }) }}
            supportsHideOnHover={s.platform === 'win32' || s.platform === 'darwin' || s.platform === 'linux'}
            supportsDirectDrag={s.platform === 'win32' || s.platform === 'darwin'}
            hideOnHover={s.hideOnHover}
            onHideOnHoverChange={(v) => { s.setHideOnHover(v); s.pushSubtitleSettings({ hideOnHover: v }) }}
            showConfidenceIndicator={s.showConfidenceIndicator}
            onShowConfidenceIndicatorChange={(v) => {
              s.setShowConfidenceIndicator(v)
              s.pushSubtitleSettings({ showConfidenceIndicator: v })
            }}
            displays={s.displays}
            selectedDisplay={s.selectedDisplay}
            onDisplayChange={s.handleDisplayChange}
          />

            <details className="settings-disclosure"><summary>{t("Reading & accessibility")}</summary>
          <AccessibilitySettings
            highContrast={s.accessibility.highContrast}
            onHighContrastChange={(v) => { s.accessibility.setHighContrast(v); s.pushSubtitleSettings({ accessibility: { highContrast: v, dyslexiaFont: s.accessibility.dyslexiaFont, reducedMotion: s.accessibility.reducedMotion, letterSpacing: s.accessibility.letterSpacing, wordSpacing: s.accessibility.wordSpacing } }) }}
            dyslexiaFont={s.accessibility.dyslexiaFont}
            onDyslexiaFontChange={(v) => { s.accessibility.setDyslexiaFont(v); s.pushSubtitleSettings({ accessibility: { highContrast: s.accessibility.highContrast, dyslexiaFont: v, reducedMotion: s.accessibility.reducedMotion, letterSpacing: s.accessibility.letterSpacing, wordSpacing: s.accessibility.wordSpacing } }) }}
            reducedMotion={s.accessibility.reducedMotion}
            onReducedMotionChange={(v) => { s.accessibility.setReducedMotion(v); s.pushSubtitleSettings({ accessibility: { highContrast: s.accessibility.highContrast, dyslexiaFont: s.accessibility.dyslexiaFont, reducedMotion: v, letterSpacing: s.accessibility.letterSpacing, wordSpacing: s.accessibility.wordSpacing } }) }}
            letterSpacing={s.accessibility.letterSpacing}
            onLetterSpacingChange={(v) => { s.accessibility.setLetterSpacing(v); s.pushSubtitleSettings({ accessibility: { highContrast: s.accessibility.highContrast, dyslexiaFont: s.accessibility.dyslexiaFont, reducedMotion: s.accessibility.reducedMotion, letterSpacing: v, wordSpacing: s.accessibility.wordSpacing } }) }}
            wordSpacing={s.accessibility.wordSpacing}
            onWordSpacingChange={(v) => { s.accessibility.setWordSpacing(v); s.pushSubtitleSettings({ accessibility: { highContrast: s.accessibility.highContrast, dyslexiaFont: s.accessibility.dyslexiaFont, reducedMotion: s.accessibility.reducedMotion, letterSpacing: s.accessibility.letterSpacing, wordSpacing: v } }) }}
          />

            </details>
          </>}
            </div>
          </>}
        </section>
        <section id="settings-panel-models" role="tabpanel" aria-labelledby="settings-tab-models" tabIndex={0} hidden={selectedTab !== 'models'}>
          {visited.models && <>
            <div className="workspace-canvas model-workspace">
            <h2>{t("Models & translation quality")}</h2>
      <ConfigSummary
        speechChoice={library.status?.speechLocked ? word('managed') : invalidProfile ? word('invalidChoice') : profile ? modelNames[profile] + (!library.status?.supported.includes(profile)
          ? ' · ' + word('unsupported') : library.status?.installed.includes(profile) ? '' : ' · ' + word('missing')) : undefined}
        sttEngine={resolveSettingsSpeechEngine(s.sourceLanguage, s.sttEngine, s.platform, speechMac, library.status?.windowsJapanese)}
        whisperVariant={s.whisperVariant}
        engineMode={s.engineMode}
        sourceLanguage={s.sourceLanguage}
        targetLanguage={s.targetLanguage}
        gpuInfo={s.gpuInfo}
      />

            {models}
          <details className="settings-disclosure"><summary>{t("Advanced settings")}</summary>
          <STTSettings
            modelAssigned={Boolean(profile || invalidProfile || library.status?.speechLocked)}
            windowsJapanese={library.status?.windowsJapanese}
            sttEngine={s.sttEngine}
            onSttEngineChange={s.setSttEngine}
            whisperVariant={s.whisperVariant}
            onWhisperVariantChange={s.setWhisperVariant}
            platform={s.platform}
            macEngines={speechMac}
            disabled={disabled}
            sourceLanguage={s.sourceLanguage}
            draftSttEnabled={s.draftSttEnabled}
            onDraftSttEnabledChange={s.setDraftSttEnabled}
          />
          {haasHints !== 'hidden' && <label><input type="checkbox" disabled={haasHints === 'disabled'} checked={s.sttEngine==='haas-ja-recommended'}
            onChange={e=>s.setSttEngine(e.target.checked?'haas-ja-recommended':'haas-ja-fast')} /> {t("Use limited phrase hints")}</label>}
          <TranslatorSettings
            routingPaused={!enabled || s.targetLanguage === 'yue'}
            installedModels={library.status?.installed}
            showSharedModels={s.targetLanguage === 'yue'}
            engineMode={s.engineMode}
            onEngineModeChange={s.setEngineMode}
            appleTranslateAvailable={Boolean(s.macEngines?.appleTranslate)}
            disabled={disabled}
            gpuInfo={s.gpuInfo}
            slmKvCacheQuant={s.slmKvCacheQuant}
            onSlmKvCacheQuantChange={s.setSlmKvCacheQuant}
            slmSpeculativeDecoding={s.slmSpeculativeDecoding}
            onSlmSpeculativeDecodingChange={s.setSlmSpeculativeDecoding}
            simulMtEnabled={s.simulMtEnabled}
            onSimulMtEnabledChange={s.setSimulMtEnabled}
            simulMtWaitK={s.simulMtWaitK}
            onSimulMtWaitKChange={s.setSimulMtWaitK}
            adaptiveRoutingEnabled={s.adaptiveRoutingEnabled}
            onAdaptiveRoutingEnabledChange={s.setAdaptiveRoutingEnabled}
            adaptiveRoutingShortThreshold={s.adaptiveRoutingShortThreshold}
            onAdaptiveRoutingShortThresholdChange={s.setAdaptiveRoutingShortThreshold}
            adaptiveRoutingLongThreshold={s.adaptiveRoutingLongThreshold}
            onAdaptiveRoutingLongThresholdChange={s.setAdaptiveRoutingLongThreshold}
            adaptiveRoutingQualityEngine={s.adaptiveRoutingQualityEngine}
            onAdaptiveRoutingQualityEngineChange={s.setAdaptiveRoutingQualityEngine}
            apiKey={s.apiKey}
            onApiKeyChange={s.setApiKey}
            deeplApiKey={s.deeplApiKey}
            onDeeplApiKeyChange={s.setDeeplApiKey}
            geminiApiKey={s.geminiApiKey}
            onGeminiApiKeyChange={s.setGeminiApiKey}
            microsoftApiKey={s.microsoftApiKey}
            onMicrosoftApiKeyChange={s.setMicrosoftApiKey}
            microsoftRegion={s.microsoftRegion}
            onMicrosoftRegionChange={s.setMicrosoftRegion}
            openaiApiKey={s.openaiApiKey}
            onOpenaiApiKeyChange={s.setOpenaiApiKey}
            cloudRealtimeEnabled={s.cloudRealtimeEnabled}
            onCloudRealtimeEnabledChange={s.setCloudRealtimeEnabled}
            geminiLiveApiKey={s.geminiLiveApiKey}
            onGeminiLiveApiKeyChange={s.setGeminiLiveApiKey}
            geminiLiveEnabled={s.geminiLiveEnabled}
            onGeminiLiveEnabledChange={s.setGeminiLiveEnabled}
            showApiOptions={s.showApiOptions}
            onShowApiOptionsChange={s.setShowApiOptions}
          />
          </details>

            <details className="settings-disclosure"><summary>{t("Recognition corrections & speakers")}</summary>
      <label style={{ display: 'block', marginTop: 12 }}>
        <input type="checkbox" checked={gerEnabled} onChange={async e => {
          const enabled = e.target.checked
          try { await window.api.saveSettings({gerEnabled: enabled}); setGerEnabled(enabled); s.setStatus('Correction setting saved. Restart captions to apply.') }
          catch (error) { s.setStatus(`Could not save: ${String(error)}`) }
        }} /> {t("Correct uncertain recognition (experimental; uses extra processing)")} </label>

              <CorrectionHistory />
          <SpeakerSettings
            speakerDiarizationEnabled={s.speakerDiarizationEnabled}
            onSpeakerDiarizationEnabledChange={s.setSpeakerDiarizationEnabled}
            available={s.platform === 'win32' || Boolean(s.macEngines?.speakerIdentification)}
            platform={s.platform}
            disabled={disabled}
          />

            </details>
            </div>
          </>}
        </section>
        <section id="settings-panel-more" role="tabpanel" aria-labelledby="settings-tab-more" tabIndex={0} hidden={selectedTab !== 'more'}>
          {visited.more && <>
            <h2>{t("More settings")}</h2>
            <details className="settings-disclosure"><summary>{t("Copyright & use")}</summary><p>© 2026 Clark · VocaLume</p><p>{t("Free for noncommercial use. Commercial use and resale require permission. Derivative versions must credit VocaLume in their README and About interface. Third-party licenses remain unchanged.")}</p><a href="https://github.com/4yuying/VocaLume/blob/main/LICENSE" target="_blank" rel="noreferrer">{t("License")} ↗</a></details>
            <details className="settings-disclosure"><summary>{t("Tone & laughter")}</summary><SpeechToneSettings /></details>
            {s.platform && <details className="settings-disclosure"><summary>{t("Voice playback & virtual microphone")}</summary><TTSSettings disabled={disabled} platform={s.platform} /></details>}
            <details className="settings-disclosure"><summary>{t("Saved sessions & summaries")}</summary>
      <SessionControls view="history"
        isRunning={s.isRunning}
        isStarting={s.isStarting}
        engineMode={s.engineMode}
        apiKey={s.apiKey}
        deeplApiKey={s.deeplApiKey}
        geminiApiKey={s.geminiApiKey}
        microsoftApiKey={s.microsoftApiKey}
        microsoftRegion={s.microsoftRegion}
        status={s.status}
        onStart={s.handleStart}
        onStop={s.handleStop}
        lastTranscriptPath={s.lastTranscriptPath}
        summaryText={s.summaryText}
        isSummarizing={s.isSummarizing}
        onGenerateSummary={s.handleGenerateSummary}
        onSetStatus={s.setStatus}
        sessions={s.sessions}
      />

              {!s.sessions.length && !s.lastTranscriptPath && <p className="empty-session"><ToolIcon name="history" />{t("Completed sessions will appear here.")}</p>}
            </details>
            <details className="settings-disclosure"><summary>{t("Keyboard shortcuts")}</summary><KeyboardShortcuts /></details>
            <details className="settings-disclosure"><summary>{t("Help & updates")}</summary><UpdateStatus /><SupportSettings /></details>
            <details className="settings-disclosure"><summary>{t("Organization & privacy")}</summary><EnterpriseSettings disabled={disabled} /></details>
          </>}
        </section>
        <section id="settings-panel-text" role="tabpanel" aria-labelledby="settings-tab-text" tabIndex={0} hidden={selectedTab !== 'text'}>
          {visited.text && <>
            <div className="workspace-canvas"><TextTranslation enabled={enabled} active={selectedTab === 'text'} /></div>
            <div className="inspector"><VoiceReply enabled={enabled} shortcutPresses={voiceReplyPresses} /></div>
          </>}
        </section>
      </main>
      </div>
      <footer className="settings-footer" hidden={selectedTab === 'text' && !disabled}>
        <div className="settings-footer-actions">
          <button type="button" className="settings-save" onClick={s.handleSaveSettings} disabled={s.isStarting}><ToolIcon name="save" />{t("Save settings")}</button>
      <SessionControls view="controls" enabled={enabled}
        targetLanguage={s.targetLanguage}
        isRunning={s.isRunning}
        isStarting={s.isStarting}
        engineMode={s.engineMode}
        apiKey={s.apiKey}
        deeplApiKey={s.deeplApiKey}
        geminiApiKey={s.geminiApiKey}
        microsoftApiKey={s.microsoftApiKey}
        microsoftRegion={s.microsoftRegion}
        status={sessionStatus(s.status)}
        sessionStartedAt={s.sessionStartedAt}
        onStart={s.handleStart}
        onStop={mediaJobId ? cancelMediaFile : s.handleStop}
        lastTranscriptPath={s.lastTranscriptPath}
        summaryText={s.summaryText}
        isSummarizing={s.isSummarizing}
        onGenerateSummary={s.handleGenerateSummary}
        onSetStatus={s.setStatus}
        sessions={s.sessions}
      />

        </div>
      </footer>
    </div>
  )
}

const containerStyle: React.CSSProperties = {
  padding: '1.25rem 1.5rem',
  fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  color: '#e2e2e2',
  background: '#1c1c1c',
  minHeight: '100%',
  fontSize: '0.875rem'
}


export default SettingsPanel
