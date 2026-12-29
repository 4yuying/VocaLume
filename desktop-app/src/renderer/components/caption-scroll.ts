type LineObserver = Pick<ResizeObserver, 'observe' | 'unobserve' | 'disconnect'>
type ScrollBox = Pick<HTMLElement, 'children' | 'scrollTop' | 'scrollHeight'>

// A fresh ResizeObserver delivers an initial notification even for unchanged
// non-empty lines. Keep subscriptions by DOM identity across caption revisions.
export function followCaptionLines(
  box: ScrollBox,
  createObserver: (toEnd: () => void) => LineObserver = toEnd => new ResizeObserver(toEnd)
): { sync(): void; disconnect(): void } {
  let lines = new Set<Element>()
  const toEnd = (): void => { box.scrollTop = box.scrollHeight }
  const observer = createObserver(toEnd)
  return {
    sync() {
      // Keep the synchronous scroll even when the line dimensions are unchanged.
      toEnd()
      const current = new Set(Array.from(box.children))
      for (const line of lines) if (!current.has(line)) observer.unobserve(line)
      for (const line of current) if (!lines.has(line)) observer.observe(line)
      lines = current
    },
    disconnect() {
      observer.disconnect()
      lines.clear()
    }
  }
}
