import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { modelNames, modelSizes, speechModels, type ModelStatus } from '../../../model-catalog'
import { ModelLibrary, mergeModelStatus } from './ModelLibrary'
import { word } from './model-words'

const locale = vi.hoisted(() => ({ value: 'en' }))
vi.mock('../../ui-language', () => ({ uiLocale: () => locale.value, t: (key: string) => key }))

// This suite is for the experimental catalog only. Refuse a green result on
// a build containing just the legacy Apple qwen3-asr engine.
function model() {
  const id = speechModels.find(id => String(id) === 'qasr')
  if (!id) throw new Error('Requires the experimental qasr catalog')
  return id
}

function render(source: string, state: Partial<ModelStatus> = {}) {
  const status: ModelStatus = { supported: [model()], installed: [], active: {}, ...state }
  return renderToStaticMarkup(createElement(ModelLibrary, {
    source, target: source === 'en' ? 'zh' : 'en', translation: 'auto',
    useTranslator: vi.fn(), onEditSource: vi.fn(), disabled: false,
    library: { status, pending: false, pausing: false, offline: false, issue: undefined,
      setIssue: vi.fn(), act: vi.fn() }
  }))
}

function row(html: string) {
  const matches = html.split('<div class="vl-model"').slice(1)
    .map(part => part.split('<div class="vl-head"')[0]!)
    .filter(part => part.includes('<strong>' + modelNames[model()] + '</strong>'))
  expect(matches).toHaveLength(1)
  return matches[0]!
}

it.each(['en', 'zh-TW', 'zh-CN', 'ja', 'ko'])('uses the catalog and localized actions in %s', language => {
  locale.value = language
  const id = model()
  const name = modelNames[id]
  expect(name).toMatch(/Qwen3-ASR/i)
  expect(name).toMatch(/0\.6B/i)
  expect(name).toMatch(/Q8/i)
  expect(modelSizes[id]).toBeGreaterThan(0)
  for (const source of ['ja', 'zh', 'en', 'ko', 'yue'] as const) {
    const empty = row(render(source))
    expect(empty).toContain(word('download') + ' · ' + name)
    expect(empty).not.toContain('vl-import')
    const installed = row(render(source, { installed: [id] }))
    expect(installed).toContain(word('use') + ' · ' + name)
    expect(installed).toContain('data-active="false"')
    expect(installed).toContain('aria-describedby="vl-recognition-hint"')
    const active = { [source]: id }
    const chosen = row(render(source, { installed: [id], active }))
    expect(chosen).toContain(word('savedFor') + ' · ' + name)
    expect(chosen).toContain('data-active="true"')
    const missing = row(render(source, { active }))
    expect(missing).toContain(word('missing'))
    expect(missing).toContain('data-active="false"')
    expect(render(source, { supported: ['sense'] })).not.toContain(name)
  }
})

it('keeps saved Japanese speech distinct from Auto and another language', () => {
  locale.value = 'en'
  const id = model()
  const state: ModelStatus = { supported: [id], installed: [id], active: { ja: id } }
  expect(row(render('auto', state))).toContain('data-active="false"')
  expect(row(render('en', state))).toContain('Use · ' + modelNames[id])
  const next = { ...state, active: { ja: id, yue: id } }
  expect(mergeModelStatus(state, next)).toBe(next)
  expect(row(render('yue', next))).toContain('data-active="true"')
  expect(row(render('ja', next))).toContain('data-active="true"')
})

it('keeps a managed speech choice locked and an unsupported choice recoverable', () => {
  locale.value = 'en'
  const id = model()
  const active = { ja: id }
  const locked = render('ja', { active, installed: [id], speechLocked: true })
  expect(row(locked)).toContain('data-active="false"')
  expect(locked).not.toContain(word('use') + ' · ' + modelNames[id])
  expect(locked).not.toContain(word('auto'))
  const unsupported = render('ja', { active, supported: ['sense'] })
  expect(unsupported).toContain(modelNames[id] + ' · ' + word('unsupported'))
  expect(unsupported).toContain(word('auto'))
  expect(unsupported).not.toContain('<strong>' + modelNames[id] + '</strong>')
})
