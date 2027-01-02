import { EventEmitter } from 'events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ fork: vi.fn() }))
vi.mock('electron', () => ({ utilityProcess: { fork: mocks.fork } }))
import { WorkerPool, WorkerTerminatedError } from './worker-pool'

class FakeWorker extends EventEmitter {
  model = ''
  messages: Array<Record<string, unknown>> = []
  hold = false
  failInit = false
  paired = false
  capacity?: number
  postMessage(message: Record<string, unknown>) {
    this.messages.push(message)
    queueMicrotask(() => {
      if (message.type === 'init') {
        this.model = String(message.modelPath)
        this.emit('message', this.failInit ? { type: 'error', message: 'load failed' } : { type: 'ready', paired: this.paired, capacity: this.capacity })
      } else if (message.type === 'dispose') this.emit('message', { type: 'disposed' })
      else if (!this.hold) this.emit('message', { type: 'result', id: message.id, text: this.model })
    })
  }
  kill() { return true }
}
let worker: FakeWorker
beforeEach(() => { worker = new FakeWorker(); mocks.fork.mockReset().mockReturnValue(worker) })

it('finishes an active request before switching models and restores each caller model', async () => {
  const pool = new WorkerPool()
  const a = { modelPath: 'a' }, b = { modelPath: 'b' }
  await pool.acquire(a)
  worker.hold = true
  const first = pool.sendRequest({ type: 'translate' }, 'translate', a)
  await vi.waitFor(() => expect(worker.messages.filter(m => m.type === 'translate')).toHaveLength(1))
  expect(pool.hasPendingRequests).toBe(true)
  const acquiring = pool.acquire(b)
  await Promise.resolve()
  expect(worker.model).toBe('a')
  const message = worker.messages.find(m => m.type === 'translate')!
  worker.hold = false
  worker.emit('message', { type: 'result', id: message.id, text: 'a' })
  expect(await first).toBe('a')
  expect(pool.hasPendingRequests).toBe(false)
  await acquiring
  expect(await pool.sendRequest({ type: 'translate' }, 'translate', a)).toBe('a')
  expect(await pool.sendRequest({ type: 'translate' }, 'translate', b)).toBe('b')
  await pool.release(); await pool.release()
  expect(pool.references).toBe(0)
})

it('keeps the paired model until both page requests finish, then swaps to unpaired Hy-MT3', async () => {
  const pool = new WorkerPool()
  const plamo = { modelPath: 'p', modelType: 'plamo-3' }
  const hy = { modelPath: 'h', modelType: 'hunyuan-mt-3' }
  const message = { type: 'translate', webGroup: 'page', from: 'ja', to: 'zh' }
  const sent = () => worker.messages.filter(m => m.type === 'translate')
  worker.paired = true
  await pool.acquire(plamo)
  worker.hold = true
  const first = pool.sendRequest(message, 'translate', plamo)
  await vi.waitFor(() => expect(sent()).toHaveLength(1))
  const second = pool.sendRequest(message, 'translate', plamo)
  await vi.waitFor(() => expect(sent()).toHaveLength(2))
  expect(sent().map(m => m.webGroup)).toEqual(['page', 'page'])
  const next = pool.sendRequest(message, 'translate', hy)
  worker.emit('message', { type: 'result', id: sent()[0].id, text: '第一段' })
  expect(await first).toBe('第一段')
  expect(worker.model).toBe('p')
  expect(pool.hasPendingRequests).toBe(true)
  worker.paired = false
  worker.hold = false
  worker.emit('message', { type: 'result', id: sent()[1].id, text: '第二段' })
  expect(await second).toBe('第二段')
  expect(await next).toBe('h')
  expect(sent()[2]).not.toHaveProperty('webGroup')
  expect(pool.hasPendingRequests).toBe(false)
  await pool.release()
})

describe('parallel decoder', () => {
  const plamo = { modelPath: 'p', modelType: 'plamo-3' }
  const text = (name: string, rank = 0): Record<string, unknown> => ({ type: 'translate', text: name, rank })
  const sent = (): any[] => worker.messages.filter(m => m.type === 'translate')
  const answer = (name: string, value = name + '!'): void => {
    worker.emit('message', { type: 'result', id: sent().findLast(m => m.text === name).id, text: value })
  }
  const settle = (): Promise<void> => new Promise(resolve => setImmediate(resolve))
  const ready = async (capacity = 4): Promise<WorkerPool> => {
    const pool = new WorkerPool()
    worker.paired = true; worker.capacity = capacity
    await pool.acquire(plamo)
    worker.hold = true
    return pool
  }

  it('uses live page lanes only after an explicit worker handshake and revokes them on downgrade', async () => {
    const pool = await ready(8)
    const live = (label: string) => pool.sendRequest({ ...text(label), pagePrompt: true, livePagePair: true }, 'translate', plamo)
    expect(pool.canPairLivePage).toBe(false)
    const old = live('old')
    await settle()
    expect(sent()[0]).not.toHaveProperty('lane')
    expect(sent()[0]).not.toHaveProperty('rank')
    expect(sent()[0]).not.toHaveProperty('livePagePair')
    answer('old')
    await old
    worker.emit('message', { type: 'lanes', paired: true, capacity: 2, livePagePair: true })
    expect(pool.canPairLivePage).toBe(false)
    worker.emit('message', { type: 'lanes', paired: true, capacity: 8, livePagePair: true })
    expect(pool.canPairLivePage).toBe(true)
    const next = [live('first'), live('second')]
    await settle()
    expect(sent().slice(1).map(m => [m.text, m.rank, m.lane, m.livePagePair]))
      .toEqual([['first', 0, true, true], ['second', 0, true, true]])
    answer('second')
    answer('first')
    expect(await Promise.all(next)).toEqual(['first!', 'second!'])
    worker.emit('message', { type: 'lanes', paired: false, capacity: 8, livePagePair: true })
    expect(pool.canPairLivePage).toBe(false)
    worker.emit('message', { type: 'lanes', paired: true, capacity: 8 })
    expect(pool.canPairLivePage).toBe(false)
    await pool.release()
  })

  it('starts a burst together and refills each lane as it empties', async () => {
    const pool = await ready()
    const all = ['a', 'b', 'c', 'd', 'e', 'f'].map(name => pool.sendRequest(text(name), 'translate', plamo))
    await settle()
    expect(sent().map(m => m.text)).toEqual(['a', 'b', 'c', 'd'])
    expect(sent().every(m => m.lane === true)).toBe(true)
    answer('c')
    expect(await all[2]).toBe('c!')
    await settle()
    expect(sent().map(m => m.text)).toEqual(['a', 'b', 'c', 'd', 'e'])
    for (const name of ['a', 'b', 'd', 'e']) answer(name)
    await settle()
    answer('f')
    expect(await Promise.all(all)).toEqual(['a!', 'b!', 'c!', 'd!', 'e!', 'f!'])
    expect(pool.hasPendingRequests).toBe(false)
    await pool.release()
  })

  it('keeps every lane after one text fails, and after the first caller leaves', async () => {
    const pool = await ready()
    const leaving = new AbortController()
    const first = pool.sendRequest(text('first'), 'translate', plamo, leaving.signal).catch(error => error.message)
    const bad = pool.sendRequest(text('bad'), 'translate', plamo).catch(error => error.message)
    const good = pool.sendRequest(text('good'), 'translate', plamo)
    await settle()
    worker.emit('message', { type: 'error', id: sent()[1].id, message: '翻譯服務回傳格式不正確' })
    expect(await bad).toBe('翻譯服務回傳格式不正確')
    leaving.abort()
    worker.emit('message', { type: 'error', id: sent()[0].id, message: 'Translation cancelled' })
    expect(await first).toBe('Translation cancelled')
    const next = ['x', 'y', 'z'].map(name => pool.sendRequest(text(name), 'translate', plamo))
    await settle()
    expect(sent().slice(3).map(m => [m.text, m.lane])).toEqual([['x', true], ['y', true], ['z', true]])
    for (const name of ['good', 'x', 'y', 'z']) answer(name)
    expect(await Promise.all([good, ...next])).toEqual(['good!', 'x!', 'y!', 'z!'])
    await pool.release()
  })

  it('finishes texts alone while the decoder is gone, then uses the new one', async () => {
    const pool = await ready()
    const a = pool.sendRequest(text('a'), 'translate', plamo)
    await settle()
    worker.emit('message', { type: 'lanes', paired: false, capacity: 2 })
    worker.emit('message', { type: 'error', id: sent()[0].id, message: 'PAGE_RETRY_SINGLE' })
    await settle()
    expect(sent()).toHaveLength(2)
    expect(sent()[1]).toMatchObject({ text: 'a' })
    expect(sent()[1]).not.toHaveProperty('lane')
    expect(sent()[1]).not.toHaveProperty('rank')
    worker.emit('message', { type: 'lanes', paired: true, capacity: 8 })
    answer('a')
    expect(await a).toBe('a!')
    expect(pool.room).toBe(8)
    const next = ['b', 'c'].map(name => pool.sendRequest(text(name), 'translate', plamo))
    await settle()
    expect(sent().slice(2).map(m => m.lane)).toEqual([true, true])
    answer('b'); answer('c')
    expect(await Promise.all(next)).toEqual(['b!', 'c!'])
    await pool.release()
  })

  it('keeps queued guests cancellable when a page retry falls back to one sequence', async () => {
    const pool = await ready()
    const page = pool.sendRequest(text('page'), 'translate', plamo)
    await settle()
    worker.emit('message', { type: 'error', id: sent()[0].id, message: 'PAGE_RETRY_SINGLE' })
    await settle()
    const leaving = new AbortController()
    const title = pool.sendRequest(text('title', 1), 'translate', plamo)
    const offscreen = pool.sendRequest(text('offscreen', 1), 'translate', plamo, leaving.signal)
    worker.emit('message', { type: 'lanes', paired: false })
    answer('page')
    expect(await page).toBe('page!')
    await settle()
    expect(sent().map(m => m.text)).toEqual(['page', 'page', 'title'])
    expect(sent()[2]).not.toHaveProperty('lane')
    const cancelled = expect(offscreen).rejects.toThrow('Translation cancelled')
    leaving.abort()
    await cancelled
    expect(worker.messages.some(m => m.type === 'cancel')).toBe(false)

    // A replacement helper may report its lanes before the current serial reply.
    worker.emit('message', { type: 'lanes', paired: true, capacity: 4 })
    const next = pool.sendRequest(text('next', 1), 'translate', plamo)
    await settle()
    expect(sent()).toHaveLength(3)
    const live = pool.sendRequest({ type: 'translate', text: 'caption' }, 'translate', plamo)
    answer('title')
    await settle()
    expect(sent().map(m => m.text)).toEqual(['page', 'page', 'title', 'caption'])
    answer('caption')
    await settle()
    expect(sent()[4]).toMatchObject({ text: 'next', lane: true })
    answer('next')
    expect(await Promise.all([title, live, next])).toEqual(['title!', 'caption!', 'next!'])
    expect(pool.hasPendingRequests).toBe(false)
    await pool.release()
  })

  it('looks at a finished text without taking a lane, a lease or a place in the queue', async () => {
    const pool = await ready()
    const reviews = (): any[] => worker.messages.filter(m => m.type === 'review')
    const all = ['a', 'b', 'c', 'd', 'e'].map(name => pool.sendRequest(text(name), 'translate', plamo))
    await settle()
    const live = new AbortController().signal, leaving = new AbortController()
    const looks = Array.from({ length: 6 }, (_, i) => pool.review({ text: `t${i}` }, plamo, i === 5 ? leaving.signal : live))
    expect(reviews().map(m => m.text)).toEqual(['t0', 't1', 't2', 't3', 't4', 't5'])
    // A review never holds a text back: the four lanes are full of page texts, and the fifth takes the next.
    expect(sent()).toHaveLength(4)
    answer('a')
    await settle()
    expect(sent()).toHaveLength(5)
    leaving.abort()
    expect(await looks[5]).toBe('')
    expect(worker.messages.at(-1)).toMatchObject({ type: 'cancel', id: reviews()[5].id })
    worker.emit('message', { type: 'result', id: reviews()[0].id, text: '更好' })
    worker.emit('message', { type: 'error', id: reviews()[1].id, message: 'no' })
    expect(await Promise.all(looks.slice(0, 2))).toEqual(['更好', ''])
    for (const name of ['b', 'c', 'd', 'e']) answer(name)
    await Promise.all(all)
    // Reviews are still open, but nobody who waits for the engine can tell.
    expect(pool.hasPendingRequests).toBe(false)
    await pool.release()
    expect(await Promise.all(looks.slice(2, 5))).toEqual(['', '', ''])
  })

  it('answers a review with nothing when the parallel decoder or its model is not there', async () => {
    const live = new AbortController().signal
    const pool = new WorkerPool()
    expect(await pool.review({ text: 'a' }, plamo, live)).toBe('')
    expect(mocks.fork).not.toHaveBeenCalled()
    worker.paired = true; worker.capacity = 2
    await pool.acquire(plamo)
    expect(await pool.review({ text: 'a' }, plamo, live)).toBe('')
    worker.emit('message', { type: 'lanes', paired: true, capacity: 8 })
    expect(await pool.review({ text: 'a' }, { modelPath: 'other' }, live)).toBe('')
    expect(worker.messages.some(m => m.type === 'review')).toBe(false)
    vi.useFakeTimers()
    try {
      worker.hold = true
      const slow = pool.review({ text: 'a' }, plamo, live)
      await vi.advanceTimersByTimeAsync(10_000)
      expect(await slow).toBe('')
      // A review that takes too long is forgotten. The process that translates is never stopped for it.
      await vi.advanceTimersByTimeAsync(60_000)
      expect(worker.messages.at(-1)).toMatchObject({ type: 'cancel' })
      expect(pool.isAlive).toBe(true)
    } finally { vi.useRealTimers() }
    await pool.release()
  })

  it('gives the worker to a request that needs it alone before refilling', async () => {
    const pool = await ready(3)
    const page = ['a', 'b', 'c', 'd'].map(name => pool.sendRequest(text(name), 'translate', plamo))
    await settle()
    const caption = pool.sendRequest({ type: 'translate', text: 'caption' }, 'translate', plamo)
    answer('a')
    await settle()
    expect(sent().map(m => m.text)).toEqual(['a', 'b', 'c'])
    answer('b'); answer('c')
    await settle()
    expect(sent().map(m => m.text)).toEqual(['a', 'b', 'c', 'caption'])
    answer('caption')
    expect(await caption).toBe('caption!')
    await settle()
    expect(sent().at(-1)).toMatchObject({ text: 'd', lane: true })
    answer('d')
    expect(await Promise.all(page)).toEqual(['a!', 'b!', 'c!', 'd!'])
    await pool.release()
  })

  it('admits what someone is waiting for into a full group, ahead of the page', async () => {
    const pool = await ready(3)
    const page = ['a', 'b', 'c', 'd'].map(name => pool.sendRequest(text(name), 'translate', plamo))
    await settle()
    const selection = pool.sendRequest(text('selection', 1), 'translate', plamo)
    await settle()
    expect(sent().map(m => m.text)).toEqual(['a', 'b', 'c', 'selection'])
    answer('selection')
    expect(await selection).toBe('selection!')
    for (const name of ['a', 'b', 'c']) answer(name)
    await settle()
    answer('d')
    expect(await Promise.all(page)).toEqual(['a!', 'b!', 'c!', 'd!'])
    await pool.release()
  })

  it('immediately recovers sibling lanes when a cancelled lane forces retirement', async () => {
    vi.useFakeTimers()
    try {
      const pool = await ready()
      const old = worker, kill = vi.spyOn(old, 'kill')
      const leaving = new AbortController()
      const first = pool.sendRequest(text('cancelled'), 'translate', plamo, leaving.signal)
      const rejected = expect(first).rejects.toThrow('cancelled')
      const sibling = pool.sendRequest(text('kept'), 'translate', plamo)
      await vi.advanceTimersByTimeAsync(0)
      expect(sent()).toHaveLength(2)
      const review = pool.review({ text: 'earlier' }, plamo, new AbortController().signal)
      worker = new FakeWorker()
      mocks.fork.mockReturnValue(worker)
      leaving.abort()
      await vi.advanceTimersByTimeAsync(999)
      expect(kill).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      await rejected
      expect(kill).toHaveBeenCalledOnce()
      expect(sent().map(m => m.text)).toEqual(['kept'])
      expect(await sibling).toBe('p')
      expect(await review).toBe('')
      expect(pool.hasPendingRequests).toBe(false)
      expect(pool.references).toBe(1)
      await pool.release()
    } finally { vi.useRealTimers() }
  })

  it('reloads the model and finishes each text once when the worker process is lost', async () => {
    const pool = await ready()
    const texts = ['a', 'b'].map(name => pool.sendRequest(text(name), 'translate', plamo))
    const waiting = ['c', 'd', 'e'].map(name => pool.sendRequest(text(name), 'translate', plamo))
    await settle()
    const lost = worker
    worker = new FakeWorker(); worker.paired = true; worker.capacity = 4
    mocks.fork.mockReturnValue(worker)
    lost.emit('exit', 9)
    expect(await Promise.all([...texts, ...waiting])).toEqual(['p', 'p', 'p', 'p', 'p'])
    expect(sent().map(m => m.text).sort()).toEqual(['a', 'b', 'c', 'd', 'e'])
    await pool.release()
  })
})

it('does not leak references after failed initialization and allows retry', async () => {
  const pool = new WorkerPool()
  worker.failInit = true
  await expect(pool.acquire({ modelPath: 'a' })).rejects.toThrow('load failed')
  expect(pool.references).toBe(0)
  expect(pool.isAlive).toBe(false)
  worker = new FakeWorker(); mocks.fork.mockReturnValue(worker)
  await pool.acquire({ modelPath: 'a' })
  expect(await pool.sendRequest({ type: 'translate' }, 'translate')).toBe('a')
  await pool.release()
})

it('distinguishes configuration changes at the same model path', async () => {
  const pool = new WorkerPool()
  await pool.acquire({ modelPath: 'a', modelType: 'hunyuan-mt' })
  await pool.acquire({ modelPath: 'a', modelType: 'hunyuan-mt-15' })
  expect(worker.messages.filter(m => m.type === 'init')).toHaveLength(2)
  await pool.release(); await pool.release()
})
it('sends cancellation to the active request and keeps the worker usable', async () => {
 const pool=new WorkerPool(),controller=new AbortController()
 await pool.acquire({modelPath:'a'})
 worker.hold=true
 const request=pool.sendRequest({type:'translate'},'translate',{modelPath:'a'},controller.signal)
 const rejected=expect(request).rejects.toThrow('cancelled')
 await vi.waitFor(()=>expect(worker.messages.some(m=>m.type==='translate')).toBe(true))
 controller.abort()
 const cancel=worker.messages.find(m=>m.type==='cancel')!
 expect(cancel.id).toBe(worker.messages.find(m=>m.type==='translate')!.id)
 worker.emit('message',{type:'error',id:cancel.id,message:'cancelled'})
 await rejected
 worker.hold=false
 expect(await pool.sendRequest({type:'translate'},'translate',{modelPath:'a'})).toBe('a')
 await pool.release()
})
it('does not respawn a released engine for a stale queued request', async () => {
 const pool=new WorkerPool()
 await pool.acquire({modelPath:'a'})
 const release=pool.release()
 const stale=pool.sendRequest({type:'translate'},'translate',{modelPath:'a'})
 await expect(stale).rejects.toThrow('released')
 await release
 expect(mocks.fork).toHaveBeenCalledTimes(1)
 expect(pool.isAlive).toBe(false)
})

it('routes provisional text only to its active request and ignores it after abort or completion', async () => {
 const pool=new WorkerPool(),controller=new AbortController(),partial=vi.fn()
 await pool.acquire({modelPath:'a'});worker.hold=true
 const result=pool.sendRequest({type:'translate'},'translate',{modelPath:'a'},controller.signal,partial)
 const cancelled=expect(result).rejects.toThrow('cancelled')
 await vi.waitFor(()=>expect(worker.messages.some(m=>m.type==='translate')).toBe(true))
 const message=worker.messages.find(m=>m.type==='translate')!
 expect(message.streamOutput).toBe(true)
 worker.emit('message',{type:'partial',id:'other',text:'wrong'})
 worker.emit('message',{type:'partial',id:message.id,text:'今天先去'})
 expect(partial).toHaveBeenCalledExactlyOnceWith('今天先去')
 controller.abort()
 worker.emit('message',{type:'partial',id:message.id,text:'cancelled'})
 worker.emit('message',{type:'result',id:message.id,text:'final'})
 await cancelled
 worker.emit('message',{type:'partial',id:message.id,text:'late'})
 expect(partial).toHaveBeenCalledTimes(1)
 await pool.release()
})

it('cancels a timed out inference and keeps the next request blocked until acknowledgement', async () => {
 vi.useFakeTimers()
 try {
  const pool=new WorkerPool()
  await pool.acquire({modelPath:'a'}); worker.hold=true
  const first=pool.sendRequest({type:'translate'},'translate',{modelPath:'a'})
  const failure=expect(first).rejects.toThrow('timed out')
  await vi.advanceTimersByTimeAsync(0)
  const id=worker.messages.find(m=>m.type==='translate')!.id
  const second=pool.sendRequest({type:'translate'},'translate',{modelPath:'a'})
  await vi.advanceTimersByTimeAsync(process.platform === 'win32' ? 60_000 : 30_000)
  expect(worker.messages.some(m=>m.type==='cancel' && m.id===id)).toBe(true)
  expect(worker.messages.filter(m=>m.type==='translate')).toHaveLength(1)
  worker.hold=false
  worker.emit('message',{type:'result',id,text:'late result'})
  await failure
  expect(await second).toBe('a')
  await pool.release()
 } finally {vi.useRealTimers()}
})

it('replaces an unresponsive process after cancellation grace and restores the queued model', async () => {
 vi.useFakeTimers()
 try {
  const pool=new WorkerPool(), controller=new AbortController()
  await pool.acquire({modelPath:'a'})
  const old=worker; old.hold=true
  const kill=vi.spyOn(old,'kill')
  const first=pool.sendRequest({type:'translate'},'translate',{modelPath:'a'},controller.signal)
  const failure=expect(first).rejects.toThrow('cancelled')
  await vi.advanceTimersByTimeAsync(0)
  const oldId=old.messages.find(m=>m.type==='translate')!.id
  const next=pool.sendRequest({type:'translate'},'translate',{modelPath:'b'})
  worker=new FakeWorker();mocks.fork.mockReturnValue(worker)
  controller.abort()
  await vi.advanceTimersByTimeAsync(999)
  expect(mocks.fork).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  await failure
  expect(await next).toBe('b')
  expect(kill).toHaveBeenCalledTimes(1)
  expect(pool.references).toBe(1)
  old.emit('exit',1)
  old.emit('message',{type:'result',id:oldId,text:'obsolete'})
  expect(await pool.sendRequest({type:'translate'},'translate',{modelPath:'b'})).toBe('b')
  await pool.release()
 } finally {vi.useRealTimers()}
})

it('frees queue capacity when obsolete waiting translations are cancelled', async () => {
 const pool=new WorkerPool()
 await pool.acquire({modelPath:'a'});worker.hold=true
 const active=pool.sendRequest({type:'translate'},'translate',{modelPath:'a'})
 await vi.waitFor(()=>expect(worker.messages.some(m=>m.type==='translate')).toBe(true))
 const controllers=Array.from({length:49},()=>new AbortController())
 const obsolete=controllers.map(controller=>pool.sendRequest({type:'translate'},'translate',{modelPath:'a'},controller.signal).catch(error=>error.message))
 await expect(pool.sendRequest({type:'translate'},'translate',{modelPath:'a'})).rejects.toThrow('queue is full')
 controllers.forEach(controller=>controller.abort())
 expect(await Promise.all(obsolete)).toEqual(Array(49).fill('Translation cancelled'))
 const next=pool.sendRequest({type:'translate'},'translate',{modelPath:'a'})
 worker.hold=false
 worker.emit('message',{type:'result',id:worker.messages.find(m=>m.type==='translate')!.id,text:'a'})
 await active
 expect(await next).toBe('a')
 expect(worker.messages.filter(m=>m.type==='translate')).toHaveLength(2)
 await pool.release()
})

/** A worker whose model load never finishes, like a large model still loading. */
class LoadingWorker extends FakeWorker {
  postMessage(message: Record<string, unknown>) {
    if (message.type === 'init') { this.messages.push(message); return }
    super.postMessage(message)
  }
}

it('rejects a model load promptly when the worker is terminated mid-load', async () => {
  const loading = new LoadingWorker(); mocks.fork.mockReturnValue(loading)
  const pool = new WorkerPool()
  const load = pool.acquire({ modelPath: 'large' })
  load.catch(() => {})
  await vi.waitFor(() => expect(loading.messages.some(m => m.type === 'init')).toBe(true))
  const terminated = Date.now()
  pool.terminate('Live captions started')
  await expect(load).rejects.toThrow('Live captions started')
  // No initialization timeout and no graceful-dispose grace period.
  expect(Date.now() - terminated).toBeLessThan(250)
  expect(pool.references).toBe(0)
})

it('rejects a load when the worker exits on its own instead of waiting for the timeout', async () => {
  const loading = new LoadingWorker(); mocks.fork.mockReturnValue(loading)
  const pool = new WorkerPool()
  const load = pool.acquire({ modelPath: 'large' })
  await vi.waitFor(() => expect(loading.messages.some(m => m.type === 'init')).toBe(true))
  loading.emit('exit', 137)
  await expect(load).rejects.toThrow('Worker process exited')
})

it('loads the next model in a fresh worker that a late exit from the terminated one cannot clear', async () => {
  const loading = new LoadingWorker(); mocks.fork.mockReturnValue(loading)
  const pool = new WorkerPool()
  const large = pool.acquire({ modelPath: 'large' })
  large.catch(() => {})
  await vi.waitFor(() => expect(loading.messages.some(m => m.type === 'init')).toBe(true))
  pool.terminate('Live captions started')
  await expect(large).rejects.toThrow()

  worker = new FakeWorker(); mocks.fork.mockReturnValue(worker)
  await pool.acquire({ modelPath: 'small' })
  loading.emit('exit', null)
  expect(pool.loadedModelPath).toBe('small')
  expect(await pool.sendRequest({ type: 'translate' }, 'translate', { modelPath: 'small' })).toBe('small')
  expect(mocks.fork).toHaveBeenCalledTimes(2)
  await pool.release()
})

it('rejects requests waiting on a terminated worker with the termination reason', async () => {
  const pool = new WorkerPool()
  await pool.acquire({ modelPath: 'a' })
  worker.hold = true
  const request = pool.sendRequest({ type: 'translate' }, 'translate', { modelPath: 'a' })
  await vi.waitFor(() => expect(worker.messages.some(m => m.type === 'translate')).toBe(true))
  pool.terminate('Live captions started')
  await expect(request).rejects.toThrow('Live captions started')
  expect(pool.isAlive).toBe(false)
})

it('treats terminate without a running worker as a no-op', () => {
  const pool = new WorkerPool()
  expect(() => pool.terminate('nothing running')).not.toThrow()
  expect(mocks.fork).not.toHaveBeenCalled()
})

it('marks terminated work as retryable, and a request queued behind the load runs once on a fresh worker', async () => {
  const pool = new WorkerPool()
  await pool.acquire({ modelPath: 'small' })
  worker.hold = true
  const inFlight = pool.sendRequest({ type: 'translate' }, 'translate', { modelPath: 'small' })
  inFlight.catch(() => {})
  await vi.waitFor(() => expect(worker.messages.some(m => m.type === 'translate')).toBe(true))
  const queued = pool.sendRequest({ type: 'translate' }, 'translate', { modelPath: 'small' })
  const old = worker
  worker = new FakeWorker(); mocks.fork.mockReturnValue(worker)
  pool.terminate('Live captions started')
  const error = await inFlight.catch(reason => reason)
  expect(error).toBeInstanceOf(WorkerTerminatedError)
  expect(error.retryable).toBe(true)
  expect(await queued).toBe('small')
  expect(old.messages.filter(m => m.type === 'translate')).toHaveLength(1)
  expect(worker.messages.filter(m => m.type === 'translate')).toHaveLength(1)
  await pool.release()
})

/** A worker that never confirms a dispose, like one killed mid-swap. */
class SilentDisposeWorker extends FakeWorker {
  postMessage(message: Record<string, unknown>) {
    if (message.type === 'dispose') { this.messages.push(message); return }
    super.postMessage(message)
  }
}

it('ends a hot swap waiting for dispose as soon as the worker is terminated', async () => {
  const silent = new SilentDisposeWorker(); mocks.fork.mockReturnValue(silent)
  const pool = new WorkerPool()
  await pool.acquire({ modelPath: 'small' })
  const swap = pool.acquire({ modelPath: 'large' })
  swap.catch(() => {})
  await vi.waitFor(() => expect(silent.messages.some(m => m.type === 'dispose')).toBe(true))
  const terminated = Date.now()
  pool.terminate('Live captions started')
  await expect(swap).rejects.toThrow()
  expect(Date.now() - terminated).toBeLessThan(250)
  expect(silent.messages.filter(m => m.type === 'init').map(m => m.modelPath)).toEqual(['small'])
})

it('does not start a load for an acquire whose signal was aborted while it waited', async () => {
  const pool = new WorkerPool()
  await pool.acquire({ modelPath: 'small' })
  worker.hold = true
  const active = pool.sendRequest({ type: 'translate' }, 'translate', { modelPath: 'small' })
  await vi.waitFor(() => expect(worker.messages.some(m => m.type === 'translate')).toBe(true))
  const interruption = new AbortController()
  const waiting = pool.acquire({ modelPath: 'large' }, undefined, interruption.signal)
  interruption.abort(new Error('interrupted'))
  await expect(waiting).rejects.toThrow()
  worker.hold = false
  worker.emit('message', { type: 'result', id: worker.messages.find(m => m.type === 'translate')!.id, text: 'small' })
  expect(await active).toBe('small')
  expect(worker.messages.filter(m => m.type === 'init').map(m => m.modelPath)).toEqual(['small'])
  expect(pool.references).toBe(1)
  await pool.release()
})

it('sends no cancellation and schedules no forced kill for a request already failed by terminate', async () => {
  vi.useFakeTimers()
  try {
    const pool = new WorkerPool(), controller = new AbortController()
    await pool.acquire({ modelPath: 'small' })
    const old = worker; old.hold = true
    const kill = vi.spyOn(old, 'kill')
    const request = pool.sendRequest({ type: 'translate' }, 'translate', { modelPath: 'small' }, controller.signal)
    const failed = expect(request).rejects.toBeInstanceOf(WorkerTerminatedError)
    await vi.advanceTimersByTimeAsync(0)
    pool.terminate('Live captions started')
    controller.abort()
    await failed
    await vi.advanceTimersByTimeAsync(5000)
    expect(old.messages.some(m => m.type === 'cancel')).toBe(false)
    expect(kill).toHaveBeenCalledTimes(1)
  } finally { vi.useRealTimers() }
})

it('shares one speculative load, never swaps an active model and releases the warm lease', async () => {
  const pool = new WorkerPool()
  const a = { modelPath: 'a' }
  await pool.warmIfIdle(a, () => false)
  expect(mocks.fork).not.toHaveBeenCalled()
  await Promise.all([pool.warmIfIdle(a, () => true, 90), pool.acquire(a)])
  await pool.warmIfIdle({ modelPath: 'b' }, () => true)
  expect(worker.model).toBe('a')
  expect(worker.messages.filter(m => m.type === 'init')).toHaveLength(1)
  await vi.waitFor(() => expect(pool.references).toBe(1))
  expect(await pool.sendRequest({ type: 'translate' }, 'translate', a)).toBe('a')
  await pool.release()
  expect(pool.references).toBe(0)
})

describe('resident-only final recovery', () => {
  it('runs only on the loaded model and never acquires, reloads or switches it', async () => {
    const pool = new WorkerPool()
    const options = { modelPath: 'local', modelType: 'plamo-3', kvCacheQuant: true }
    const signal = new AbortController().signal
    const message = { type: 'translate', text: 'Example' }
    expect(pool.idleFor(options)).toBe(false)
    await expect(pool.sendResidentTranslation(message, options, signal)).rejects.toThrow('no longer available')
    expect(mocks.fork).not.toHaveBeenCalled()
    await pool.acquire(options)
    await vi.waitFor(() => expect(pool.idleFor(options)).toBe(true))
    for (const override of [{modelPath:'other'}, {kvCacheQuant:false}, {modelType:'hunyuan-mt-3'}, {draftModelPath:'draft'}]) {
      await expect(pool.sendResidentTranslation(message, {...options,...override}, signal)).rejects.toThrow('no longer available')
    }
    const answer = pool.sendResidentTranslation(message, options, signal)
    expect(pool.idleFor(options)).toBe(false)
    await expect(pool.sendResidentTranslation(message, options, signal)).rejects.toThrow('no longer available')
    expect(await answer).toBe('local')
    expect(pool.references).toBe(1)
    expect(worker.messages.map(item => item.type)).toEqual(['init', 'translate'])
    expect(mocks.fork).toHaveBeenCalledOnce()
    await pool.release()
    expect(pool.idleFor(options)).toBe(false)
  })

  it('does not jump ahead of a swap or re-create a terminated worker', async () => {
    const pool = new WorkerPool()
    const a = {modelPath:'first'}, b = {modelPath:'second'}
    const message = {type:'translate'}, signal = new AbortController().signal
    await pool.acquire(a)
    await vi.waitFor(() => expect(pool.idleFor(a)).toBe(true))
    expect(() => pool.sendResidentTranslation(message, a, AbortSignal.abort())).toThrow()
    const swapping = pool.acquire(b)
    await expect(pool.sendResidentTranslation(message, a, signal)).rejects.toThrow()
    await swapping
    await vi.waitFor(() => expect(pool.idleFor(b)).toBe(true))
    await expect(pool.sendResidentTranslation(message, a, signal)).rejects.toThrow()
    pool.terminate('test')
    await expect(pool.sendResidentTranslation(message, b, signal)).rejects.toThrow()
    expect(worker.messages.filter(item => item.type === 'translate')).toEqual([])
    expect(mocks.fork).toHaveBeenCalledOnce()
  })
})
