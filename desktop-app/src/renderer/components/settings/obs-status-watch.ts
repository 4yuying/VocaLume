type Status = Awaited<ReturnType<Window['api']['obsCaptionStatus']>>
type Disclosure = EventTarget & {
  open: boolean
  ownerDocument: EventTarget & { hidden: boolean }
}

// IPC returns a new object containing only scalar fields on every read.
export function retainObsStatus(previous: Status | undefined, next: Status): Status {
  if (!previous) return next
  const keys = Object.keys(next) as (keyof Status)[]
  return keys.length === Object.keys(previous).length && keys.every(key => previous[key] === next[key])
    ? previous : next
}

export function watchObsStatus(panel: Disclosure, read: () => Promise<Status>, publish: (value: Status) => void): () => void {
  const doc = panel.ownerDocument
  let timer: ReturnType<typeof setInterval> | undefined
  let issued = 0
  let accepted = 0
  const visible = (): boolean => panel.open && !doc.hidden
  const stop = (): void => {
    if (timer !== undefined) clearInterval(timer)
    timer = undefined
    accepted = issued
  }
  const refresh = async (): Promise<void> => {
    if (!visible()) return
    const order = ++issued
    try {
      const next = await read()
      if (order <= accepted || !visible()) return
      accepted = order
      publish(next)
    } catch { /* Keep the last status and retry on the next tick. */ }
  }
  const sync = (): void => {
    if (!visible()) { stop(); return }
    if (timer !== undefined) return
    timer = setInterval(refresh, 1500)
    void refresh()
  }
  panel.addEventListener('toggle', sync)
  doc.addEventListener('visibilitychange', sync)
  sync()
  return () => {
    panel.removeEventListener('toggle', sync)
    doc.removeEventListener('visibilitychange', sync)
    stop()
  }
}
