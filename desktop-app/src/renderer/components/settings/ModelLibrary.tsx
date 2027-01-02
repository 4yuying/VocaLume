import React, { useEffect, useRef, useState } from 'react'
import { t } from '../../ui-language'
import { modelNames, modelSizes, modelLanguages, modelLanguage, profileFor, textOptions, speechOptions, textEngines,
  type ModelStatus, type ModelLanguage, type LocalModel } from '../../../model-catalog'
import type { EngineMode } from '../../../engine-selection'
import { LANGUAGE_LABELS, type Language } from '../../../engines/types'
import { modelPages } from '../../../model-pages'
import { word } from './model-words'

type Issue = 'importError' | 'selectionError' | 'error' | 'linkError'

// IPC returns fresh objects even while idle. Keep the panel state stable unless
// a displayed field, capability, or language preference has changed.
export function mergeModelStatus(previous: ModelStatus | undefined, next: ModelStatus): ModelStatus {
  if (!previous || previous.busy !== next.busy || previous.failure !== next.failure ||
      previous.failureReason !== next.failureReason ||
      previous.progress !== next.progress || previous.localImport !== next.localImport ||
      previous.speechLocked !== next.speechLocked || previous.windowsJapanese !== next.windowsJapanese) return next
  for (const key of ['supported', 'installed'] as const) {
    if (previous[key].length !== next[key].length ||
        next[key].some((id, index) => previous[key][index] !== id)) return next
  }
  return modelLanguages.every(lang => previous.active[lang] === next.active[lang] &&
    previous.invalidSelections?.includes(lang) === next.invalidSelections?.includes(lang)) ? previous : next
}

// Keep polling and in-flight actions alive when first-run setup closes.
export function useModelLibrary(shown: boolean) {
  const [status, setStatus] = useState<ModelStatus>()
  const [issue, setIssue] = useState<Issue>()
  const [offline, setOffline] = useState(false)
  const [pending, setPending] = useState(false)
  const [pausing, setPausing] = useState(false)
  const request = useRef(0)
  const working = useRef(false)
  const stopping = useRef(false)
  const busy = !!status?.busy

  useEffect(() => {
    if ((!shown && !busy && !pending) || !window.api.libraryStatus) return
    let alive = true
    let timer: ReturnType<typeof setTimeout>
    async function poll(): Promise<void> {
      const turn = request.current
      try {
        const state = await window.api.libraryStatus()
        if (alive && request.current === turn) {
          setStatus(previous => mergeModelStatus(previous, state))
          setOffline(false)
        }
      } catch {
        if (alive && request.current === turn) setOffline(true)
      }
      if (alive) timer = setTimeout(poll, pending || busy ? 500 : 6000)
    }
    void poll()
    return () => { alive = false; clearTimeout(timer) }
  }, [shown, pending, busy])

  async function act(job: () => Promise<ModelStatus>, failure: Issue, pause = false): Promise<void> {
    if (stopping.current || (!pause && (working.current || busy))) return
    const lock = pause ? stopping : working
    const update = pause ? setPausing : setPending
    lock.current = true
    update(true)
    setIssue(undefined)
    const turn = ++request.current
    try {
      const result = await job()
      if (request.current === turn) {
        setStatus(previous => mergeModelStatus(previous, result))
        setOffline(false)
      }
    } catch {
      if (request.current === turn) setIssue(failure)
      // An install can reject before the first progress poll, even after leaving setup.
      if ((failure === 'error' || failure === 'importError') && request.current === turn) {
        try {
          const state = await window.api.libraryStatus()
          if (request.current === turn) {
            setStatus(previous => mergeModelStatus(previous, state))
            if (state.failure && Boolean(state.localImport) === (failure === 'importError')) setIssue(undefined)
            setOffline(false)
          }
        } catch {
          if (request.current === turn) setOffline(true)
        }
      }
    } finally {
      if (request.current === turn) request.current++
      lock.current = false
      update(false)
    }
  }
  return { status, pending, pausing, offline, issue, setIssue, act }
}

export function downloadLabel(status: ModelStatus): string {
  if (status.busy) return [word(status.localImport ? 'importing' : 'downloading'), modelNames[status.busy],
    status.progress == null ? '' : status.progress + '%'].join(' ').trim()
  if (!status.failure) return ''
  const name = modelNames[status.failure]
  if (status.failureReason) return [word(status.localImport ? 'importFailed' : 'failed'), name, word(status.failureReason)].join(' · ')
  return word(status.localImport ? 'importError' : 'failed') + ' · ' + name
}

interface Props {
  source: string
  target: string
  translation: EngineMode
  useTranslator: (mode: EngineMode) => void
  onEditSource: () => void
  library: ReturnType<typeof useModelLibrary>
  disabled: boolean
  setup?: boolean
  liveNotice?: string
}
export function ModelLibrary({source,target,translation,useTranslator,onEditSource,library,disabled,setup,liveNotice}:Props):React.JSX.Element {
  const {status,pending,pausing,offline,issue,setIssue,act} = library
  const [lang,setLang]=useState<ModelLanguage>(modelLanguage(source)??'ja')
  useEffect(()=>{const next=modelLanguage(source);if(next)setLang(next)},[source])
  const spoken = modelLanguage(source)
  const sourceLabel = spoken ? word(spoken) : source === 'auto' ? t('Auto-detect')
    : Object.hasOwn(LANGUAGE_LABELS, source) ? t(LANGUAGE_LABELS[source as Language]) : source.toUpperCase()
  const locked = status?.speechLocked
  const picked = locked ? undefined : profileFor(status?.active, lang)
  const invalid = !locked && status?.invalidSelections?.includes(lang)
  const sameLanguage = spoken === lang
  const browsing = sameLanguage ? word('language') : word('browseOnly')
    .replace('{language}', word(lang)).replace('{source}', sourceLabel)
  const savedLanguages = locked ? [] : modelLanguages.filter(l => profileFor(status?.active, l) || status?.invalidSelections?.includes(l))
  const scope = sameLanguage ? '' : word(source === 'auto' ? 'autoSource' : 'otherSource')
    .replace('{language}', word(lang))
  const unsupported = picked && status && !status.supported.includes(picked)
  const blocked=disabled||pending||pausing||offline||Boolean(status?.busy)
  const downloading=status?.busy
  const recognizers = status ? speechOptions(lang,
    status.supported.includes('haas8') || status.supported.includes('haas5'),
    status.supported.includes('zipko')).filter(id => status.supported.includes(id)) : []
  const translators = textOptions(lang, target)
  const failed = status?.failure
  // Browsing another language can hide the failed row. Keep its original action.
  const retryHere = status && failed && !status.installed.includes(failed) &&
    (!status.localImport || canImport(failed)) &&
    (failed === 'plamo' || failed === 'hymt' ? !translators.includes(failed)
      : status.supported.includes(failed) && !recognizers.includes(failed)) ? failed : undefined
  let choiceHint: string
  if (invalid) {
    choiceHint = word('invalidChoice')
  } else if (!picked) {
    choiceHint = word(recognizers.some(id => status?.installed.includes(id)) ? 'tip' : 'installFirst')
  } else if (unsupported) {
    choiceHint = modelNames[picked] + ' · ' + word('unsupported')
  } else if (status?.installed.includes(picked)) {
    choiceHint = word('remembered').replace('{language}', word(lang)) + ' · ' + modelNames[picked]
  } else {
    choiceHint = word('restoreChoice').replace('{model}', modelNames[picked])
  }
  function canImport(id: LocalModel): id is 'haas5' | 'haas8' {
    return (id === 'haas5' || id === 'haas8') && !!status?.supported.includes(id) && !status.installed.includes(id)
  }
  async function openInfo(id: LocalModel): Promise<void> {
    setIssue(undefined)
    try {
      const result = await window.api.openSupportUrl(modelPages[id])
      if (!result.success) setIssue('linkError')
    } catch {
      setIssue('linkError')
    }
  }
  function row(id:LocalModel):React.JSX.Element {
    const text=id==='hymt'||id==='plamo'
    const chosen=text?(target==='yue'?id==='hymt':translation===textEngines[id]):picked===id
    const unassigned = !text && !locked && !chosen
    const ready=status?.installed.includes(id)
    const loading=status?.busy===id
    const caption=loading?word(status?.localImport?'importing':'downloading')+(status?.progress==null?'':' '+status.progress+'%')
      :!ready?word(status?.failure===id&&!status.localImport?'retry':'download'):chosen?word(text?'selected':'savedFor'):word('use')
    const size=modelSizes[id]
    return <div key={id} className="vl-model" data-active={Boolean(chosen && ready && (text || sameLanguage))}>
      <div>
        <strong>{modelNames[id]}</strong>
        <div><small>{word(id)}</small></div>
        <div className="vl-model-info">
          {ready && <span className="vl-installed" data-unassigned={unassigned}>{word(unassigned ? 'unassigned' : 'ready')}</span>}
          <span title={word('size')}>{size>1000?(size/1000).toFixed(2)+' GB':size+' MB'}</span>
          <button className="vl-info-link" type="button" aria-label={word('open')+' · '+modelNames[id]}
            onClick={()=>void openInfo(id)}>{word('open')}</button>
        </div>
        {chosen && !ready && !loading && <small>{word(text ? 'notInstalled' : 'missing')}</small>}
      </div>
      <div className="vl-model-actions">
        {canImport(id) && <button type="button" className="vl-info-link vl-import"
          aria-label={word('importModel') + ' · ' + modelNames[id]} aria-describedby="vl-import-hint"
          disabled={disabled || offline || pausing || !!downloading}
          aria-disabled={blocked}
          onClick={() => {
            // Keep keyboard focus on the trigger when the native picker is cancelled.
            if (!blocked) void act(() => window.api.libraryImport(id), 'importError')
          }}>
          {word('importModel')}
        </button>}
        {!(locked && ready && !text) && <button type="button" className="vl-install" disabled={blocked||Boolean(chosen&&ready)}
          aria-describedby={text ? 'vl-translation-hint' : 'vl-recognition-hint'}
          aria-label={caption+' · '+modelNames[id]} onClick={()=>{
            if(!ready)void act(()=>window.api.libraryInstall(id),'error')
            else if(text)useTranslator(textEngines[id])
            else void act(()=>window.api.librarySelect(lang,id),'selectionError')
          }}>{caption}</button>}
      </div>
    </div>
  }
  return <section className="vl-library" aria-labelledby="vl-model-title">
    <header><h3 id="vl-model-title" tabIndex={-1}
      aria-describedby={(liveNotice ? 'vl-live-audio ' : '') + (sameLanguage ? 'vl-source-title' : 'vl-browse-hint')}>{word('title')}</h3></header>
    {liveNotice && <p className="settings-notice" id="vl-live-audio" role="status">{liveNotice}</p>}
    <p>{word('saved')}</p>
    <div className="vl-head">
      <h4 id="vl-source-title">{t('Spoken language')} · {sourceLabel}</h4>
      <button type="button" className="vl-info-link" disabled={disabled} onClick={onEditSource}>
        {word('editSource')}
      </button>
    </div>
    <p id="vl-browse-hint">{browsing}</p>
    {savedLanguages.some(l => l !== spoken) && <p>{word('savedLanguages')} · {savedLanguages.map(word).join(' · ')}</p>}
    <div className="vl-languages" role="group" aria-label={word('language')} data-browse-only={!sameLanguage}
      aria-describedby={sameLanguage ? undefined : 'vl-browse-hint'}>
      {modelLanguages.map(l=><button type="button" key={l} aria-pressed={l===lang} onClick={()=>setLang(l)}>{word(l)}</button>)}
    </div>
    {offline && <p role="alert">{word('unavailable')}</p>}
    {issue && !(failed && issue === (status?.localImport ? 'importError' : 'error')) && <p role="alert">{word(issue)}</p>}
    {status && failed && <p role="alert">{downloadLabel(status)}{!status.localImport && !status.failureReason && '. ' + word('error')}</p>}
    {retryHere && <button type="button" className="vl-info-link" disabled={disabled || offline || pausing || !!downloading}
      aria-disabled={blocked} onClick={() => {
        if (blocked) return
        if (status?.localImport) {
          if (canImport(retryHere)) void act(() => window.api.libraryImport(retryHere), 'importError')
        } else void act(() => window.api.libraryInstall(retryHere), 'error')
      }}>{word(status?.localImport ? 'importModel' : 'retry')} · {modelNames[retryHere]}</button>}
    {downloading && <div className="vl-transfer">
      <span role="status">{word(status?.localImport ? 'importing' : 'downloading')} · {modelNames[downloading]}</span>
      {status?.progress != null && <span aria-hidden="true">{status.progress}%</span>}
      <button type="button" disabled={disabled||pausing}
        onClick={()=>void act(()=>window.api.libraryPause(downloading),'error',true)}>{word('pause')}</button>
      <progress aria-label={modelNames[downloading]} max={100} value={status?.progress}/>
    </div>}
    {status?<><div className="vl-head"><h4>{word('speech')} · {word(lang)}</h4>
      {locked ? null : (picked || invalid)?<button type="button" className="vl-info-link" disabled={blocked} onClick={()=>void act(()=>window.api.librarySelect(lang,'auto'),'selectionError')}>{word('auto')}</button>:<small>{word('defaults')}</small>}</div>
      <div id="vl-recognition-hint" aria-live="polite" aria-atomic="true">
        {locked ? <p className="settings-notice">{word('managedSpeech')}</p> : <>
          {scope && <p className="settings-notice">{scope}</p>}
          <p>{choiceHint}</p>
        </>}
      </div>
      {recognizers.some(canImport) && <p id="vl-import-hint">{word('importHint')}</p>}
      {recognizers.map(row)}
      <div className="vl-head"><h4>{word('text')}</h4></div>
      <p id="vl-translation-hint">{word(target === 'yue' ? 'cantonese' : setup ? 'applySetup' : 'apply')}</p>
      {translators.map(row)}
    </>:(!offline&&<p role="status">{word('loadingStatus')}</p>)}
  </section>
}
