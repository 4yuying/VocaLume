"""Bounded English decoder window. An old helper always reports two slots."""
from variants import change

def edit(name,s,other):
 n=int(other[-1])
 assert n in (3,4)
 if name=='page-pair.ts':
  s=change(s,'both in-flight jobs','all in-flight jobs')
  s=change(s,'    open: boolean','    capacity: 2 | 3 | 4\n    open: boolean')
  s=change(s,'slot.running.size >= 2','slot.running.size >= slot.capacity')
  s=change(s,'operation: (signal: AbortSignal) => Promise<T>): Promise<T>', 'operation: (signal: AbortSignal) => Promise<T>, capacity: 2 | 3 | 4 = 2): Promise<T>')
  s=change(s,'const slot = { key, signal, running:', 'const slot = { key, signal, capacity, running:')
 if name=='extension-companion.ts':
  s=change(s,'pages.own(webGroup, signal, operate)',f"pages.own(webGroup, signal, operate, from === 'en' && totalmem() >= 16 * 1024 ** 3 ? {n} : 2)")
 if name=='page-metal.ts':
  s=change(s,'  steps = 0', '  capacity: 2 | 3 | 4 = 2\n  steps = 0')
  s=change(s,"      const [id, message, steps, paired] = line.split(' ')", """      const [id, message, steps, paired, width] = line.split(' ')
      // The original helper sends only "ready". Never admit extra jobs without confirmation.
      if (id === 'ready' && message === 'ready' && this.jobs.has(0) && (width === '3' || width === '4')) {
        this.capacity = width === '3' ? 3 : 4
      }""")
  s=change(s,'new PageMetal(spawn(bin, [model, lib, kv]))',"""new PageMetal(spawn(bin, [model, lib, kv], {
      env: { ...process.env, VL_PAGE_LANES: totalmem() >= 16 * 1024 ** 3 ? '%d' : '2' }
    }))"""%n)
  s=change(s,'this.jobs.size >= 2','this.jobs.size >= this.capacity')
 if name=='slm-worker.ts':
  s=change(s,'paired: direct instanceof PageMetal }','paired: direct instanceof PageMetal, capacity: direct instanceof PageMetal ? direct.capacity : 2 }')
  s=change(s,'pageJobs.size < 2','pageJobs.size < (msg.from === \'en\' ? direct.capacity : 2)')
 if name=='worker-pool.ts':
  s=change(s,"type: 'ready'; paired?: boolean","type: 'ready'; paired?: boolean; capacity?: 2 | 3 | 4")
  s=change(s,'  private pairReady = false','  private pairReady = false\n  private pageCapacity: 2 | 3 | 4 = 2')
  s=change(s,'              this.pairReady = msg.paired === true',"""              this.pairReady = msg.paired === true
              this.pageCapacity = msg.capacity === 3 || msg.capacity === 4 ? msg.capacity : 2""")
  s=change(s,"() => send().then(resolve, reject))","() => send().then(resolve, reject), message.from === 'en' ? this.pageCapacity : 2)")
 return s
def web(c,n):
 assert n in (3,4)
 c=change(c,'const schedule = (run, priority = false, owner, size = 120)', 'const schedule = (run, priority = false, owner, size = 120, wide = false)')
 c=change(c,'const job = {run, resolve, reject, owner, cost:', 'const job = {run, resolve, reject, owner, wide, cost:')
 c=change(c,'      }, priority, owner, part.length)))',"""      }, priority, owner, part.length,
        !priority && direction === 'en-zh' && settings.desktop && page.mode === 'bilingual' &&
        owner?.matches('main > article > p, main > article > h1') && parts.length === 1 &&
        part.length >= 10 && part.length <= 420 && !glossary.length && !settings.glossary.length)))""")
 c=change(c,'    while ((running < 4 && urgent.length) || (running < 2 && queue.length)) {',"""    // Only already-queued English paragraphs may fill the extra slots. No coalescing delay.
    const available = () => page.lead && page.blocks.size >= 8 && queue[0]?.wide &&
      queue[0].initial && !jumped && !urgent.length ? %d : 2;
    while ((running < %d && urgent.length) || (running < available() && queue.length)) {"""%(n,max(4,n+1)))
 return c

def cpp(s,n):
 from wide import lanes
 s=lanes(s,n)
 s=change(s,f'    static constexpr int lanes={n};\n    Lane stream[lanes];',f'    const int lanes;\n    Lane stream[{n}];')
 s=change(s,f'cp.n_ctx={2048*n};cp.n_seq_max={n};',f'''const char *requested=std::getenv("VL_PAGE_LANES");
        const int lanes=requested && std::string(requested)=="{n}" ? {n} : 2;
        cp.n_ctx=2048*lanes;cp.n_seq_max=lanes;''')
 s=change(s,f'llama_n_ctx(ctx)<{2048*n}','llama_n_ctx(ctx)<cp.n_ctx')
 s=change(s,'PageDecoder trial{ctx,v,tag[0],bos[0]};','PageDecoder trial{ctx,v,tag[0],bos[0],lanes};')
 s=change(s,'            std::cout<<"ready"<<std::endl;', '''            if(lanes>2)std::cout<<"ready ready 0 0 "<<lanes<<std::endl;
            else std::cout<<"ready"<<std::endl;''')
 return s
