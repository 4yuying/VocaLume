// Wrapping depends on the language, font size, available width and any save error.
export function observeSetupBars(shell: HTMLElement): () => void {
  const header = shell.querySelector<HTMLElement>('.settings-header')!
  const footer = shell.querySelector<HTMLElement>('.vl-setup-footer')!
  const sync = (): void => {
    const top = header.offsetHeight
    const bottom = footer.offsetHeight
    // Leave at least half the space below the header for the scrollable controls.
    const pin = bottom * 2 <= shell.clientHeight - top
    shell.style.setProperty('--setup-header', top + 'px')
    shell.style.setProperty('--setup-footer', bottom + 'px')
    shell.toggleAttribute('data-pin-footer', pin)
  }
  // Text zoom or a narrower pane can reflow the footer in the same task
  // as focus moves, before ResizeObserver delivers the new measurements.
  const checkPinnedFooter = (): void => {
    if (shell.hasAttribute('data-pin-footer')) sync()
  }
  const observer = new ResizeObserver(sync)
  for (const node of [shell, header, footer]) observer.observe(node, { box: 'border-box' })
  shell.addEventListener('focusin', checkPinnedFooter)
  sync()
  return () => {
    shell.removeEventListener('focusin', checkPinnedFooter)
    observer.disconnect()
    shell.style.removeProperty('--setup-header')
    shell.style.removeProperty('--setup-footer')
    shell.removeAttribute('data-pin-footer')
  }
}
