import type React from 'react'

interface BilingualPairProps {
  source: string
  translation: string
  speakerLabel?: string
  /** False in translation-only display. */
  showSource: boolean
  sourceStyle: React.CSSProperties
  translationStyle: React.CSSProperties
}

/**
 * One finished sentence of the floating window: the original on its own line,
 * its translation on the line below. Both lines are normal-flow blocks in a
 * column, so they can never paint over each other.
 */
export function BilingualPair({ source, translation, speakerLabel, showSource, sourceStyle, translationStyle }: BilingualPairProps): React.JSX.Element {
  return (
    <div data-pair="" style={{ display: 'flex', flexDirection: 'column', marginBottom: '0.5rem', wordBreak: 'break-word' }}>
      {showSource && source && (
        <div data-line="source" style={{ ...sourceStyle, display: 'block' }}>
          {speakerLabel && <strong>{speakerLabel}{' '}</strong>}
          {source}
        </div>
      )}
      {translation && (
        <div data-line="translation" style={{ ...translationStyle, display: 'block' }}>
          {translation}
        </div>
      )}
    </div>
  )
}
