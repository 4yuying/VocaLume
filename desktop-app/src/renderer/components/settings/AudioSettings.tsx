import { FittingSelect } from './FittingSelect'
import { t, uiLocale } from '../../ui-language'
import React, { useEffect, useRef, useSyncExternalStore } from 'react'
import { LiveStreamSource } from './LiveStreamSource'
import { Section } from './Section'
import { selectStyle, sliderLabelStyle } from './shared'
import type { UseAudioCaptureReturn, AudioSource } from '../../hooks/useAudioCapture'
import type { InputLevel } from '../../hooks/input-level'

/** Audio source display labels */
const AUDIO_SOURCE_OPTIONS: Array<{ value: AudioSource; label: string }> = [
  { value: 'microphone', label: 'Microphone' },
  { value: 'system', label: 'System Audio' },
  { value: 'both', label: 'Microphone + System' },
  { value: 'stream', label: 'Livestream link' }
]

interface AudioSettingsProps {
  audio: UseAudioCaptureReturn
  showLevel: boolean
  disabled: boolean
  /** #313: Noise suppression enabled state */
  noiseSuppressionEnabled: boolean
  onNoiseSuppressionChange: (enabled: boolean) => void
  /** macOS requires Screen Recording permission for system audio (#501) */
  platform: string
  /** #606: Streaming chunk interval in ms */
  streamingIntervalMs: number
  onStreamingIntervalChange: (ms: number) => void
}

function InputLevelMeter({ level }: { level: InputLevel }): React.JSX.Element {
  const element = useRef<HTMLDivElement>(null)
  const percent = useSyncExternalStore(level.subscribe, level.getSnapshot)
  useEffect(() => {
    if (!element.current) return
    let intersects = false
    const update = () => level.setVisible(intersects && document.visibilityState === 'visible')
    const observer = new IntersectionObserver(([entry]) => {
      intersects = entry.isIntersecting
      update()
    })
    observer.observe(element.current)
    document.addEventListener('visibilitychange', update)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', update)
      level.setVisible(false)
    }
  }, [level])

  return (
    <div ref={element}>
      <div style={{ marginTop: '6px', height: '4px', background: 'var(--inset)', borderRadius: '2px' }}>
        <div
          role="progressbar"
          aria-label={t('Volume level')}
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
          style={{
            height: '100%',
            width: `${percent}%`,
            background: percent > 70 ? 'var(--error)' : 'var(--ok)',
            borderRadius: '2px',
            transition: 'width 0.1s'
          }}
        />
      </div>
      <div style={{ fontSize: '0.75rem', color: 'var(--label)', marginTop: '2px' }}>{t('Input level:')} {percent}%</div>
    </div>
  )
}

export function AudioSettings({ audio, showLevel, disabled, noiseSuppressionEnabled, onNoiseSuppressionChange, platform, streamingIntervalMs, onStreamingIntervalChange }: AudioSettingsProps): React.JSX.Element {
  const showMicSelector = audio.audioSource === 'microphone' || audio.audioSource === 'both'
  const missingMic = showMicSelector && !!audio.selectedDevice &&
    !audio.devices.some(device => device.deviceId === audio.selectedDevice)
  const usesSystemAudio = audio.audioSource === 'system' || audio.audioSource === 'both'
  const showWindowsLoopback = platform === 'win32' && usesSystemAudio
  const loopbackInputs = audio.systemLoopbackInputs.filter(input => audio.audioSource !== 'both' || input.deviceId !== audio.selectedDevice)

  return (
    <Section label={t("Sound source")}>
      {/* #501: Audio source selector */}
      <FittingSelect
        value={audio.audioSource}
        onChange={(e) => audio.setAudioSource(e.target.value as AudioSource)}
        style={{ ...selectStyle, marginBottom: '8px' }}
        disabled={disabled}
        aria-label={t("Audio source")}
      >
        {AUDIO_SOURCE_OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {t(opt.label)}
          </option>
        ))}
      </FittingSelect>
      {audio.audioSource === 'stream' && (
        <LiveStreamSource url={audio.liveStreamUrl} onUrlChange={audio.setLiveStreamUrl} disabled={disabled} platform={platform} />
      )}
      {usesSystemAudio && platform === 'darwin' && (
        <p className="settings-notice">{t("Screen Recording permission is required.")}</p>
      )}
      {showWindowsLoopback && (
        <label className="settings-field">
          {t('Windows system audio input')}
          <FittingSelect
            value={audio.systemLoopbackDeviceId}
            onChange={event => audio.setSystemLoopbackDeviceId(event.target.value)}
            style={selectStyle}
            disabled={disabled}
          >
            <option value="">{t('Screen-sharing audio')}</option>
            {audio.systemLoopbackDeviceId && !loopbackInputs.some(input => input.deviceId === audio.systemLoopbackDeviceId) && (
              <option value={audio.systemLoopbackDeviceId}>{t('Previously selected audio input')}</option>
            )}
            {loopbackInputs.map(input => <option key={input.deviceId} value={input.deviceId}>{input.label}</option>)}
          </FittingSelect>
          <span className="settings-note">{t('Use Stereo Mix or a routed virtual cable for audio-only capture. Screen sharing is used if the input is unavailable.')}</span>
        </label>
      )}
      {/* Microphone device selector — hidden when system-only mode */}
      {showMicSelector && (
        <FittingSelect
          value={audio.selectedDevice}
          onChange={(e) => audio.setSelectedDevice(e.target.value)}
          style={selectStyle}
          disabled={disabled}
          aria-label={t("Microphone device")}
          aria-describedby={missingMic ? 'missing-microphone' : undefined}
        >
          {audio.devices.length === 0 && (
            <option value={audio.selectedDevice} disabled>{t("No audio devices found")}</option>
          )}
          {missingMic && audio.devices.length > 0 && (
            <option value={audio.selectedDevice} disabled>{t('Previously selected audio input')}</option>
          )}
          {audio.devices.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || `${t('Microphone')} ${d.deviceId.slice(0, 6)}`.trim()}
            </option>
          ))}
        </FittingSelect>
      )}
      {missingMic && (
        <p id="missing-microphone" role="status" className="settings-notice">{({
          en: 'The selected microphone is not listed. Check the connection and microphone permission, or choose another input.',
          'zh-TW': '清單中找不到已選的麥克風。請檢查連線與麥克風權限，或改選其他輸入。',
          'zh-CN': '列表中找不到已选的麦克风。请检查连接和麦克风权限，或改选其他输入。',
          ja: '選択したマイクが一覧にありません。接続とマイクの権限を確認するか、別の入力を選んでください。',
          ko: '선택한 마이크가 목록에 없습니다. 연결과 마이크 권한을 확인하거나 다른 입력을 선택하세요.'
        })[uiLocale()]}</p>
      )}
      {showLevel && <InputLevelMeter level={audio.inputLevel} />}
      <details className="settings-disclosure"><summary>{t("Audio options")}</summary>
      {/* #313: Noise suppression toggle — only relevant when microphone is active */}
      {showMicSelector && (
        <label style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          marginTop: '8px',
          fontSize: '0.8125rem',
          color: 'var(--label)',
          cursor: disabled ? 'default' : 'pointer'
        }}>
          <input
            type="checkbox"
            checked={noiseSuppressionEnabled}
            onChange={(e) => onNoiseSuppressionChange(e.target.checked)}
            disabled={disabled}
            aria-label={t("Enable noise suppression")}
          />
          <span>{t("Reduce microphone background noise")}</span>
        </label>
      )}
      {/* #606: Streaming interval slider */}
      <div style={{ marginTop: '10px' }}>
        <label style={sliderLabelStyle}>{t("Recognition update interval:")} {streamingIntervalMs}ms
        </label>
        <input
          type="range"
          min={500}
          max={3000}
          step={100}
          value={streamingIntervalMs}
          onChange={(e) => onStreamingIntervalChange(Number(e.target.value))}
          disabled={disabled}
          style={{ width: '100%' }}
          aria-label={t("Streaming interval in milliseconds")}
        />
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', color: 'var(--dim)' }}>
          <span>{t("500ms (lower latency)")}</span>
          <span>{t("3000ms (less frequent updates)")}</span>
        </div>
      </div>
      </details>
      {audio.permissionError && (
        <div role="alert" style={{ marginTop: '6px', fontSize: '0.75rem', color: 'var(--error)' }}>
          {t(audio.permissionError)}
        </div>
      )}
    </Section>
  )
}
