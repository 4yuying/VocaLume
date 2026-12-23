
it('validates page spelling scope independently of the GPU, interactive text, captions and terms', async () => {
  vi.stubEnv('VL_PAGE_PAIR', '0')
  const directory = mkdtempSync(join(tmpdir(), 'vl-single-'))
  const pipeline = Object.assign(new EventEmitter(), { running: false, active: false, stop: vi.fn() })
  const cfg: Record<string, unknown> = { translationEngine: 'offline-plamo3', sttEngine: 'whisper-local' }
  vi.mocked(store.get).mockImplementation(k => cfg[k] as never)
  const server = await startExtensionCompanion({ pipeline } as unknown as AppContext, directory, 5000)
  const socket = connect(companionEndpoint(directory))
  socket.setEncoding('utf8')
  const replies = new Map<number, boolean>()
  let buffer = '', id = 0
  socket.on('data', data => {
    buffer += data
    let end = 0
    while ((end = buffer.indexOf('\n')) >= 0) {
      const item = JSON.parse(buffer.slice(0, end))
      replies.set(item.id, item.ok)
      buffer = buffer.slice(end + 1)
    }
  })
  const pageRun = '50ab8743-4455-4355-8112-cec3feeda950:6'
  const base = { op: 'translate', direction: 'ja-zh', text: '橋の様子を見る。', pageHeading: '先ほどの雨がやんでから外へ出た。' }
  const inspect = async (fields: object, expectPage: boolean) => {
    const prior = textInference.mock.calls.length
    socket.write(JSON.stringify({ ...base, id: ++id, ...fields }) + '\n')
    await vi.waitFor(() => expect(replies.get(id)).toBe(true), { interval: 5 })
    expect(textInference.mock.calls.length).toBe(prior + 1)
    const ctx = (textInference.mock.calls[prior] as unknown[])[3] as Record<string, unknown>
    expect(!!ctx.pageNames).toBe(expectPage)
    expect(ctx.webGroup).toBeUndefined()
    expect(ctx.pageHeading).toBeUndefined()
  }
  try {
    await inspect({pageRun}, true)
    await inspect({pageRetryRun: pageRun}, true)
    await inspect({pageRun, text: '風景の様子を表現するために絵を描いてみました。'}, true)
    await inspect({pageRun, text: 'あ'.repeat(425) + 'の様子です。'}, true)
    await inspect({pageRun: 'invalid', pageNames: true}, false)
    await inspect({pageRetryRun: 'bad-id'}, false)
    await inspect({pageRun, liveCaption: true}, false)
    await inspect({pageRetryRun: pageRun, interactive: true}, false)
    await inspect({pageRun, direction: 'en-zh', text: 'Look at the bridge.'}, false)
    await inspect({pageNames: true}, false)
    cfg.glossaryTerms = [{source: '橋', target: '小橋'}]
    await inspect({pageRun}, false)
    await inspect({pageRetryRun: pageRun}, false)
    cfg.glossaryTerms = []
    const prior = textInference.mock.calls.length
    const reads = [{pageRun}, {pageRun: pageRun.slice(0,-1)+'7'}, {interactive: true}]
    const ids = reads.map(meta => { socket.write(JSON.stringify({...base, id: ++id, ...meta}) + '\n'); return id })
    await vi.waitFor(() => expect(ids.every(n => replies.get(n))).toBe(true), {interval: 5})
    expect(textInference.mock.calls.length).toBe(prior + 3)
  } finally {
    vi.unstubAllEnvs()
    socket.destroy()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(directory, { recursive: true, force: true })
  }
})
