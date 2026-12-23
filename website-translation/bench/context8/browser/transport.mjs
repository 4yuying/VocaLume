// An isolated VocaLume NativeClient-compatible port. No desktop or network fallback.
export const modelBytes = 573126848
const source = /^(en|ja)-zh$/
const validRun = /^[0-9a-f-]{32,36}:[0-9]{1,12}$/i
function plan(request, context, direct) {
  const {id, text, direction, interactive, streamOutput, pageRun, pageHeading, liveCaption, youtubeGlossary: glossary = []} = request
  const m = source.exec(direction)
  if (!Number.isSafeInteger(id) || !m || typeof text !== 'string' || !text.trim() ||
      liveCaption || !Array.isArray(glossary)) throw Error('Invalid browser study request')
  const page = typeof pageRun === 'string' && validRun.test(pageRun) && !interactive && !glossary.length
  // Accept previous text only after the UI2 reader and worker approved it.
  const previous = context && page && typeof pageHeading === 'string' && pageHeading.trim() &&
    pageHeading.length <= (m[1] === 'ja' ? 56 : 112) ? pageHeading : undefined
  // Never group arbitrary messages from the port. Only the upstream reader
  // can establish that short, numbered lines belong to this page and row.
  const split = page && !pageHeading && !streamOutput && text.includes('\n') ? text.split('\n') : []
  const labels = split.length > 1 && split.length <= 8 &&
    split.every((line,i) => line.startsWith('[' + String(i + 1).padStart(2,'0') + ']') && line.slice(4).trim())
  const nativeLines = labels && direct && request.pagePrompt === true && split.every(line=>/^\[0[1-8]\] [^\r\n]+$/u.test(line))
  // In the direct SDK arm the stable keys live on the segments, never in
  // the model input. The original PFML3 packer owns splitting and retries.
  const segments = (labels ? split : [text]).map((value, i) => ({id: id + ':' + i, text: nativeLines ? value.slice(5) : value}))
  const opts = {src:m[1], tgt:'zh-hant', priority:interactive ? -2 : 0,
    eager:!!interactive || (!pageRun && !!streamOutput),
    ...(glossary.length && {glossary}), ...(previous && {context:previous})}
  return {segments,opts,nativeLines}
}

export function connectReader(port, load, report) {
  const jobs = new Map()
  let detached = false
  function reply(message) {
    if (!detached) try { port.postMessage(message) } catch { close() }
  }
  function stop() {
    for (const job of jobs.values()) job.abort()
    jobs.clear()
  }
  function close() { detached = true; stop() }
  port.onDisconnect.addListener(close)
  port.onMessage.addListener(async message => {
    if (detached) return
    const {id,op} = message
    if (op === 'cancel-translation') {
      stop()
      reply({id,ok:true,result:{}})
      return
    }
    if (op !== 'translate' || jobs.has(id)) {
      reply({id,ok:false,error:'Only isolated page translation is available'})
      return
    }
    const job = new AbortController()
    const {signal} = job
    jobs.set(id,job)
    const entry = {id,text:message.text,start:Date.now(),direction:message.direction}
    report.requests.push(entry)
    try {
      const {segments,opts,nativeLines} = plan(message, report.context, report.direct)
      entry.sdkLines = !!nativeLines
      Object.assign(entry, {context:opts.context || '',terms:opts.glossary?.length ?? 0,priority:opts.priority})
      if (segments.length > 1) report.batches.push({id,order:segments.map(s=>s.id)})
      const translator = await load()
      signal.throwIfAborted()
      const byId = new Map(segments.map(item => [item.id, {text:'',done:false}]))
      let last = 0
      for await (const chunk of translator.translate(segments, {...opts,signal})) {
        signal.throwIfAborted()
        const state = byId.get(chunk.id)
        if (chunk.error || !state || state.done) throw Error('Invalid translation chunk')
        if (chunk.restart) state.text=''
        if (chunk.textDelta) {
          state.text += chunk.textDelta
          entry.first ??= Date.now()
          if (segments.length === 1 && message.streamOutput && Date.now() - last >= 75) {
            last = Date.now()
            reply({id,event:'text-preview',text:state.text})
          }
        }
        if (typeof chunk.final === 'string') {
          state.text = chunk.final
          state.done = true
        }
      }
      signal.throwIfAborted()
      const text = segments.map((item,index) => {
        const state = byId.get(item.id)
        if (!state.done || !state.text.trim() || (segments.length > 1 && /[\r\n]/.test(state.text))) throw Error('Incomplete translation')
        return nativeLines ? '[0'+(index+1)+'] '+state.text : state.text
      }).join('\n')
      entry.end = Date.now()
      entry.value = text
      reply({id,ok:true,result:{text}})
    } catch (e) {
      if (signal.aborted) report.cancelled.push(id)
      else {
        const error = String(e)
        report.errors.push([id,error])
        reply({id,ok:false,error})
      }
    } finally {
      if (jobs.get(id) === job) jobs.delete(id)
    }
  })
  return close
}
