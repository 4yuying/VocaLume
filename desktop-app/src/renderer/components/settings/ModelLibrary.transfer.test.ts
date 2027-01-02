// @vitest-environment node
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import type { ModelStatus } from '../../../model-catalog'
import { ModelLibrary, useModelLibrary } from './ModelLibrary'

vi.mock('../../ui-language', () => ({ uiLocale: () => 'en', t: (message: string) => message }))
afterEach(() => { vi.unstubAllGlobals() })

type Library = ReturnType<typeof useModelLibrary>
const idle = (): ModelStatus => ({ supported: ['kotoba'], installed: [], active: {} })

function render(state: Partial<ModelStatus>, flags: Partial<Library> = {}): string {
  return renderToStaticMarkup(createElement(ModelLibrary, {
    source: 'ja', target: 'en', translation: 'auto', disabled: false,
    useTranslator: vi.fn(), onEditSource: vi.fn(),
    library: {
      status: { ...idle(), ...state }, pending: false, pausing: false, offline: false,
      issue: undefined, setIssue: vi.fn(), act: vi.fn(), ...flags
    }
  }))
}

function action(html: string): string {
  const button = html.match(/<button[^>]*class="vl-install"[^>]*aria-label="[^"]*Kotoba[^"]*"[^>]*>[^<]*<\/button>/)
  if (!button) throw new Error('Missing Kotoba action')
  return button[0]
}

it('keeps Pause usable during install, locks it while stopping, then permits the same download again', () => {
  const running = { busy: 'kotoba', progress: 37 } as const
  const html = render(running, { pending: true })
  expect(action(html)).toContain('disabled=')
  expect(html).toMatch(/<button type="button">Pause<\/button>/)
  expect(html).toMatch(/<progress[^>]*value="37"/)
  const stopping = render(running, { pending: true, pausing: true })
  expect(stopping).toMatch(/<button[^>]*disabled=[^>]*>Pause<\/button>/)
  expect(action(stopping)).toContain('disabled=')
  const stopped = render({})
  expect(stopped).not.toContain('<progress')
  expect(action(stopped)).toContain('>Download</button>')
  expect(action(stopped)).not.toContain('disabled=')
  // The API does not expose saved bytes. Simulate the next progress report only.
  expect(action(render({ ...running, progress: 38 }))).toContain('Downloading 38%')
})

it('does not offer Use while progress is unknown or final checks have not returned installed', () => {
  // The current host caps progress at 99. Also check a synthetic 100% report.
  for (const progress of [undefined, 0, 99, 100]) {
    const html = render({ busy: 'kotoba', progress })
    expect(action(html)).toContain('disabled=')
    expect(action(html)).toContain('Downloading')
    expect(html).not.toContain('vl-installed')
    expect(html).not.toContain('data-active="true"')
    if (progress === undefined) expect(html).not.toMatch(/<progress[^>]*value=/)
    else expect(action(html)).toContain(progress + '%')
  }
  const completed = render({ installed: ['kotoba'] })
  expect(completed).toContain('vl-installed')
  expect(action(completed)).toContain('>Use</button>')
  expect(action(completed)).not.toContain('disabled=')
  expect(completed).not.toContain('data-active="true"')
})

// Obtain the actual act closure and its refs. SSR runs no effects or timers.
// State updates after SSR do not re-render; visible states are supplied above.
function controller(): Library {
  let library!: Library
  function Probe() {
    library = useModelLibrary(false)
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  return library
}

it.each(['checksum mismatch', 'ENOSPC'])('refreshes the failed model and presents one retry after %s', async reason => {
  const failed: ModelStatus = { ...idle(), failure: 'kotoba' }
  const libraryStatus = vi.fn(async () => failed)
  vi.stubGlobal('window', { api: { libraryStatus } })
  const { act } = controller()
  await act(async () => { throw new Error(reason) }, 'error')
  expect(libraryStatus).toHaveBeenCalledTimes(1)
  // Both native failures have exactly the same public status projection.
  const html = render(failed, { issue: 'error' })
  expect(html.match(/role="alert"/g)).toHaveLength(1)
  expect(html).toContain('Download failed')
  expect(html).toContain('disk space and model files')
  expect(html).not.toContain(reason)
  expect(action(html)).toContain('>Retry</button>')
  expect(action(html)).not.toContain('disabled=')
  expect(action(render(failed, { offline: true }))).toContain('disabled=')
})

it('rejects repeat requests before React repaints and during pause, then releases both locks', async () => {
  let resolveInstall!: (value: ModelStatus) => void
  let resolvePause!: (value: ModelStatus) => void
  const install = vi.fn(() => new Promise<ModelStatus>(resolve => { resolveInstall = resolve }))
  const pause = vi.fn(() => new Promise<ModelStatus>(resolve => { resolvePause = resolve }))
  const { act } = controller()
  const first = act(install, 'error')
  const duplicate = act(install, 'error')
  expect(install).toHaveBeenCalledTimes(1)
  expect(action(render({}, { pending: true }))).toContain('disabled=')
  const stop = act(pause, 'error', true)
  const repeatStop = act(pause, 'error', true)
  expect(pause).toHaveBeenCalledTimes(1)
  resolveInstall(idle())
  await Promise.all([first, duplicate])
  const early = act(install, 'error')
  expect(install).toHaveBeenCalledTimes(1)
  resolvePause(idle())
  await Promise.all([stop, repeatStop, early])
  const retry = act(install, 'error')
  expect(install).toHaveBeenCalledTimes(2)
  resolveInstall({ ...idle(), installed: ['kotoba'] })
  await retry
})
