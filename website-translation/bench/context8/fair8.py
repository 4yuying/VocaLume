"""Pull queued requests into a running page only after its serial lease has begun."""
from experiment import *
from uibridge import original
base='desktop-app/src/main/'
def fair(files):
 name=base+'companion-scheduler.ts'
 scheduler=original(name)
 scheduler="""type LocalTask = (preempt: AbortSignal, joined?: boolean) => Promise<void>

"""+scheduler
 scheduler=replace(scheduler,'  private normal: Array<(preempt: AbortSignal) => Promise<void>> = []',"""  private normal: LocalTask[] = []
  private readonly pageKeys = new WeakMap<LocalTask, string>()""")
 scheduler=replace(scheduler,'operation: (preempt: AbortSignal) => Promise<T>, promoteSignal?: AbortSignal, interactive = false, cancelSignal?: AbortSignal)',
                    'operation: (preempt: AbortSignal, joined?: boolean) => Promise<T>, promoteSignal?: AbortSignal, interactive = false, cancelSignal?: AbortSignal, pageKey?: string)')
 scheduler=replace(scheduler,'const task = async (preempt: AbortSignal): Promise<void> => {','const task = async (preempt: AbortSignal, joined = false): Promise<void> => {')
 scheduler=replace(scheduler,'resolve(await operation(preempt))','resolve(joined ? await operation(preempt, true) : await operation(preempt))')
 scheduler=replace(scheduler,'      ;(audioPriority ? this.high',"""      if (pageKey && !audioPriority && !interactive) this.pageKeys.set(task, pageKey)
      ;(audioPriority ? this.high""")
 scheduler=replace(scheduler,'  /** Ask the active page-text',"""  // Requests read from one native message burst may be queued before
  // the first one has acquired the model. Admit only the matching FIFO
  // head under its existing lease. Never skip a different or promoted task.
  takePage(key: string): ((signal: AbortSignal) => Promise<void>) | undefined {
    const next = this.normal[0]
    if (!next || !this.activeTask || this.high.length || this.interactive.length ||
        !this.activePreemption || this.activePreemption.signal.aborted ||
        this.pageKeys.get(this.activeTask) !== key || this.pageKeys.get(next) !== key) return
    this.normal.shift()
    return signal => next(signal, true)
  }

  /** Ask the active page-text""")
 files[name]=scheduler
 name=base+'page-pair.ts'
 pair=files[name]
 pair="""type TakePageTask = () => ((signal: AbortSignal) => Promise<void>) | undefined

"""+pair
 pair=replace(pair,'    open: boolean','    open: boolean\n    take?: TakePageTask')
 pair=replace(pair,'  join<T>(','''  // Fill only vacant lanes. Every borrowed operation keeps its own
  // promise, cancellation signal and final reply. Do not wait for a batch.
  pull(key: string): void {
    const slot = this.current
    if (!slot?.open) return
    if (slot.key !== key || slot.signal.aborted) { this.stop(); return }
    while (slot.running.size < slot.capacity) {
      const task = slot.take?.()
      if (!task) return
      this.join(key, task)
    }
  }

  join<T>(''')
 pair=replace(pair,'.finally(() => slot.running.delete(settled))','''.finally(() => {
      slot.running.delete(settled)
      if (this.current === slot) this.pull(key)
    })''')
 pair=replace(pair,'capacity: 2 | 3 | 4 = 2): Promise<T>', 'capacity: 2 | 3 | 4 = 2, take?: TakePageTask): Promise<T>')
 pair=replace(pair,'new Set<Promise<void>>(), open: true','new Set<Promise<void>>(), open: true, take')
 pair=replace(pair,'      return await lead','      this.pull(key)\n      return await lead')
 files[name]=pair
 name=base+'extension-companion.ts'
 main=files[name]
 main=replace(main,'pages.own(webGroup, signal, operate, totalmem() >= 16 * 1024 ** 3 ? 4 : 2)',"""pages.own(webGroup, signal, operate,
                  totalmem() >= 16 * 1024 ** 3 ? 4 : 2, () => queue.takePage(webGroup))""")
 main=replace(main,"""          const sibling = webGroup && !retried ? pages.join(webGroup, signal => run(signal, true)) : undefined
          void (sibling ?? queue.run(audioPriority, run, read?.promote.signal, interactive, turn)).then(retryRead => {""","""          const admission = webGroup && !retried ? webGroup : undefined
          const queued = queue.run(audioPriority, run, read?.promote.signal, interactive, turn, admission)
          if (admission) pages.pull(admission)
          void queued.then(retryRead => {""")
 files[name]=main
 name=base+'page-pair.test.ts'
 files[name]=original(name).replace("import { PagePair }", "import { CompanionScheduler } from './companion-scheduler'\nimport { PagePair }",1).rstrip()+'\n\n'+(N/'fair-tests.inc').read_text()
 return files
