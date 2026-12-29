import { afterEach, expect, it, vi } from 'vitest'
import { observeSetupBars } from './setup-scroll'

afterEach(() => vi.unstubAllGlobals())

it('reserves the actual bar heights and releases a wrapped footer until the controls have room', () => {
  const observer = { observe: vi.fn(), disconnect: vi.fn() }
  let resize!: () => void
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback }
    observe = observer.observe
    disconnect = observer.disconnect
  })
  const header = { offsetHeight: 61 }
  const footer = { offsetHeight: 145 }
  const shell = {
    clientHeight: 700,
    querySelector: (selector: string) => selector === '.settings-header' ? header : footer,
    style: { setProperty: vi.fn(), removeProperty: vi.fn() },
    toggleAttribute: vi.fn(), removeAttribute: vi.fn()
  }
  const stop = observeSetupBars(shell as unknown as HTMLElement)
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
