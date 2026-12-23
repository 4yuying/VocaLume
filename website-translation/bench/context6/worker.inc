
it('separates the local single page name rule from a live translation of identical text in either order', async () => {
  for (const first of [true, false]) {
    const { pool } = fakePool()
    const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
    await engine.initialize()
    const s = '庭園の様子がよく見えます。'
    const reply = (page: boolean) => page ? '能清楚看見庭園的景象。' : '能清楚看見[NAME0]的孩子。'
    pool.sendRequest.mockResolvedValueOnce(reply(first)).mockResolvedValueOnce(reply(!first))
    for (const pageNames of [first, !first, first]) {
      const result = await engine.translate(s, 'ja', 'zh', { previousSegments: [], ...(pageNames && {pageNames}) })
      if (pageNames) expect(result).toBe(reply(true))
      else expect(result).toContain('庭園の様')
    }
    expect(pool.sendRequest).toHaveBeenCalledTimes(2)
    const sent = pool.sendRequest.mock.calls.map(t => t[0] as Record<string, unknown>)
    expect(sent[first ? 0 : 1].text).toBe(s)
    expect(String(sent[first ? 1 : 0].text)).toMatch(/^\[NAME0\]子/)
    for (const msg of sent) {
      expect(msg.webGroup).toBeUndefined()
      expect(msg.pageHeading).toBeUndefined()
      expect(JSON.stringify(msg)).not.toContain('pageNames')
    }
    await engine.dispose()
  }
})

it('keeps true honorifics next to a normal compound even without a batch', async () => {
  const { pool } = fakePool()
  const engine = new PLaMo3Translator({ pool: pool as unknown as WorkerPool })
  await engine.initialize()
  pool.sendRequest.mockResolvedValueOnce('看得見[NAME0]的近況。')
  const out = await engine.translate('川上様の様子が見えます。', 'ja', 'zh', { previousSegments: [], pageNames: true })
  expect(out).toBe('看得見川上様的近況。')
  expect(pool.sendRequest.mock.calls[0][0]).toMatchObject({ text: '[NAME0]の様子が見えます。' })
  await engine.dispose()
})
