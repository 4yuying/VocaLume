import { afterEach, expect, it, vi } from 'vitest'
import { observeSetupBars } from './setup-scroll'

afterEach(() => vi.unstubAllGlobals())

function mountBars() {
  const observer = { observe: vi.fn(), disconnect: vi.fn() }
  let resize!: () => void
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback }
    observe = observer.observe
    disconnect = observer.disconnect
  })
  const header = { offsetHeight: 61 }
  const footer = { offsetHeight: 145 }
  let pinned = false
  const shell = Object.assign(new EventTarget(), {
    clientHeight: 700,
    querySelector: (selector: string) => selector === '.settings-header' ? header : footer,
    style: { setProperty: vi.fn(), removeProperty: vi.fn() },
    hasAttribute: (name: string) => name === 'data-pin-footer' && pinned,
    toggleAttribute: vi.fn((_name: string, value: boolean) => { pinned = value; return value }),
    removeAttribute: vi.fn()
  })
  const stop = observeSetupBars(shell as unknown as HTMLElement)
  return { observer, header, footer, shell, resize, stop }
}

it('rechecks a pinned footer synchronously when focus moves before the next resize notification', () => {
  const { shell, header, footer, resize, stop } = mountBars()
  expect(shell.hasAttribute('data-pin-footer')).toBe(true)
  header.offsetHeight = 100
  footer.offsetHeight = 301
  shell.dispatchEvent(new Event('focusin'))
  expect(shell.hasAttribute('data-pin-footer')).toBe(false)
  expect(shell.style.setProperty).toHaveBeenCalledWith('--setup-footer', '301px')
  resize()
  expect(shell.hasAttribute('data-pin-footer')).toBe(false)

  footer.offsetHeight = 300
  resize()
  shell.dispatchEvent(new Event('focusin'))
  expect(shell.hasAttribute('data-pin-footer')).toBe(true)
  stop()
  shell.toggleAttribute.mockClear()
  shell.dispatchEvent(new Event('focusin'))
  expect(shell.toggleAttribute).not.toHaveBeenCalled()
})

it('reserves the actual bar heights and releases a wrapped footer until the controls have room', () => {
  const { observer, header, footer, shell, resize, stop } = mountBars()
  for (const node of [shell, header, footer]) {
    expect(observer.observe).toHaveBeenCalledWith(node, { box: 'border-box' })
  }
  expect(shell.style.setProperty).toHaveBeenCalledWith('--setup-header', '61px')
  expect(shell.style.setProperty).toHaveBeenCalledWith('--setup-footer', '145px')
  expect(shell.toggleAttribute).toHaveBeenLastCalledWith('data-pin-footer', true)

  header.offsetHeight = 116
  footer.offsetHeight = 339
  resize()
  expect(shell.style.setProperty).toHaveBeenCalledWith('--setup-header', '116px')
  expect(shell.style.setProperty).toHaveBeenCalledWith('--setup-footer', '339px')
  expect(shell.toggleAttribute).toHaveBeenLastCalledWith('data-pin-footer', false)

  shell.clientHeight = 900
  resize()
  expect(shell.toggleAttribute).toHaveBeenLastCalledWith('data-pin-footer', true)
  stop()
  expect(observer.disconnect).toHaveBeenCalledOnce()
  expect(shell.style.removeProperty).toHaveBeenCalledWith('--setup-header')
  expect(shell.style.removeProperty).toHaveBeenCalledWith('--setup-footer')
  expect(shell.removeAttribute).toHaveBeenCalledWith('data-pin-footer')
})
