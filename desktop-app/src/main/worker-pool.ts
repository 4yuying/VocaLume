/**
 * Shared UtilityProcess pool for slm-worker.
 *
 * Ensures only ONE slm-worker UtilityProcess runs at a time.
 * Multiple engines (SLMTranslator, HunyuanMTTranslator, PLaMo3Translator)
 * and the generate-summary handler all share this single worker.
 *
 * When a different model is needed, the pool sends a dispose+init sequence
 * to hot-swap the loaded model without killing the process.
 */

import { utilityProcess } from 'electron'
import { join } from 'path'
import {
  WORKER_INIT_TIMEOUT_MS,
  WORKER_DISPOSE_GRACE_MS,
  WORKER_MAX_PENDING_REQUESTS,
  WORKER_TRANSLATE_TIMEOUT_MS,
  WORKER_SUMMARIZE_TIMEOUT_MS
} from '../engines/constants'
import { createLogger } from './logger'
import { PagePair, pageLanes } from './page-pair'
import { requestedPageLanes } from './page-metal'
import { SerialTaskQueue } from './serial-task-queue'

const log = createLogger('worker-pool')

/** Messages received from the slm-worker UtilityProcess */
export type WorkerMessage =
  | { type: 'ready'; paired?: boolean; capacity?: number; livePagePair?: boolean }
  /** The parallel decoder stopped, or came back after a restart. */
  | { type: 'lanes'; paired: boolean; capacity?: number; livePagePair?: boolean }
  | { type: 'partial'; id: string; text: string }
  | { type: 'result'; id: string; text: string }
  | { type: 'error'; id?: string; message: string }
  | { type: 'disposed' }

export interface PendingRequest {
  onPartial?: (text: string) => void
  resolve: (text: string) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export interface WorkerInitOptions {
  modelPath: string
  kvCacheQuant?: boolean
  modelType?: string
  draftModelPath?: string
}

/** Work stopped by `WorkerPool.terminate`. The request itself was valid, so a
 * caller may repeat it once the process it ran in has been replaced. */
export class WorkerTerminatedError extends Error {
  readonly retryable = true
  constructor(reason: string) {
    super(reason)
    this.name = 'WorkerTerminatedError'
  }
}

/** Timeout value by request type */
export type RequestType = 'translate' | 'translate-incremental' | 'translate-ssbd' | 'translate-simulmt' | 'summarize' | 'ger-correct'

const TIMEOUT_BY_TYPE: Record<RequestType, number> = {
  'translate': process.platform === 'win32' ? 60_000 : WORKER_TRANSLATE_TIMEOUT_MS,
  'translate-incremental': WORKER_TRANSLATE_TIMEOUT_MS,
  'translate-ssbd': WORKER_TRANSLATE_TIMEOUT_MS,
  'translate-simulmt': WORKER_TRANSLATE_TIMEOUT_MS,
  'summarize': WORKER_SUMMARIZE_TIMEOUT_MS,
  'ger-correct': WORKER_TRANSLATE_TIMEOUT_MS
}

type LaneTask = { group: string; options: WorkerInitOptions; guest: boolean; start: () => Promise<void>; fail: (error: unknown) => void }
const LOST_DECODER = new Set(['PAGE_RETRY_SINGLE', 'Worker process exited'])
/** Longer than the worker's own limit. A page that keeps the decoder busy only means there is no answer. */
const REVIEW_TIMEOUT_MS = 10_000
const optionsKey = (options: WorkerInitOptions): string =>
  JSON.stringify([options.modelPath, options.modelType ?? '', options.kvCacheQuant ?? false, options.draftModelPath ?? ''])
/** A group outlives the request that opened it, so no single caller may close it by leaving. */
const OPEN = new AbortController().signal

/**
 * Singleton pool managing a single slm-worker UtilityProcess.
 * Reference-counted: the process stays alive while any engine holds a reference.
 */
export class WorkerPool {
  private worker: Electron.UtilityProcess | null = null
  private pending = new Map<string, PendingRequest>()
  private nextId = 0
  private refCount = 0
  private currentModelPath: string | null = null
  private initPromise: Promise<void> | null = null
  private onProgress?: (message: string) => void
  /** Mutex to serialize initModel/disposeModel operations */
  private opLock: Promise<void> = Promise.resolve()
  private requestQueue = new SerialTaskQueue()
  private queuedRequests = 0
  private pages = new PagePair()
  private pairReady = false
  private livePairReady = false
  private lanes = 2
  /** Texts for the parallel decoder that no open group has admitted yet. */
  private laneTasks: LaneTask[] = []
  private laneLease = false
  /** Requests that need the worker to themselves. A group stops refilling for them. */
  private serialRequests = 0
  private currentOptionsKey: string | null = null
  /** Rejects the model load in progress, if any. A load waits for a `ready`
   * message, so without this a worker that dies mid-load would hold the request
   * queue until the initialization timeout. */
  private abortInit: ((error: Error) => void) | null = null
  /** Ends a graceful model dispose early. A terminated process never answers
   * it, and a hot swap must not spend the grace period waiting. */
  private abortDispose: (() => void) | null = null

  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    return this.requestQueue.run(operation)
  }

  private async ensureModel(options: WorkerInitOptions): Promise<void> {
    const key = optionsKey(options)
    if (this.worker && this.currentOptionsKey === key) return
    this.currentOptionsKey = null
    if (this.worker) await this.hotSwapModel(options)
    else await this.spawnAndInit(options)
    this.currentOptionsKey = key
  }

  /** Short, bounded lease for a panel the user just opened. Recheck
   * ownership inside the queue so an optional load never swaps a model. */
  async warmIfIdle(options: WorkerInitOptions, eligible: () => boolean, leaseMs = 60_000): Promise<void> {
    await this.exclusive(async () => {
      if (this.worker || this.refCount || !eligible()) return
      try {
        await this.ensureModel(options)
        this.refCount++
      } catch (error) {
        await this.killWorker()
        throw error
      }
      const timer = setTimeout(() => { void this.release().catch(() => {}) }, leaseMs)
      timer.unref?.()
    })
  }

  /**
   * Acquire a reference to the shared worker, initializing it with the given model.
   * If the worker is already running with a different model, it will hot-swap.
   * An acquire whose `signal` aborts while it waits leaves the queue without
   * starting its load; once started, `terminate` is what stops it.
   */
  async acquire(options: WorkerInitOptions, onProgress?: (message: string) => void, signal?: AbortSignal): Promise<void> {
    return this.requestQueue.run(async () => {
      this.onProgress = onProgress
      try {
        await this.ensureModel(options)
        this.refCount++
      } catch (error) {
        this.currentOptionsKey = null
        if (this.refCount === 0) await this.killWorker()
        throw error
      }
    }, signal)
  }

  /**
   * Release a reference. When refCount reaches 0, the worker is killed.
   */
  async release(): Promise<void> {
    return this.exclusive(async () => {
      this.refCount = Math.max(0, this.refCount - 1)
      if (this.refCount === 0) await this.killWorker()
    })
  }

  /**
   * Send a message to the worker and return a promise for the result.
   */
  sendRequest(message: Record<string, unknown>, type: RequestType, options?: WorkerInitOptions, signal?: AbortSignal, onPartial?: (text: string) => void): Promise<string> {
    if (this.queuedRequests >= WORKER_MAX_PENDING_REQUESTS) {
      return Promise.reject(new Error('Translation queue is full; please retry'))
    }
    this.queuedRequests++
    const { webGroup, pageHeading: _pageHeading, rank, livePagePair, ...single } = message
    const alone = (): Promise<string> => {
      this.serialRequests++
      this.pages.stop()
      return this.requestQueue.run(async () => {
        if (signal?.aborted) throw new Error('Translation cancelled')
        if (this.refCount === 0) throw new Error('Translation engine was released')
        if (options) await this.ensureModel(options)
        if (signal?.aborted) throw new Error('Translation cancelled')
        // A failed helper or a different model must use the ordinary serial path,
        // even if this page was submitted before the engine changed.
        return this.dispatchRequest(single, type, signal, onPartial)
      }, signal).finally(() => { this.serialRequests--; this.leaseLanes() })
    }
    // Sequences are independent: texts from different pages, a selection and a chat line may share
    // the decoder. Only the loaded model and its options have to match.
    const lane = this.pairReady && (!livePagePair || this.canPairLivePage) && options?.modelType === 'plamo-3' && message.type === 'translate' &&
      (typeof webGroup === 'string' || typeof rank === 'number')
    const result = lane
      ? this.sendLane(options, typeof rank === 'number' && rank > 0, async () => {
        signal?.throwIfAborted()
        if (!this.refCount) throw new Error('Translation engine was released')
        // If the worker was replaced while waiting, reacquire the serial
        // queue for each ID. Never send two serial messages as a lane group.
        if (livePagePair && !this.canPairLivePage) throw new Error('PAGE_RETRY_SINGLE')
        return this.dispatchRequest(this.pairReady ? { ...message, lane: true } : single, type, signal, onPartial)
      }, signal).catch(error => {
        // The parallel decoder or its process is gone, not the text. Finish it once on the ordinary path.
        if (signal?.aborted || !(error instanceof Error) || !LOST_DECODER.has(error.message)) throw error
        return alone()
      })
      : alone()
    return result.finally(() => { this.queuedRequests-- })
  }

  private sendLane(options: WorkerInitOptions, guest: boolean, send: () => Promise<string>, signal?: AbortSignal): Promise<string> {
    const group = JSON.stringify(options)
    const joined = this.serialRequests || !this.worker ? undefined : this.pages.join(group, send, guest)
    if (joined) return joined
    return new Promise<string>((resolve, reject) => {
      const cancel = (): void => {
        const index = this.laneTasks.indexOf(task)
        if (index < 0) return // Already admitted: the running request owns its cancellation.
        this.laneTasks.splice(index, 1)
        reject(new Error('Translation cancelled'))
      }
      const task: LaneTask = { group, options, guest, fail: reject, start: () => {
        signal?.removeEventListener('abort', cancel)
        // Resolve each caller as soon as its own text completes. The model
        // lease is held until the last text of the group has finished.
        return send().then(resolve, reject)
      } }
      if (signal?.aborted) { reject(new Error('Translation cancelled')); return }
      signal?.addEventListener('abort', cancel, { once: true })
      this.laneTasks.push(task)
      this.leaseLanes()
    })
  }

  /** Someone waiting for one text goes before the rest of a page. */
  private takeLane(group?: string, full = false): LaneTask | undefined {
    // A lost process ends the group. The next lease loads the model again.
    if (this.serialRequests || (group !== undefined && !this.worker)) return
    const guest = this.laneTasks.findIndex(task => task.guest)
    const index = guest >= 0 ? guest : full ? -1 : 0
    const next = this.laneTasks[index]
    if (!next || (group !== undefined && next.group !== group)) return
    return this.laneTasks.splice(index, 1)[0]
  }

  /** Take the model once for every waiting lane text, and hold it while the group refills. */
  private leaseLanes(): void {
    if (this.laneLease || this.serialRequests || !this.laneTasks.length) return
    this.laneLease = true
    void this.requestQueue.run(async () => {
      const first = this.takeLane()
      if (!first) return
      try {
        if (!this.refCount) throw new Error('Translation engine was released')
        await this.ensureModel(first.options)
      } catch (error) { first.fail(error); return }
      // A queued page can outlive its parallel decoder. A one-slot PagePair
      // still admits guests, but the serial worker can only cancel its active ID.
      if (!this.pairReady) return first.start()
      await this.pages.own(first.group, OPEN, first.start, () => this.room,
        full => this.takeLane(first.group, full)?.start)
    }).finally(() => { this.laneLease = false; this.leaseLanes() })
  }

  /** Ask the loaded model to look at a finished page text once more. This takes no lane, no lease and no
   * place in a queue, loads nothing and never fails: without an answer the reader keeps the text. */
  review(message: Record<string, unknown>, options: WorkerInitOptions, signal: AbortSignal): Promise<string> {
    const worker = this.worker
    if (!worker || !this.pairReady || this.lanes <= 2 || signal.aborted || this.currentOptionsKey !== optionsKey(options)) return Promise.resolve('')
    const id = String(this.nextId++)
    return new Promise(resolve => {
      const finish = (text: string): void => {
        clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
        this.pending.delete(id)
        resolve(text)
      }
      const cancel = (): void => {
        finish('')
        try { worker.postMessage({ type: 'cancel', id }) } catch { /* It exited. */ }
      }
      const timer = setTimeout(cancel, REVIEW_TIMEOUT_MS)
      this.pending.set(id, { resolve: finish, reject: () => finish(''), timer })
      signal.addEventListener('abort', cancel, { once: true })
      try { worker.postMessage({ ...message, type: 'review', id }) } catch { finish('') }
    })
  }

  private dispatchRequest(message: Record<string, unknown>, type: RequestType, signal?: AbortSignal, onPartial?: (text: string) => void): Promise<string> {
    if (!this.worker) {
      return Promise.reject(new Error('[worker-pool] Worker not initialized'))
    }

    const id = String(this.nextId++)
    const timeout = TIMEOUT_BY_TYPE[type]
    const sendTime = performance.now()

    const worker = this.worker
    let cancellation: Error | undefined
    let recoveryTimer: ReturnType<typeof setTimeout> | undefined
    let cancel: () => void = () => {}
    return new Promise<string>((resolve, reject) => {
      const fail = (error: Error): void => {
        clearTimeout(timer)
        clearTimeout(recoveryTimer)
        this.pending.delete(id)
        reject(cancellation ?? error)
      }
      const stop = (error: Error): void => {
        // A request already settled, for example by terminate, has nothing to cancel.
        if (cancellation || !this.pending.has(id)) return
        cancellation = error
        clearTimeout(timer)
        // Keep ownership until the worker acknowledges cancellation. If native
        // inference is stuck, retire that process before admitting the next job.
        recoveryTimer = setTimeout(() => {
          fail(error)
          this.retireWorker(worker)
        }, WORKER_DISPOSE_GRACE_MS)
        try { worker.postMessage({ type: 'cancel', id }) }
        catch { fail(error); this.retireWorker(worker) }
      }
      cancel = () => stop(new Error('Translation cancelled'))
      const timer = setTimeout(() => stop(new Error(`Worker request timed out (${type})`)), timeout)
      this.pending.set(id, {
        onPartial: text => { if (!cancellation && !signal?.aborted) onPartial?.(text) },
        resolve: (value: string) => {
          clearTimeout(timer)
          clearTimeout(recoveryTimer)
          if (cancellation) { reject(cancellation); return }
          const roundTripMs = performance.now() - sendTime
          if (roundTripMs > 2000) log.info(`Request ${id} round-trip: ${roundTripMs.toFixed(0)}ms (${type})`)
          resolve(value)
        },
        reject: fail,
        timer
      })
      signal?.addEventListener('abort', cancel, { once: true })
      try {
        worker.postMessage({ ...message, id, ...(onPartial && { streamOutput: true }) })
        if (signal?.aborted) cancel()
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)))
        this.retireWorker(worker)
      }
    }).finally(() => signal?.removeEventListener('abort', cancel))
  }

  /** References survive a failed process so each queued caller can restore its model. */
  private retireWorker(worker: Electron.UtilityProcess): void {
    worker.removeAllListeners()
    // UtilityProcess.kill uses SIGTERM on POSIX; a frozen native process cannot
    // handle it. The cooperative grace already expired, so kill only this owned
    // child forcibly and let Chromium reap it.
    const pid = worker.pid
    if (pid) {
      try { process.kill(pid, 'SIGKILL') } catch { /* Already exited. */ }
    }
    try { worker.kill() } catch { /* Already exited. */ }
    // Removing the listeners above suppresses the usual exit notification.
    this.workerExited(worker)
  }

  private workerExited(worker: Electron.UtilityProcess): void {
    if (this.worker !== worker) return
    this.worker = null
    this.currentOptionsKey = null
    this.currentModelPath = null
    this.initPromise = null
    this.abortInit?.(new Error('Worker process exited'))
    // Still-live lanes can recover once. Cancelled ones keep their own reason.
    for (const [id, req] of this.pending) {
      clearTimeout(req.timer)
      req.reject(new Error('Worker process exited'))
      this.pending.delete(id)
    }
  }

  /**
   * Send a fire-and-forget message to the worker (no response expected).
   * Used for commands like 'simulmt-reset' that don't return a result.
   */
  sendFireAndForget(message: Record<string, unknown>, modelPath?: string): void {
    void this.exclusive(async () => {
      if (!modelPath || this.currentModelPath === modelPath) this.worker?.postMessage(message)
    }).catch(error => log.error('Worker command failed', error))
  }

  /** Texts that may decode together. Before the model is loaded, what this machine should offer. */
  get room(): number {
    return !this.currentModelPath ? requestedPageLanes() : this.pairReady ? this.lanes : 1
  }

  /** A loaded wide decoder and a worker that can exclude live reads from review. */
  get canPairLivePage(): boolean {
    return this.currentModelPath !== null && this.worker !== null && this.livePairReady
  }

  /** Check if the worker is alive and initialized */
  get isAlive(): boolean {
    return this.worker !== null
  }

  /**
   * Stop the worker now, abandoning a model load or generation in progress.
   * Unlike release, this does not wait for a graceful dispose: it exists so live
   * captions never wait for a large model they did not ask for. Pending requests
   * and any in-flight load reject, and the next request spawns a fresh process.
   */
  terminate(reason: string): void {
    const worker = this.worker
    if (!worker) return
    log.warn(`Terminating worker: ${reason}`)
    // Forget the process before it exits. A failed acquire would otherwise try a
    // graceful dispose and wait out the grace period for a reply that a killed
    // process never sends, and that wait is exactly what captions must not see.
    this.worker = null
    this.currentOptionsKey = null
    this.currentModelPath = null
    this.initPromise = null
    const error = new WorkerTerminatedError(reason)
    this.abortInit?.(error)
    this.abortDispose?.()
    for (const [id, req] of this.pending) {
      clearTimeout(req.timer)
      req.reject(error)
      this.pending.delete(id)
    }
    worker.kill()
  }

  /** Both the model and its inference settings have to match. No load, swap or wait. */
  idleFor(options: WorkerInitOptions): boolean {
    return this.worker !== null && this.refCount > 0 && this.currentModelPath === options.modelPath &&
      this.currentOptionsKey === optionsKey(options) && !this.abortInit && !this.abortDispose &&
      !this.queuedRequests && !this.pending.size && !this.laneTasks.length && !this.laneLease &&
      !this.serialRequests && this.requestQueue.idle
  }

  sendResidentTranslation(message: Record<string, unknown>, options: WorkerInitOptions, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted()
    if (!this.idleFor(options)) return Promise.reject(new Error('Local retry no longer available'))
    // An idle SerialTaskQueue enters the job synchronously. Omitting options
    // disables both ensureModel and lane recovery, including after a worker exit.
    return this.sendRequest(message, 'translate', undefined, signal)
  }

  /** The model currently loaded in the worker */
  get loadedModelPath(): string | null {
    return this.currentModelPath
  }

  /** Includes queued and active requests, excluding the caller's settled request. */
  get hasPendingRequests(): boolean {
    return this.queuedRequests > 0
  }

  /** Current number of active references */
  get references(): number {
    return this.refCount
  }

  // ---------------------------------------------------------------------------
  // Internal
  // ---------------------------------------------------------------------------

  private async spawnAndInit(options: WorkerInitOptions): Promise<void> {
    const workerPath = join(__dirname, 'slm-worker.js')
    const timing = process.env.VOCALUME_CAPTION_TIMING === '1'
    if (timing) log.info('Model phase fork')
    const worker = utilityProcess.fork(workerPath)
    if (timing) worker.once('spawn', () => log.info('Model phase spawned'))
    this.worker = worker

    worker.on('exit', (code) => {
      log.info(`Worker exited with code ${code}`)
      // A terminated worker exits after it was already forgotten, possibly after
      // a replacement started. Its exit must not clear the replacement's state.
      this.workerExited(worker)
    })

    await this.initModel(options)
    this.registerMessageHandler()
  }

  private async hotSwapModel(options: WorkerInitOptions): Promise<void> {
    // Send dispose to unload current model (but keep process alive)
    await this.disposeModel()
    // Re-init with new model
    await this.initModel(options)
    // Re-register the persistent message handler (initModel clears all listeners)
    this.registerMessageHandler()
  }

  private initModel(options: WorkerInitOptions): Promise<void> {
    const op = this.opLock.then(
      () =>
        new Promise<void>((resolve, reject) => {
          if (!this.worker) {
            reject(new Error('Worker process exited'))
            return
          }
          let settled = false

          const cleanup = (): void => {
            this.worker?.removeListener('message', initHandler)
            if (this.abortInit === fail) this.abortInit = null
          }

          const timeout = setTimeout(() => {
            if (settled) return
            settled = true
            cleanup()
            reject(new Error('Worker initialization timed out'))
          }, WORKER_INIT_TIMEOUT_MS)

          const fail = (error: Error): void => {
            if (settled) return
            settled = true
            clearTimeout(timeout)
            cleanup()
            reject(error)
          }
          this.abortInit = fail

          const initHandler = (msg: WorkerMessage): void => {
            if (settled || !this.worker) return

            if (msg.type === 'ready') {
              settled = true
              clearTimeout(timeout)
              cleanup()
              this.currentModelPath = options.modelPath
              this.setLanes(msg)
              resolve()
            } else if (msg.type === 'error') {
              settled = true
              clearTimeout(timeout)
              cleanup()
              reject(new Error(msg.message))
            }
          }

          // Remove stale one-off listeners before attaching new handler
          this.worker?.removeAllListeners('message')
          this.worker!.on('message', initHandler)
          if (process.env.VOCALUME_CAPTION_TIMING === '1') log.info('Model phase post-init')
          this.worker!.postMessage({
            type: 'init',
            modelPath: options.modelPath,
            kvCacheQuant: options.kvCacheQuant,
            modelType: options.modelType,
            ...(options.draftModelPath && { draftModelPath: options.draftModelPath })
          })
        })
    )
    // Chain the lock so subsequent ops wait, but don't propagate rejections to the chain
    this.opLock = op.catch(() => {})
    return op
  }

  private disposeModel(): Promise<void> {
    const op = this.opLock.then(
      () =>
        new Promise<void>((resolve) => {
          if (!this.worker) {
            resolve()
            return
          }

          let settled = false

          const cleanup = (): void => {
            this.worker?.removeListener('message', disposeHandler)
            if (this.abortDispose === finish) this.abortDispose = null
          }

          const finish = (): void => {
            if (settled) return
            settled = true
            clearTimeout(timeout)
            cleanup()
            resolve()
          }
          const timeout = setTimeout(finish, WORKER_DISPOSE_GRACE_MS)
          this.abortDispose = finish

          const disposeHandler = (msg: WorkerMessage): void => {
            if (settled) return
            if (msg.type === 'disposed') {
              settled = true
              clearTimeout(timeout)
              cleanup()
              this.currentOptionsKey = null
      this.currentModelPath = null
              resolve()
            }
          }

          // Remove stale one-off listeners before attaching new handler
          this.worker.removeAllListeners('message')
          this.worker.on('message', disposeHandler)
          this.worker.postMessage({ type: 'dispose' })
        })
    )
    // Chain the lock so subsequent ops wait
    this.opLock = op.catch(() => {})
    return op
  }

  /** One rejected translation says nothing about the decoder. Only the worker reports that its
   * parallel helper is gone, and reports it again once a new one is ready. */
  private setLanes(state: { paired?: boolean; capacity?: number; livePagePair?: boolean }): void {
    this.pairReady = state.paired === true
    this.lanes = this.pairReady ? pageLanes(state.capacity) : 2
    this.livePairReady = this.lanes > 2 && state.livePagePair === true
    if (!this.pairReady) this.pages.stop()
  }

  private registerMessageHandler(): void {
    if (!this.worker) return

    // Clear leftover listeners to prevent duplicates
    this.worker.removeAllListeners('message')
    this.worker.on('message', (msg: WorkerMessage) => {
      if (msg.type === 'partial' && msg.id) {
        this.pending.get(msg.id)?.onPartial?.(msg.text)
        return
      }
      if (msg.type === 'result' && msg.id) {
        const req = this.pending.get(msg.id)
        if (req) {
          clearTimeout(req.timer)
          this.pending.delete(msg.id)
          req.resolve(msg.text)
        }
        return
      }
      if (msg.type === 'lanes') { this.setLanes(msg); return }
      if (msg.type === 'error' && msg.id) {
        const req = this.pending.get(msg.id)
        if (req) {
          clearTimeout(req.timer)
          this.pending.delete(msg.id)
          req.reject(new Error(msg.message))
        }
        return
      }
      if (msg.type === 'error') {
        log.error('Worker error:', msg.message)
      }
    })
  }

  private async killWorker(): Promise<void> {
    if (!this.worker) return

    this.worker.removeAllListeners()

    try {
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(resolve, WORKER_DISPOSE_GRACE_MS)
        this.worker!.once('message', (msg: WorkerMessage) => {
          if (msg.type === 'disposed') {
            clearTimeout(timeout)
            resolve()
          }
        })
        this.worker!.postMessage({ type: 'dispose' })
      })
    } catch {
      // Ignore errors during disposal
    }

    try {
      this.worker.kill()
    } catch {
      // Already exited
    }

    this.worker = null
    this.currentOptionsKey = null
    this.currentModelPath = null
    this.initPromise = null

    // Reject all pending requests
    for (const [, req] of this.pending) {
      clearTimeout(req.timer)
      req.reject(new Error('Worker pool disposed'))
    }
    this.pending.clear()
  }
}

/** Singleton shared worker pool */
export const workerPool = new WorkerPool()
