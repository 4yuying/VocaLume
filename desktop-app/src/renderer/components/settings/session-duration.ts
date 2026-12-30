function formatDuration(ms: number): string {
  const totalSec = Math.floor(ms / 1000)
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}

/** Track wall time even while the settings document is hidden, without waking it. */
export function watchSessionDuration(
  doc: EventTarget & { hidden: boolean }, startedAt: number, publish: (value: string) => void
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastLabel = ''
  const refresh = (): void => {
    clearTimeout(timer)
    if (doc.hidden) return
    const ms = Math.max(0, Date.now() - startedAt)
    timer = setTimeout(refresh, 1000 - ms % 1000)
    const label = ms >= 1000 ? formatDuration(ms) : ''
    if (label !== lastLabel) {
      lastLabel = label
      publish(label)
    }
  }
  doc.addEventListener('visibilitychange', refresh)
  refresh()
  return () => {
    doc.removeEventListener('visibilitychange', refresh)
    clearTimeout(timer)
  }
}
