import { followCaptionLines } from './caption-scroll'
import { isSourcePreview } from '../source-preview'
import { t, useUiLanguage } from '../ui-language'
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { absorbedAcknowledgement } from '../overlap-caption'
import { captionFont, captionLanguage, captionReadingStyle, captionOpacityFraction, captionOutlineStyle } from '../caption-style'

type ResizeSide = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
const ALL_RESIZE_SIDES: readonly ResizeSide[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']
/** Thickness of the invisible edge strips that resize the caption box. */
const RESIZE_EDGE_PX = 8
const RESIZE_CORNER_PX = 16
const RESIZE_CURSORS: Record<ResizeSide, string> = {
  n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize',
  ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize'
}

function resizeHandleStyle(side: ResizeSide): React.CSSProperties {
  const corner = side.length === 2
  const style: React.CSSProperties = {
    position: 'absolute',
    zIndex: 2,
    cursor: RESIZE_CURSORS[side],
    touchAction: 'none'
  }
  if (corner) {
    style.width = RESIZE_CORNER_PX
    style.height = RESIZE_CORNER_PX
  }
  if (side.includes('n')) style.top = 0
  if (side.includes('s')) style.bottom = 0
  if (side.includes('w')) style.left = 0
  if (side.includes('e')) style.right = 0
  if (side === 'n' || side === 's') { style.height = RESIZE_EDGE_PX; style.left = RESIZE_CORNER_PX; style.right = RESIZE_CORNER_PX }
  if (side === 'e' || side === 'w') { style.width = RESIZE_EDGE_PX; style.top = RESIZE_CORNER_PX; style.bottom = RESIZE_CORNER_PX }
  return style
}

interface AccessibilityConfig {
  highContrast: boolean
  dyslexiaFont: boolean
  reducedMotion: boolean
  letterSpacing: number
  wordSpacing: number
}

const DEFAULT_ACCESSIBILITY: AccessibilityConfig = {
  highContrast: false,
  dyslexiaFont: false,
  reducedMotion: false,
  letterSpacing: 0,
  wordSpacing: 0
}

interface SubtitleConfig {
  fontSize: number
  sourceFont?: string
  translatedFont?: string
  sourceTextColor: string
  translatedTextColor: string
  backgroundOpacity: number
  backgroundColor: string
  captionOpacity: number
  /** Missing in settings saved before the option; treated as on, like the extension. */
  showOutline?: boolean
  outlineColor: string
  outlineWidth: number
  position: 'top' | 'bottom'
  lowPowerRendering: boolean
  captionMode: 'realtime' | 'record'
  hideOnHover: boolean
  accessibility: AccessibilityConfig
  showConfidenceIndicator: boolean
}

const DEFAULT_CONFIG: SubtitleConfig = {
  fontSize: 30,
  sourceFont: 'auto',
  translatedFont: 'auto',
  sourceTextColor: '#ffffff',
  translatedTextColor: '#7dd3fc',
  backgroundOpacity: 78,
  backgroundColor: '#000000',
  captionOpacity: 100,
  outlineColor: '#000000',
  outlineWidth: 1,
  position: 'bottom',
  lowPowerRendering: /Windows/i.test(navigator.userAgent),
  captionMode: 'realtime',
  hideOnHover: false,
  accessibility: DEFAULT_ACCESSIBILITY,
  showConfidenceIndicator: true
}

/** Silence timeout before subtitle fades out */
const SILENCE_TIMEOUT_MS = 4000
/** Fade-out transition duration */
const FADE_OUT_MS = 800

/** Dimmed color for interim (unconfirmed) text */
const INTERIM_TEXT_COLOR = 'rgba(255, 255, 255, 0.7)'

/**
 * Speaker color palette for diarization (#549).
 * Max 6 distinct colors — high contrast on dark background.
 */
const SPEAKER_COLORS = [
  '#60a5fa', // blue
  '#34d399', // green
  '#fbbf24', // amber
  '#f87171', // red
  '#a78bfa', // purple
  '#fb923c'  // orange
]

/**
 * Map a confidence score (0–1) to an opacity value for text rendering.
 * High confidence = full opacity, low confidence = reduced opacity.
 * Minimum opacity is 0.4 to keep text readable.
 */
function confidenceToOpacity(score: number): number {
  return 0.4 + 0.6 * Math.max(0, Math.min(1, score))
}

/**
 * Map a confidence score (0–1) to an underline thickness for high-contrast mode.
 * Low confidence = thick underline as a visual warning, high confidence = no underline.
 */
function confidenceToUnderline(score: number): string {
  if (score >= 0.8) return 'none'
  if (score >= 0.6) return 'underline 1px'
  if (score >= 0.4) return 'underline 2px'
  return 'underline 3px wavy'
}

/**
 * Render translated text with per-token confidence visualization.
 * If tokenConfidences is provided, each whitespace-delimited token gets individual styling.
 * Otherwise, uses the sentence-level confidence for uniform styling.
 */
const ConfidenceText = React.memo(function ConfidenceText({
  text,
  confidence,
  tokenConfidences,
  color,
  highContrast,
  style
}: {
  text: string
  confidence?: number
  tokenConfidences?: number[]
  color: string
  highContrast: boolean
  style?: React.CSSProperties
}): React.JSX.Element {
  useUiLanguage()
  // If no confidence data, render plain text
  if (confidence === undefined && !tokenConfidences?.length) {
    return <span style={{ color, ...style }}>{text}</span>
  }

  // If per-token confidences available, render each token individually
  if (tokenConfidences && tokenConfidences.length > 0) {
    const tokens = text.split(/(\s+)/)
    let tokenIdx = 0

    return (
      <span style={style}>
        {tokens.map((token, i) => {
          // Whitespace tokens: render as-is
          if (/^\s+$/.test(token)) {
            return <span key={i}>{token}</span>
          }

          const score = tokenIdx < tokenConfidences.length
            ? tokenConfidences[tokenIdx]
            : 1.0
          tokenIdx++

          if (highContrast) {
            return (
              <span
                key={i}
                style={{
                  color,
                  textDecoration: confidenceToUnderline(score)
                }}
                title={t("Confidence: {0}%", [Math.round(score * 100)])}
              >
                {token}
              </span>
            )
          }

          return (
            <span
              key={i}
              style={{
                color,
                opacity: confidenceToOpacity(score)
              }}
              title={t("Confidence: {0}%", [Math.round(score * 100)])}
            >
              {token}
            </span>
          )
        })}
      </span>
    )
  }

  // Sentence-level confidence: apply uniform styling to entire text
  const score = confidence ?? 1.0
  if (highContrast) {
    return (
      <span style={{
        color,
        textDecoration: confidenceToUnderline(score),
        ...style
      }}>
        {text}
      </span>
    )
  }

  return (
    <span style={{
      color,
      opacity: confidenceToOpacity(score),
      ...style
    }}>
      {text}
    </span>
  )
})

interface ResultData {
  displayOnlySource?: true
  guide?: { pauseSamples: number }
  sourceLanguage?: string
  targetLanguage?: string
  liveDialogue?: boolean
  timestamp: number
  sourceText: string
  translatedText: string
  transcriptionOnly?: boolean
  translationFailed?: boolean
  confirmedText?: string
  interimText?: string
  isInterim?: boolean
  finalPreview?: boolean
  openingPreview?: boolean
  captionRevision?: number
  speakerLabel?: string
  speakerIndex?: number
  /** Sentence-level confidence from STT (0.0–1.0) */
  confidence?: number
  /** Per-token confidence scores for translated text (0.0–1.0 each) */
  tokenConfidences?: number[]
}

type CaptionTranslation = Pick<ResultData, 'timestamp' | 'sourceText' | 'translatedText'>

// GER may correct the source while retaining the original cue timestamp.
function matchesEdit(caption: CaptionTranslation, target: CaptionTranslation): boolean {
  return caption.timestamp === target.timestamp && caption.sourceText === target.sourceText
}

function SubtitleOverlay(): React.JSX.Element {
  useUiLanguage()
  const [sourceLanguage, setSourceLanguage] = useState<string>()
  const [targetLanguage, setTargetLanguage] = useState<string>()
  const [confirmedText, setConfirmedText] = useState('')
  const [interimText, setInterimText] = useState('')
  const [translation, setTranslation] = useState<CaptionTranslation>()
  const translatedText = translation?.translatedText ?? ''
  const [visible, setVisible] = useState(false)
  const [confidence, setConfidence] = useState<number | undefined>(undefined)
  const [tokenConfidences, setTokenConfidences] = useState<number[] | undefined>(undefined)
  const [speakerLabel, setSpeakerLabel] = useState<string | null>(null)
  const [speakerIndex, setSpeakerIndex] = useState<number>(0)
  const [config, setConfig] = useState<SubtitleConfig>(DEFAULT_CONFIG)
  const [isDragMode, setIsDragMode] = useState(false)
  const [isEditMode, setIsEditMode] = useState(false)
  const [hoverHidden, setHoverHidden] = useState(false)
  const windows = /Windows/i.test(navigator.userAgent)
  const mac = /Macintosh/i.test(navigator.userAgent)
  const linux = !windows && !mac && /Linux/i.test(navigator.userAgent)
  const [provisional, setProvisional] = useState<ResultData | null>(null)
  useEffect(() => {
    if (!provisional?.openingPreview && !provisional?.guide && !isSourcePreview(provisional)) return
    const timer = setTimeout(() => setProvisional(current => current === provisional ? null : current), 4800)
    return () => clearTimeout(timer)
  }, [provisional])
  const [retained, setRetained] = useState<number>()
  const lastArrival = useRef(0)
  const retainTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [completedCaptions, setCompletedCaptions] = useState<ResultData[]>([])
  const [overlap, setOverlap] = useState<{ sourceText: string; translatedText: string } | null>(null)
  const latestCaption = useRef<number | undefined>(undefined)
  const supportsCaptionModes = windows || mac
  const recordMode = supportsCaptionModes && config.captionMode === 'record'
  // A mode change must not tear down the result subscription and cancel
  // the active caption's silence, overlap and previous-line deadlines.
  const recordModeRef = useRef(recordMode)
  useLayoutEffect(() => { recordModeRef.current = recordMode }, [recordMode])
  const [editTarget, setEditTarget] = useState<CaptionTranslation>()
  const isEditing = !!editTarget
  const editingDisplayed = !!(editTarget && translation && matchesEdit(translation, editTarget))
  const [editValue, setEditValue] = useState('')
  const [editSaving, setEditSaving] = useState(false)
  const [editError, setEditError] = useState(false)
  const editInputRef = useRef<HTMLInputElement>(null)
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const captionRef = useRef<HTMLDivElement>(null)
  const captionScrollRef = useRef<HTMLDivElement>(null)
  const lineFollower = useRef<ReturnType<typeof followCaptionLines> | null>(null)
  const dragRef = useRef<{ id: number; x: number; y: number; frame?: number } | null>(null)
  const resizeRef = useRef<{ id: number; side: ResizeSide; x: number; y: number; frame?: number } | null>(null)

  const a11y = config.accessibility

  const resetSilenceTimer = useCallback((at = Date.now()) => {
    if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current)
    silenceTimerRef.current = setTimeout(() => {
      if (!dragRef.current && !resizeRef.current) setVisible(false)
    }, Math.max(0, (windows ? 3000 : SILENCE_TIMEOUT_MS) - Math.max(0, Date.now() - at)))
  }, [windows])

  const handleResult = useCallback((data: unknown) => {
    const result = data as ResultData
    if (!result.sourceText?.trim()) return
    if (supportsCaptionModes) {
      // Only expose the recognizer's vetted Japanese preview. It never
      // owns a translation or a history slot, and must not erase a freshly
      // completed cue or a newer translated preview in realtime mode.
      if (isSourcePreview(result) &&
          result.timestamp > (latestCaption.current ?? 0) &&
          (recordModeRef.current || performance.now() - lastArrival.current >= 900 || latestCaption.current === undefined)) {
        setProvisional(prior => prior?.translatedText && prior.timestamp >= result.timestamp ? prior : result)
        setVisible(true)
        resetSilenceTimer()
        return
      }
      // The opening draft is display-only and expires even if a source
      // never settles. History, corrections and editing use final cues.
      // A failed final can show its original in realtime mode without
      // attaching the previous translation or changing completed history.
      if (result.translationFailed ||
          ((result.finalPreview || result.openingPreview) && result.isInterim && result.translatedText?.trim())) {
        setProvisional(result)
        setVisible(true)
        resetSilenceTimer()
        return
      }
      if (!result.isInterim && !result.captionRevision) setProvisional(null)
      if (result.isInterim || (!result.transcriptionOnly && !result.translatedText?.trim())) return
      if (result.captionRevision) {
        setCompletedCaptions(previous => previous.map(caption =>
          caption.timestamp === result.timestamp ? { ...caption, ...result } : caption
        ))
        if (latestCaption.current !== result.timestamp) return
      } else {
        // A burst can deliver completed cues faster than a viewer can
        // read them. Keep the actual previous translation, subject to
        // revisions and late speaker metadata. Recovery has priority.
        const now = performance.now()
        clearTimeout(retainTimer.current)
        const keep = result.liveDialogue && now - lastArrival.current < 1650 &&
          result.timestamp !== latestCaption.current
        setRetained(keep ? latestCaption.current : undefined)
        if (keep) retainTimer.current = setTimeout(() => setRetained(undefined), 2200)
        lastArrival.current = now
        latestCaption.current = result.timestamp
        setCompletedCaptions(previous => [
          ...previous.filter(caption => caption.timestamp !== result.timestamp).slice(-3),
          result
        ])
      }
    }

    setSourceLanguage(result.sourceLanguage)
    // If confirmed/interim split is available, use it for stable display
    if (result.confirmedText !== undefined) {
      setConfirmedText(result.confirmedText)
      setInterimText(result.interimText ?? '')
    } else {
      // Final result or non-streaming: all text is confirmed
      setConfirmedText(result.sourceText)
      setInterimText('')
    }

    if (result.transcriptionOnly || result.translatedText || result.translationFailed) {
      setTargetLanguage(result.targetLanguage)
      setTranslation(result.translatedText ? {
        timestamp: result.timestamp, sourceText: result.confirmedText ?? result.sourceText, translatedText: result.translatedText
      } : undefined)
      if (result.transcriptionOnly) {
        setEditTarget(undefined)
        setEditValue('')
      }
    }

    // Update confidence data for visualization (#581)
    setConfidence(result.confidence)
    setTokenConfidences(previous => {
      const next = result.tokenConfidences
      return previous?.length === next?.length && previous?.every((score, index) => score === next?.[index]) ? previous : next
    })

    // Each final owns its label. A translation revision keeps that cue's speaker.
    if (result.speakerLabel !== undefined || (!result.isInterim && !result.captionRevision)) {
      setSpeakerLabel(result.speakerLabel ?? null)
      setSpeakerIndex(result.speakerIndex ?? 0)
    }

    // A correction keeps the original cue's silence deadline, even after it hid.
    // On Linux, a revision received after 4 s must leave the cue hidden.
    if (result.captionRevision) return
    setVisible(true)
    resetSilenceTimer()
  }, [resetSilenceTimer, supportsCaptionModes])

  const startDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (isEditMode || event.button !== 0 || !event.isPrimary || dragRef.current || resizeRef.current) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { id: event.pointerId, x: event.screenX, y: event.screenY }
    window.api.subtitlePointerDrag('start', event.screenX, event.screenY)
  }

  const moveDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.id !== event.pointerId) return
    drag.x = event.screenX
    drag.y = event.screenY
    drag.frame ??= requestAnimationFrame(() => {
      drag.frame = undefined
      if (dragRef.current === drag) window.api.subtitlePointerDrag('move', drag.x, drag.y)
    })
  }

  const endDrag = (event: React.PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.id !== event.pointerId) return
    dragRef.current = null
    if (drag.frame !== undefined) cancelAnimationFrame(drag.frame)
    // The floating window may have moved under the captured pointer. Commit
    // the last pointer movement so releasing it does not move the window again.
    window.api.subtitlePointerDrag('end', drag.x, drag.y)
    resetSilenceTimer()
  }
  const startResize = (side: ResizeSide) => (event: React.PointerEvent<HTMLDivElement>): void => {
    if (isEditMode || event.button !== 0 || !event.isPrimary || dragRef.current || resizeRef.current) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    resizeRef.current = { id: event.pointerId, side, x: event.screenX, y: event.screenY }
    window.api.subtitlePointerResize('start', side, event.screenX, event.screenY)
  }

  const moveResize = (event: React.PointerEvent<HTMLDivElement>): void => {
    const resize = resizeRef.current
    if (!resize || resize.id !== event.pointerId) return
    event.stopPropagation()
    resize.x = event.screenX
    resize.y = event.screenY
    resize.frame ??= requestAnimationFrame(() => {
      resize.frame = undefined
      if (resizeRef.current === resize) window.api.subtitlePointerResize('move', resize.side, resize.x, resize.y)
    })
  }

  const endResize = (event: React.PointerEvent<HTMLDivElement>): void => {
    const resize = resizeRef.current
    if (!resize || resize.id !== event.pointerId) return
    event.stopPropagation()
    resizeRef.current = null
    if (resize.frame !== undefined) cancelAnimationFrame(resize.frame)
    // Like a move, resizing can shift the window under the captured pointer.
    window.api.subtitlePointerResize('end', resize.side, resize.x, resize.y)
    resetSilenceTimer()
  }

  const resizeHandles = (sides: readonly ResizeSide[]): React.JSX.Element[] => sides.map(side => (
    <div
      key={side}
      aria-hidden="true"
      data-resize={side}
      onPointerDown={startResize(side)}
      onPointerMove={moveResize}
      onPointerUp={endResize}
      onPointerCancel={endResize}
      onLostPointerCapture={endResize}
      style={resizeHandleStyle(side)}
    >
      {isDragMode && side.length === 2 && (
        <span style={{
          position: 'absolute',
          inset: 3,
          border: '1px solid #dbeafe',
          borderRadius: 2,
          background: '#2563eb',
          pointerEvents: 'none'
        }} />
      )}
    </div>
  ))

  const dragHandlers = {
    onPointerDown: startDrag,
    onPointerMove: moveDrag,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
    onLostPointerCapture: endDrag
  }

  // Keep the newest caption in view when the box is shorter than its text.
  // Lines can still grow after this render (font loading, confidence spans), so
  // follow their size until the next caption arrives.
  useLayoutEffect(() => {
    const scroller = captionScrollRef.current
    if (!scroller) return
    const follower = followCaptionLines(scroller)
    lineFollower.current = follower
    return () => {
      lineFollower.current = null
      follower.disconnect()
    }
  }, [])

  useLayoutEffect(() => {
    lineFollower.current?.sync()
  }, [confirmedText, interimText, translatedText, provisional, completedCaptions, isEditing, speakerLabel, overlap, retained])

  // Load initial settings and listen for changes
  useEffect(() => {
    window.api.getSettings().then((s) => {
      if (s.subtitleSettings) {
        setConfig((prev) => ({
          ...prev,
          ...s.subtitleSettings as Partial<SubtitleConfig>,
          accessibility: {
            ...DEFAULT_ACCESSIBILITY,
            ...(s.subtitleSettings as Record<string, unknown>).accessibility as Partial<AccessibilityConfig>
          }
        }))
      }
      // showConfidenceIndicator may come as top-level or inside subtitleSettings
      if (s.showConfidenceIndicator !== undefined) {
        setConfig((prev) => ({ ...prev, showConfidenceIndicator: s.showConfidenceIndicator as boolean }))
      }
    })

    const unsubscribe = window.api.onSubtitleSettingsChanged((settings) => {
      const s = settings as Partial<SubtitleConfig>
      setConfig((prev) => ({
        ...prev,
        ...s,
        accessibility: {
          ...prev.accessibility,
          ...(s.accessibility ?? {})
        }
      }))
    })

    let useInitialMode = true
    const unsubDrag = window.api.onDragModeChanged?.((enabled: boolean) => {
      useInitialMode = false
      setIsDragMode(enabled)
    })

    const unsubEdit = window.api.onEditModeChanged?.((enabled: boolean) => {
      useInitialMode = false
      setIsEditMode(enabled)
      if (!enabled) {
        setEditTarget(undefined)
        setEditValue('')
      }
    })
    const unsubHover = windows
      ? window.api.onSubtitleHoverHidden?.(setHoverHidden)
      : window.api.onSubtitlePointerNear?.(setHoverHidden)
    void window.api.getSubtitleInteractionMode?.().then(mode => {
      if (useInitialMode) { setIsDragMode(mode === 'drag'); setIsEditMode(mode === 'edit') }
    })

    return () => {
      useInitialMode = false
      unsubscribe?.()
      unsubDrag?.()
      unsubEdit?.()
      unsubHover?.()
    }
  }, [windows])

  // The full foreground may settle after the overlap worker has already
  // sent a short answer. Reconcile either arrival order before painting.
  useLayoutEffect(() => {
    if (overlap && translatedText && !interimText &&
        absorbedAcknowledgement(overlap.sourceText, confirmedText)) {
      setOverlap(null)
    }
  }, [overlap, confirmedText, interimText, translatedText])

  // Subscribe to the result types used by the current platform
  useEffect(() => {
    const unsubResult = window.api.onTranslationResult(handleResult)
    let overlapTimer: ReturnType<typeof setTimeout> | undefined
    const unsubOverlap = window.api.onOverlapCaption?.(line => {
      clearTimeout(overlapTimer)
      setVisible(true)
      resetSilenceTimer()
      setOverlap(line)
      overlapTimer = setTimeout(() => setOverlap(null), 4500)
    })
    const unsubSpeaker = window.api.onCaptionSpeaker?.(label => {
      setCompletedCaptions(items => items.map(item => item.timestamp === label.timestamp ? { ...item, ...label } : item))
      if (latestCaption.current !== label.timestamp) return
      setSpeakerLabel(label.speakerLabel)
      setSpeakerIndex(label.speakerIndex)
    })
    const unsubInterim = window.api.onInterimResult(handleResult)
    const unsubDraft = supportsCaptionModes ? undefined : window.api.onDraftResult(handleResult)
    const unsubActivity = supportsCaptionModes ? undefined : window.api.onSubtitleActivity?.(at => {
      setVisible(true)
      resetSilenceTimer(at)
    })
    const unsubClear = window.api.onSubtitleClear(() => {
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current)
      silenceTimerRef.current = null
      clearTimeout(overlapTimer)
      setOverlap(null)
      clearTimeout(retainTimer.current)
      setRetained(undefined)
      latestCaption.current = undefined
      setCompletedCaptions([])
      setProvisional(null)
      setConfirmedText('')
      setInterimText('')
      setTranslation(undefined)
      setSpeakerLabel(null)
      setVisible(false)
      setEditTarget(undefined)
      setEditValue('')
    })

    window.api.subtitleReady()

    return () => {
      unsubResult?.()
      clearTimeout(retainTimer.current)
      clearTimeout(overlapTimer)
      unsubOverlap?.()
      unsubSpeaker?.()
      unsubInterim?.()
      unsubDraft?.()
      unsubActivity?.()
      unsubClear?.()
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current)
    }
  }, [handleResult, mac, resetSilenceTimer, supportsCaptionModes])

  // Edit mode: click translated text to start editing (#590)
  const canEdit = isEditMode && !isEditing && !editSaving && !!translation?.sourceText.trim()
  const handleTranslationClick = useCallback(() => {
    if (!canEdit || !translation) return
    // Keep the pair the user selected even if a new final arrives before Save.
    setEditError(false)
    setEditTarget(translation)
    setEditValue(translation.translatedText)
    // Focus the input on next render
    setTimeout(() => editInputRef.current?.focus(), 0)
  }, [canEdit, translation])

  // Save the corrected translation as a glossary entry (#590)
  const handleEditSave = useCallback(async () => {
    const trimmed = editValue.trim()
    if (!editTarget || !trimmed || trimmed === editTarget.translatedText || editSaving) return

    setEditSaving(true)
    try {
      const saved = await window.api.saveCorrection({
        sourceText: editTarget.sourceText,
        originalTranslation: editTarget.translatedText,
        correctedTranslation: trimmed
      })
      if (!saved?.success) {
        setEditError(true)
        return
      }
      setTranslation(current => current && matchesEdit(current, editTarget) ? { ...current, translatedText: trimmed } : current)
      if (supportsCaptionModes) {
        setCompletedCaptions(previous => previous.map(caption =>
          matchesEdit(caption, editTarget) ? { ...caption, translatedText: trimmed } : caption
        ))
      }
      setEditTarget(undefined)
      setEditValue('')
    } catch {
      setEditError(true)
    } finally {
      setEditSaving(false)
    }
  }, [editValue, editTarget, editSaving, supportsCaptionModes])

  const handleEditCancel = useCallback(() => {
    setEditTarget(undefined)
    setEditValue('')
  }, [])

  const handleEditKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (editSaving || e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Enter') {
      e.preventDefault()
      handleEditSave()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      handleEditCancel()
    }
  }, [handleEditSave, handleEditCancel, editSaving])

  // Resolve display values based on accessibility settings
  const { effectiveFontSize, translatedFontSize, effectiveSourceColor, effectiveTranslatedColor,
    effectiveBackground, effectiveFontFamily, spacingStyle } = captionReadingStyle(config)
  const preview = !isEditing && !isEditMode && (!recordMode || provisional?.guide || isSourcePreview(provisional)) ? provisional : null
  const hasContent = preview || confirmedText || interimText
  const previous = !isEditing && !recordMode && !overlap && retained !== undefined
    ? completedCaptions.find(c => c.timestamp === retained && !c.translationFailed &&
      c.translatedText && !translatedText.includes(c.translatedText) && !confirmedText.includes(c.sourceText)) : undefined
  const captionVisible = isEditing || ((visible || recordMode) && Boolean(hasContent)) || Boolean(overlap)
  const captionHoverHidden = config.hideOnHover && hoverHidden && !isDragMode && !isEditMode
  // macOS and Linux poll the pointer against this region; Windows clips the window to it.
  const pointerHoverActive = (mac || linux) && config.hideOnHover && captionVisible && !isDragMode && !isEditMode

  useLayoutEffect(() => {
    const caption = captionRef.current
    if (mac && config.hideOnHover) window.api.setSubtitleCaptionHover?.(false)
    if (!caption || !captionVisible || !(windows || pointerHoverActive)) {
      if (windows) window.api.setSubtitleCaptionArea?.(null, config.hideOnHover)
      return
    }
    const updateArea = (): void => {
      const { x, y, width, height } = caption.getBoundingClientRect()
      if (windows) window.api.setSubtitleCaptionArea({ x, y, width, height }, config.hideOnHover)
      else window.api.setSubtitleHoverRegion(width && height ? { x, y, width, height } : null)
    }
    updateArea()
    const observer = new ResizeObserver(updateArea)
    observer.observe(caption)
    window.addEventListener('resize', updateArea)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', updateArea)
      if (pointerHoverActive) window.api.setSubtitleHoverRegion(null)
    }
  }, [captionVisible, config.position, config.hideOnHover, mac, pointerHoverActive, windows, recordMode])

  const effectiveTextShadow = '0 2px 4px rgba(0,0,0,0.8)'
  const outlineStyle = captionOutlineStyle(config.showOutline, config.outlineColor, config.outlineWidth)
  const captionOpacity = captionOpacityFraction(config.captionOpacity)
  // Edges of the box that move with the window: its sides and its anchored edge.
  // Reposition mode offers all eight edges of the window itself.
  const boxResizeSides: readonly ResizeSide[] = config.position === 'top' ? ['e', 'w', 'n', 'ne', 'nw'] : ['e', 'w', 's', 'se', 'sw']
  const directPointer = windows || mac

  const sourceFace = (code?: string) => captionFont(code, a11y.dyslexiaFont, config.sourceFont)
  const translationFace = (code?: string) => captionFont(code, a11y.dyslexiaFont, config.translatedFont)

  // Transition: instant for reduced motion, normal otherwise
  const staticAppearance = a11y.reducedMotion || config.lowPowerRendering
  const fadeOutTransition = staticAppearance ? 'none' : `opacity ${FADE_OUT_MS}ms ease-out`
  const fadeInTransition = staticAppearance ? 'none' : 'opacity 0.15s ease-out'
  const backdrop = captionVisible && !captionHoverHidden && !a11y.highContrast && !config.lowPowerRendering ? 'blur(8px)' : 'none'

  return (
    <div
      role="region"
      aria-label={t("Subtitles")}
      style={{
        width: '100%',
        height: '100%',
        boxSizing: 'border-box',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: config.position === 'top' ? 'flex-start' : 'flex-end',
        // No side padding: the box's left and right edges are the window's.
        padding: '1rem 0',
        fontFamily: effectiveFontFamily,
        userSelect: isEditMode ? 'auto' : 'none'
      }}
    >
      {/* Edit mode indicator (#590) */}
      {isEditMode && !isDragMode && (
        <div style={{
          position: 'fixed',
          top: '4px',
          right: '8px',
          zIndex: 9999,
          pointerEvents: 'none'
        }}>
          <span style={{
            color: '#fbbf24',
            fontSize: '11px',
            fontWeight: 600,
            background: 'rgba(0,0,0,0.6)',
            padding: '3px 8px',
            borderRadius: '4px'
          }}>
            {t("Edit Mode")}
          </span>
        </div>
      )}

      {/* Drag handle overlay */}
      {isDragMode && (
        <div
          {...dragHandlers}
          style={{
            position: 'fixed',
            inset: 0,
            cursor: 'move',
            touchAction: 'none',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(59, 130, 246, 0.08)',
            border: '2px dashed rgba(96, 165, 250, 0.5)',
            borderRadius: '0.625rem'
          }}
        >
          <span style={{
            color: '#60a5fa',
            fontSize: '14px',
            fontWeight: 600,
            background: 'rgba(0,0,0,0.6)',
            padding: '6px 16px',
            borderRadius: '6px',
            pointerEvents: 'none'
          }}>
            {t("Drag to reposition")}
          </span>
          <button
            type="button"
            onPointerDown={event => event.stopPropagation()}
            onClick={() => void window.api.toggleSubtitleDragMode(false)}
            style={{
              position: 'absolute',
              top: 16,
              right: 16,
              padding: '5px 10px',
              border: '1px solid #93c5fd',
              borderRadius: 6,
              background: '#172554',
              color: '#eff6ff',
              cursor: 'pointer'
            }}
          >
            {t("Done Repositioning")}
          </button>
          {resizeHandles(ALL_RESIZE_SIDES)}
        </div>
      )}

      {/* Caption overlay */}
      <div
        ref={captionRef}
        data-caption-box=""
        {...dragHandlers}
        onPointerEnter={() => {
          if (mac && !config.hideOnHover) window.api.setSubtitleCaptionHover?.(true)
        }}
        onPointerLeave={() => {
          if (mac) window.api.setSubtitleCaptionHover?.(false)
        }}
        style={{
          position: 'relative',
          background: effectiveBackground,
          borderRadius: a11y.highContrast ? '0' : '0.625rem',
          padding: '0.625rem 1.25rem',
          backdropFilter: backdrop,
          WebkitBackdropFilter: backdrop,
          opacity: captionVisible ? captionOpacity : 0,
          visibility: captionHoverHidden ? 'hidden' : 'visible',
          transition: captionHoverHidden ? 'none' : visible ? fadeInTransition : fadeOutTransition,
          pointerEvents: captionVisible && !captionHoverHidden ? 'auto' : 'none',
          cursor: isEditMode ? 'auto' : 'move',
          touchAction: isEditMode ? 'auto' : 'none',
          textAlign: 'center',
          // A box taller than its window scrolls instead of being clipped.
          maxHeight: '100%',
          display: 'flex',
          flexDirection: 'column',
          boxSizing: 'border-box'
        }}
      >
        {directPointer && captionVisible && !captionHoverHidden && !isEditMode && !isDragMode && resizeHandles(boxResizeSides)}
        {/* The edge handles stay outside this scroller so they keep to the box edges. */}
        <div ref={captionScrollRef} style={{ minHeight: 0, overflowY: 'auto', scrollbarWidth: 'thin' }}>
        {recordMode && completedCaptions.slice(0, preview ? undefined : -1).map(caption => (
          <div key={caption.timestamp} style={{ marginBottom: '0.5rem', wordBreak: 'normal', overflowWrap: 'anywhere', ...outlineStyle, ...spacingStyle }}>
            <div lang={captionLanguage(caption.sourceLanguage)} style={{ fontFamily: sourceFace(caption.sourceLanguage), color: effectiveSourceColor, fontSize: effectiveFontSize, fontWeight: 600 }}>
              {caption.speakerLabel && <strong>{caption.speakerLabel}{' '}</strong>}
              {caption.sourceText}
            </div>
            {!caption.transcriptionOnly && <div lang={captionLanguage(caption.targetLanguage)} style={{ fontFamily: translationFace(caption.targetLanguage), color: effectiveTranslatedColor, fontSize: translatedFontSize, fontWeight: 600 }}>
              {caption.translatedText}
            </div>}
          </div>
        ))}
        {/* Speaker label from diarization (#549) */}
        {!preview && speakerLabel && (
          <div data-caption-speaker={speakerIndex} data-caption-time={latestCaption.current}
            style={{
              fontSize: `${Math.max(effectiveFontSize - 8, 12)}px`,
              fontWeight: 700,
              color: SPEAKER_COLORS[speakerIndex % SPEAKER_COLORS.length],
              textShadow: effectiveTextShadow,
              marginBottom: '2px',
              textAlign: 'left'
            }}
          >
            {speakerLabel}
          </div>
        )}

        {/* Source text: confirmed (stable) + interim (dimmed, still changing) */}
        <div
          aria-live="polite"
          lang={captionLanguage(preview?.sourceLanguage ?? sourceLanguage)}
          style={{
            fontFamily: sourceFace(preview?.sourceLanguage ?? sourceLanguage),
            fontSize: `${effectiveFontSize}px`,
            fontWeight: 600,
            lineHeight: 1.5,
            ...outlineStyle,
            overflow: 'hidden',
            wordBreak: 'normal', overflowWrap: 'anywhere',
            ...spacingStyle
          }}
        >
          <span style={{ color: !preview && speakerLabel ? SPEAKER_COLORS[speakerIndex % SPEAKER_COLORS.length] : effectiveSourceColor }}>{preview?.sourceText ?? confirmedText}</span>
          {!preview && interimText && (
            <span style={{ color: a11y.highContrast ? 'rgba(255,255,255,0.7)' : INTERIM_TEXT_COLOR }}>{interimText}</span>
          )}
        </div>

        {/* Translation: only updates on finalized results — assertive for screen readers */}
        {preview && preview.translatedText && !preview.translationFailed && <div data-opening-preview={preview.openingPreview || undefined} aria-live="off" aria-busy="true" lang={captionLanguage(preview.targetLanguage ?? targetLanguage)} style={{
          fontFamily: translationFace(preview.targetLanguage ?? targetLanguage),
          color: effectiveTranslatedColor, fontSize: translatedFontSize, fontWeight: 600,
          lineHeight: 1.5, marginTop: '0.25rem', wordBreak: 'normal', overflowWrap: 'anywhere', ...outlineStyle, ...spacingStyle
        }}>{preview.translatedText}…</div>}
        {!preview && translatedText && !editingDisplayed && (
          <div
            lang={captionLanguage(targetLanguage)}
            aria-live="assertive"
            role={canEdit ? 'button' : undefined}
            tabIndex={canEdit ? 0 : undefined}
            onClick={handleTranslationClick}
            onKeyDown={canEdit ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                handleTranslationClick()
              }
            } : undefined}
            style={{
              color: effectiveTranslatedColor,
              fontFamily: translationFace(targetLanguage),
              fontSize: `${translatedFontSize}px`,
              fontWeight: 600,
              lineHeight: 1.5,
              marginTop: '0.25rem',
              ...outlineStyle,
              wordBreak: 'normal', overflowWrap: 'anywhere',
              cursor: canEdit ? 'text' : 'inherit',
              borderBottom: canEdit ? '1px dashed rgba(255,255,255,0.3)' : 'none',
              paddingBottom: canEdit ? '2px' : 0,
              ...spacingStyle
            }}
          >
            {config.showConfidenceIndicator ? (
              <ConfidenceText
                text={translatedText}
                confidence={confidence}
                tokenConfidences={tokenConfidences}
                color={effectiveTranslatedColor}
                highContrast={a11y.highContrast}
              />
            ) : (
              translatedText
            )}
          </div>
        )}

        {previous && (
          <div data-previous-caption={previous.timestamp} lang={captionLanguage(previous.targetLanguage)}
            style={{ fontFamily: translationFace(previous.targetLanguage), color: effectiveTranslatedColor, opacity: .88, fontSize: Math.max(14, translatedFontSize * .74),
              fontWeight: 600, lineHeight: 1.4, ...outlineStyle, ...spacingStyle }}>
            {previous.speakerLabel && <strong>{previous.speakerLabel}{' '}</strong>}
            {previous.translatedText}
          </div>
        )}
        {overlap && !isEditing && !recordMode && (
          <div data-overlap-caption={overlap.sourceText} aria-live="polite" lang={captionLanguage(targetLanguage)}
            style={{ fontFamily: translationFace(targetLanguage), color: effectiveTranslatedColor, fontSize: Math.max(14, translatedFontSize * .78),
              fontWeight: 600, lineHeight: 1.4, ...outlineStyle, ...spacingStyle }}>
            ↳ {overlap.translatedText}
          </div>
        )}
        {/* Inline edit input (#590) */}
        {editTarget && editError && (
          <div id="correction-error" role="alert" style={{ color: '#fff', background: '#812d25', padding: '4px 8px' }}>
            {t('Unable to save. Please try again.')}
          </div>
        )}
        {editTarget && (
          <div style={{ marginTop: '0.25rem', display: 'flex', gap: '4px', alignItems: 'center' }}>
            {(!editingDisplayed || editTarget.sourceText !== confirmedText) && (
              <span title={editTarget.sourceText} style={{ color: effectiveSourceColor, maxWidth: '30%',
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{editTarget.sourceText}</span>
            )}
            <input
              lang={captionLanguage(targetLanguage)}
              ref={editInputRef}
              type="text"
              value={editValue}
              readOnly={editSaving}
              onChange={(e) => { setEditError(false); setEditValue(e.target.value) }}
              aria-describedby={editError ? 'correction-error' : undefined}
              onKeyDown={handleEditKeyDown}
              aria-label={t("Correct translation")}
              aria-description={editTarget.sourceText}
              style={{
                flex: 1,
                minWidth: 0,
                background: 'rgba(0,0,0,0.6)',
                color: effectiveTranslatedColor,
                fontSize: `${translatedFontSize}px`,
                fontWeight: 600,
                fontFamily: translationFace(targetLanguage) ?? effectiveFontFamily,
                border: `1px solid ${effectiveTranslatedColor}`,
                borderRadius: '4px',
                padding: '2px 6px',
                outline: '2px solid transparent',
                textShadow: effectiveTextShadow
              }}
            />
            <button
              onClick={handleEditSave}
              disabled={editSaving || !editValue.trim() || editValue.trim() === editTarget.translatedText}
              aria-label={t("Save correction")}
              style={{
                background: '#0165dd',
                color: '#fff',
                border: 'none',
                borderRadius: '4px',
                padding: '8px 16px',
                minHeight: '44px',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
                opacity: editSaving ? 0.5 : 1
              }}
            >
              {editSaving ? '...' : 'Save'}
            </button>
            <button
              disabled={editSaving}
              onClick={handleEditCancel}
              aria-label={t("Cancel edit")}
              style={{
                background: '#3f3f3f',
                color: '#fff',
                border: 'none',
                borderRadius: '4px',
                padding: '8px 16px',
                minHeight: '44px',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              Esc
            </button>
          </div>
        )}
        </div>
      </div>
    </div>
  )
}

export default SubtitleOverlay
