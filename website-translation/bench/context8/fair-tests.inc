function burstQueue() {
  const queue = new CompanionScheduler()
  const page = new PagePair()
  const starts: string[] = []
  const signals: AbortSignal[] = []
  const submit = (key: string, id: string, action: () => Promise<void>, turn?: AbortSignal, promote?: AbortSignal) => {
    const run = async (signal: AbortSignal, joined = false) => {
      const translate = async (active: AbortSignal) => {
        starts.push(id)
        signals.push(active)
        await action()
        return id
      }
      if (joined) return translate(signal)
      await Promise.resolve() // lease acquired after a burst of native messages
      return page.own(key, signal, translate, 2, () => queue.takePage(key))
    }
    const result = queue.run(false, run, promote, false, turn, key)
    page.pull(key)
    return result
  }
  return { queue, page, starts, signals, submit }
}
const cycle = () => new Promise<void>(resolve => setImmediate(resolve))

it('admits the oldest pending page operation before later arrivals and holds the lease', async () => {
  const { submit, queue, starts } = burstQueue()
  const gates = [gate(), gate(), gate(), gate()]
  const all = gates.map((g, i) => submit('page', String(i), () => g.work))
  const idle = vi.fn()
  void queue.idle().then(idle)
  await cycle()
  expect(starts).toEqual(['0', '1'])
  gates[1].release()
  await cycle()
  expect(starts).toEqual(['0', '1', '2'])
  gates[0].release()
  await cycle()
  expect(starts).toEqual(['0', '1', '2', '3'])
  expect(idle).not.toHaveBeenCalled()
  gates[3].release()
  gates[2].release()
  expect(await Promise.all(all)).toEqual(['0', '1', '2', '3'])
  await queue.idle()
  expect(idle).toHaveBeenCalledOnce()
})

it('leaves a different document or an ordinary command at the front of the queue', async () => {
  const { submit, queue, starts, signals } = burstQueue()
  const hold = gate()
  const first = submit('A', 'first', () => hold.work)
  const other = submit('B', 'other', async () => {})
  const command = queue.run(false, async () => { starts.push('command') })
  const tail = submit('A', 'last', async () => {})
  await cycle()
  expect(starts).toEqual(['first'])
  hold.release()
  await Promise.all([first, other, command, tail])
  expect(starts).toEqual(['first', 'other', 'command', 'last'])
  expect(new Set(signals).size).toBe(3)
})

it('honors a cancelled waiter, a failed sibling, and a waiting interactive request', async () => {
  const { submit, queue, starts } = burstQueue()
  const cancelled = new AbortController()
  const a = gate(), b = gate()
  const first = submit('A', 'lead', () => a.work)
  const gone = submit('A', 'gone', async () => {}, cancelled.signal)
  const failure = submit('A', 'failure', async () => { await b.work; throw Error('failed') })
  const later = submit('A', 'tail', async () => {})
  cancelled.abort(new Error('disabled'))
  await expect(gone).rejects.toThrow('disabled')
  await cycle()
  expect(starts).toEqual(['lead', 'failure'])
  const urgent = queue.run(false, async () => { starts.push('selection') }, undefined, true)
  b.release()
  await expect(failure).rejects.toThrow('failed')
  await cycle()
  expect(starts).toEqual(['lead', 'failure'])
  a.release()
  await Promise.all([first, urgent, later])
  expect(starts).toEqual(['lead', 'failure', 'selection', 'tail'])
})

it('stops borrowing on live preemption and resumes with a new signal', async () => {
  const { submit, queue, page, starts, signals } = burstQueue()
  const hold = gate()
  const first = submit('A', 'lead', () => hold.work)
  const joined = submit('A', 'sibling', () => hold.work)
  const tail = submit('A', 'tail', async () => {})
  await cycle()
  expect(starts).toEqual(['lead', 'sibling'])
  page.stop()
  const audio = queue.run(true, async () => { starts.push('audio') })
  expect(signals[0]).toBe(signals[1])
  expect(signals[0].aborted).toBe(true)
  hold.release()
  await Promise.all([first, joined, audio, tail])
  expect(starts).toEqual(['lead', 'sibling', 'audio', 'tail'])
  expect(signals[2].aborted).toBe(false)
})

it('does not pull promoted work into a page that it just interrupted', async () => {
  const { submit, starts, signals } = burstQueue()
  const p = new AbortController(), hold = gate()
  const first = submit('A', 'lead', () => hold.work)
  const next = submit('A', 'promoted', async () => {}, undefined, p.signal)
  // Promotion occurs before the lease is acquired. No obsolete model call
  // should start, and the promoted job must get a fresh, usable signal.
  p.abort()
  await expect(first).rejects.toThrow('Translation cancelled')
  await expect(next).resolves.toBe('promoted')
  await cycle()
  expect(starts).toEqual(['promoted'])
  hold.release()
  expect(signals[0].aborted).toBe(false)
})
