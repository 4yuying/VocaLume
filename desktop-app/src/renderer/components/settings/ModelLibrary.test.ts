import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { modelNames, speechModels, type ModelStatus } from '../../../model-catalog'
import { ModelLibrary, downloadLabel, mergeModelStatus } from './ModelLibrary'

const locale = vi.hoisted(() => ({ value: 'en' }))
vi.mock('../../ui-language', () => ({ uiLocale: () => locale.value, t: (key: string) => key }))

const ready: ModelStatus = {
  installed: ['sense', 'turbo', 'zipko', 'kotoba', 'plamo', 'hymt'],
  supported: [...speechModels],
  active: { zh: 'sense', en: 'turbo', ko: 'zipko', ja: 'kotoba', yue: 'sense' }
}

function render(source: string, target = 'fr', status = ready, language = 'en', setup = false): string {
  locale.value = language
  return renderToStaticMarkup(createElement(ModelLibrary, {
    source, target, setup, translation: 'offline-plamo3', disabled: false, useTranslator: vi.fn(), onEditSource: vi.fn(),
    library: { status, pending: false, pausing: false, offline: false, issue: undefined,
      setIssue: vi.fn(), act: vi.fn() }
  }))
}

it('localizes status checks before the first model list arrives', () => {
  for (const [language, message] of Object.entries({
    en: 'Checking model status…', 'zh-TW': '正在檢查模型狀態…', 'zh-CN': '正在检查模型状态…',
    ja: 'モデルの状態を確認中…', ko: '모델 상태 확인 중…'
  })) {
    locale.value = language
    const html = renderToStaticMarkup(createElement(ModelLibrary, {
      source: 'ja', target: 'en', translation: 'auto', disabled: false, useTranslator: vi.fn(), onEditSource: vi.fn(),
      library: { status: undefined, pending: false, pausing: false, offline: false, issue: undefined,
        setIssue: vi.fn(), act: vi.fn() }
    }))
    expect(html).toContain(message)
    expect(html).toContain('id="vl-model-title" tabindex="-1"')
  }
})

it('describes installed translator actions with the applicable save or target rule', () => {
  for (const html of [render('ja'), render('ja', 'en', ready, 'en', true), render('ja', 'yue')]) {
    expect(html).toContain('aria-describedby="vl-translation-hint"')
    expect(html.match(/ id="vl-translation-hint"/g)).toHaveLength(1)
  }
})

it('shows the saved recognizer independently of the shared translator', () => {
  for (const [source, id] of Object.entries(ready.active)) {
    if (!id) throw new Error('Missing recognition fixture')
    const html = render(source)
    expect(html).toContain('Remembered for this language · ' + modelNames[id])
    expect(html).toContain('Selected · ' + modelNames.plamo)
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1)
  }
})

it('limits Cantonese output to Hy-MT3 and filters unsupported speech models', () => {
  const html = render('ko', 'yue', { ...ready, active: {}, supported: ['sense'] })
  expect(html).not.toContain(modelNames.zipko)
  expect(html).not.toContain(modelNames.turbo)
  expect(html).not.toContain(modelNames.plamo)
  expect(html).toContain('Selected · ' + modelNames.hymt)
})

it('reflects policy changes without losing the saved profile or blocking installation and translation', () => {
  const locked = { ...ready, speechLocked: true }
  expect(mergeModelStatus(ready, locked)).toBe(locked)
  expect(mergeModelStatus(locked, ready)).toBe(ready)
  for (const setup of [true, false]) {
    const html = render('ja', 'en', locked, 'en', setup)
    expect(html).toContain('Your organization manages speech recognition')
    expect(html).not.toContain('Use automatic selection')
    expect(html).not.toContain('Saved for Japanese')
    expect(html).not.toContain('Use · ' + modelNames.sense)
    expect(html).not.toContain('data-active="true"><div><strong>' + modelNames.kotoba)
    expect(html).toContain('Import · ' + modelNames.haas8)
    expect(html).toContain('Download · ' + modelNames.haas5)
    expect(html).toContain('Use · ' + modelNames.hymt)
  }
  expect(render('ja')).toContain('Saved for Japanese')
})

it('keeps pause and failures visible outside the model language', () => {
  const busy: ModelStatus = { ...ready, busy: 'haas8', progress: 0 }
  const html = render('auto', 'fr', busy)
  expect(html).toContain('Spoken language · Auto-detect')
  expect(downloadLabel(busy)).toContain('0%')
  expect(render('en', 'fr', busy)).toContain('Pause')
  const failed = render('en', 'fr', { ...ready, failure: 'haas8' })
  expect(failed).toContain('role="alert"')
  expect(failed).toContain(modelNames.haas8)
})

it('keeps the original transfer action available after browsing another language', () => {
  for (const [language, retry, local] of [
    ['en', 'Retry', 'Import'], ['zh-TW', '重試', '匯入'], ['zh-CN', '重试', '导入'],
    ['ja', '再試行', '読み込む'], ['ko', '다시 시도', '가져오기']
  ] as const) {
    const status = { ...ready, failure: 'haas8' } as const
    for (const setup of [true, false]) {
      const download = render('en', 'zh', status, language, setup)
      expect(download).toContain('>' + retry + ' · ' + modelNames.haas8 + '</button>')
      const imported = render('en', 'zh', { ...status, localImport: true }, language, setup)
      expect(imported).toContain('>' + local + ' · ' + modelNames.haas8 + '</button>')
      expect(imported).not.toContain(retry + ' · ' + modelNames.haas8)
    }
  }
  const failed = { ...ready, failure: 'haas8', localImport: true } as const
  const visible = render('ja', 'en', failed)
  expect(visible).toContain('Could not import Haas')
  expect(visible).not.toContain('Download failed')
  expect(visible).not.toContain('Retry · ' + modelNames.haas8)
  expect(visible).toContain('Download · ' + modelNames.haas8)
  expect(render('en', 'zh', { ...failed, supported: ['sense'] })).not.toContain('Import · ' + modelNames.haas8)
  expect(render('en', 'zh', { ...ready, busy: 'haas8', localImport: true })).toContain('Importing · ' + modelNames.haas8)
})

it('labels the model library and all five language buttons in each locale', () => {
  for (const [language, title] of Object.entries({
    en: 'Offline models', 'zh-TW': '離線模型', 'zh-CN': '离线模型', ja: 'オフラインモデル', ko: '오프라인 모델'
  })) {
    const html = render('ja', 'en', ready, language)
    expect(html).toContain(title)
    expect(html.match(/aria-pressed="(?:true|false)">[^<]+</g)).toHaveLength(5)
  }
})

it('only offers import for supported, missing Haas variants', () => {
  const html = render('ja')
  expect(html.match(/aria-describedby="vl-import-hint"/g)).toHaveLength(2)
  expect(html).toContain('Import · ' + modelNames.haas8)
  expect(html).toContain('Download · ' + modelNames.haas5)
  expect(render('en')).not.toContain('vl-import-hint')
  expect(render('ja', 'en', { ...ready, installed: ['haas8', 'haas5'] })).not.toContain('vl-import-hint')
  const q5 = render('ja', 'en', { ...ready, supported: ['haas5'] })
  expect(q5).toContain('Import · ' + modelNames.haas5)
  expect(q5).not.toContain(modelNames.haas8)
})

it('blocks import for both variants during another download', () => {
  const html = render('ja', 'en', { ...ready, busy: 'turbo' })
  expect(html.match(/<button[^>]*vl-import"[^>]* disabled=/g)).toHaveLength(2)
})

it('describes local import once in each locale', () => {
  for (const [language, label] of Object.entries({
    en: 'Import', 'zh-TW': '匯入', 'zh-CN': '导入', ja: '読み込む', ko: '가져오기'
  })) {
    const html = render('ja', 'en', { ...ready, installed: ['haas5'] }, language)
    expect(html).toContain(label + ' · ' + modelNames.haas8)
    expect(html).not.toContain(label + ' · ' + modelNames.haas5)
    expect(html.match(/VocaLume\.app/g)).toHaveLength(1)
    expect(html).toMatch(/macOS[^<]*VocaLume\.app/)
    expect(html).toContain('.gguf')
  }
})

it('distinguishes browsing from changing the source and restores saved language cues in all five locales', () => {
  const status: ModelStatus = { ...ready, installed: ['kotoba'], active: { ko: 'sense', yue: 'turbo' } }
  for (const [lang, browsing, saved, unassigned, restore] of [
    ['en', 'Browsing Japanese models', 'Languages with saved choices · Korean · Cantonese', 'Installed · not assigned for this language', 'After reinstalling'],
    ['zh-TW', '正在瀏覽「日文」模型', '已指定辨識模型的語言 · 韓文 · 廣東話', '已安裝 · 未指定給此語言', '重新安裝後免再按'],
    ['zh-CN', '正在浏览“日语”模型', '已指定识别模型的语言 · 韩语 · 粤语', '已安装 · 未指定给此语言', '重新安装后无需再点击'],
    ['ja', '「日本語」のモデルを表示中', '認識モデルを指定した言語 · 韓国語 · 広東語', 'インストール済み・この言語では未指定', '再インストール後'],
    ['ko', '일본어 모델을 보고 있습니다', '인식 모델을 지정한 언어 · 한국어 · 광둥어', '설치됨 · 이 언어에 미지정', '다시 설치한 뒤']
  ] as const) {
    for (const setup of [true, false]) {
      const html = render('auto', 'en', status, lang, setup)
      expect(html).toContain(browsing)
      expect(html).toContain(saved)
      expect(html).toContain(unassigned)
      expect(html).toContain('data-unassigned="true"')
      expect(html).toContain('data-browse-only="true"')
      expect(html).toMatch(/id="vl-model-title"[^>]+aria-describedby="vl-browse-hint"/)
      expect(html).not.toContain('data-active="true"')
      const missing = render('ko', 'en', status, lang, setup)
      expect(missing).toContain(restore)
      expect(missing).toContain('data-browse-only="false"')
      expect(missing).toContain('aria-describedby="vl-source-title"')
      expect(html + missing).not.toMatch(/\{(?:language|source|model)\}/)
      const locked = render('auto', 'en', { ...status, speechLocked: true }, lang, setup)
      expect(locked).not.toContain(saved)
      expect(locked).not.toContain(unassigned)
      expect(locked).not.toContain(restore)
    }
  }
})

it('guides installation, assignment and repair without treating an automatic source as a fixed choice', () => {
  const empty: ModelStatus = { supported: ['kotoba'], installed: [], active: {} }
  const first = render('auto', 'en', empty)
  expect(first).toContain('Spoken language stays set to Auto-detect.')
  expect(first).toContain('After installation, choose “Use”')
  const download = first.match(/<button[^>]+aria-label="Download · Kotoba[^>]*>/)?.[0]
  expect(download).toContain('aria-describedby="vl-recognition-hint"')
  const installed: ModelStatus = { ...empty, installed: ['kotoba'] }
  expect(render('auto', 'en', installed)).toContain('“Use” saves a recognizer')
  const assigned: ModelStatus = { ...installed, active: { ja: 'kotoba' } }
  expect(render('auto', 'en', assigned)).not.toContain('data-active="true"')
  const missing = render('ja', 'en', { ...assigned, installed: [] })
  expect(missing).toContain('Your choice of ' + modelNames.kotoba + ' is saved.')
  expect(missing).not.toContain('“Use” saves a recognizer')
  const repaired = render('ja', 'en', assigned)
  expect(repaired).toContain('data-active="true"><div><strong>' + modelNames.kotoba)
  expect(repaired).not.toContain('After reinstalling')
  expect(repaired).not.toContain('Installed · not assigned for this language')
})

it('keeps the saved Japanese choice distinct from automatic language detection', () => {
  const html = render('auto')
  expect(html).toContain('Spoken language · Auto-detect')
  expect(html).toContain('Change spoken language')
  expect(html).toContain('Auto-detect skips language-specific choices')
  expect(html).toContain('Saved for Japanese · ' + modelNames.kotoba)
  expect(html).toContain('aria-describedby="vl-recognition-hint"')
  expect(html).toContain('data-active="false"><div><strong>' + modelNames.kotoba)
  expect(html).toContain('data-active="true"><div><strong>' + modelNames.plamo)
  const japanese = render('ja')
  expect(japanese).not.toContain('Auto-detect skips')
  expect(japanese).toContain('data-active="true"><div><strong>' + modelNames.kotoba)
})

it('shows a localized source even when the language has no dedicated model list', () => {
  const html = render('fr', 'en')
  expect(html).toContain('Spoken language · French')
  expect(html).toContain('This choice only applies when the spoken language is Japanese.')
  expect(html).not.toContain('Auto-detect skips')
})

it('keeps a missing choice recoverable without suggesting that it is ready', () => {
  const html = render('ja', 'en', { ...ready, active: { ja: 'haas5' } })
  expect(html).toContain('Saved choice · model missing')
  expect(html).not.toContain('Saved for Japanese · ' + modelNames.haas5)
  expect(html).toContain('Download · ' + modelNames.haas5)
  expect(html).toContain('Use automatic selection')
})

it('names the browsed language and exposes a source picker shortcut in every locale', () => {
  for (const [locale, label, name] of [
    ['en', 'Change spoken language', 'Japanese'], ['zh-TW', '變更收音語言', '日文'],
    ['zh-CN', '更改输入语言', '日语'], ['ja', '入力言語を変更', '日本語'], ['ko', '입력 언어 변경', '일본어']
  ] as const) {
    const html = render('auto', 'en', ready, locale)
    expect(html).toContain(label)
    expect(html).toContain('class="settings-notice"')
    expect(html.split('class="settings-notice"')[1]?.split('</p>')[0]).toContain(name)
    expect(html).not.toContain('{language}')
  }
})

it('retains the panel state for identical IPC polls only', () => {
  const copy: ModelStatus = { installed: [...ready.installed], supported: [...ready.supported], active: { ...ready.active } }
  expect(mergeModelStatus(undefined, copy)).toBe(copy)
  expect(mergeModelStatus(ready, copy)).toBe(ready)
  for (const change of [
    { invalidSelections: ['yue'] }, { windowsJapanese: 'sensevoice-sherpa' },
    { busy: 'haas5' }, { localImport: true }, { progress: 0 }, { failure: 'haas8' }, { active: { ...ready.active, ja: 'sense' } },
    { installed: ['haas8', ...ready.installed.slice(1)] }, { supported: ready.supported.slice(1) }
  ] satisfies Partial<ModelStatus>[]) {
    const next = { ...copy, ...change }
    expect(mergeModelStatus(ready, next)).toBe(next)
  }
})

it('offers Auto for an incompatible saved model without offering it for Cantonese', () => {
  const state: ModelStatus = { ...ready, active: { zh: 'base' }, invalidSelections: ['yue'] }
  const html = render('yue', 'zh', state)
  expect(html).toContain('The saved model cannot recognize this language.')
  expect(html).toContain('Use automatic selection')
  expect(html).not.toContain(modelNames.base)
  expect(render('yue', 'zh', { ...state, speechLocked: true })).not.toContain('Use automatic selection')
})

it('identifies a saved but unsupported recognizer and keeps automatic selection reachable', () => {
  const html = render('ja', 'en', { ...ready, supported: ['sense'] })
  expect(html).toContain(modelNames.kotoba + ' · Unsupported on this device')
  expect(html).not.toContain('Saved for Japanese')
  expect(html).toContain('Use automatic selection')
})

it('separates choosing, downloading and saving a translator during setup', () => {
  const html = render('ja', 'en', { ...ready, installed: [], active: {} }, 'en', true)
  expect(html).toContain('Selected · not downloaded')
  expect(html).toContain('Download · ' + modelNames.plamo)
  expect(html).toContain('Save and continue')
  expect(html).not.toContain('data-active="true"')
  expect(render('ja', 'en', ready, 'zh-TW', true)).toContain('儲存並繼續')
})

it('explains automatic recognition without marking a newly installed Haas model as selected', () => {
  const installed: ModelStatus = { ...ready, active: {}, installed: ['kotoba', 'haas5'] }
  for (const [lang, notice] of [
    ['en', 'Automatic recognition may use a newly installed model.'],
    ['zh-TW', '可能會使用新安裝的辨識模型'],
    ['zh-CN', '可能会使用新安装的识别模型'],
    ['ja', '新しい認識モデルが使われる場合があります'],
    ['ko', '새로 설치한 인식 모델이 사용될 수 있습니다']
  ] as const) {
    for (const setup of [true, false]) {
      const html = render('ja', 'en', installed, lang, setup)
      expect(html).toContain(notice)
      expect(html).not.toContain('data-active="true"')
    }
  }
  const chosen = render('ja', 'en', { ...installed, active: { ja: 'kotoba' } })
  expect(chosen).toContain('Remembered for this language · ' + modelNames.kotoba)
  expect(chosen).toContain('Use · ' + modelNames.haas5)
})
