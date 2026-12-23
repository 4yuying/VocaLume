from window7 import *
def burst(limit=4,drain=False,unblock=True,short=True,small=False):
 c=window(size=limit,widePage=True,short=short,refill=True,solo=True)
 if unblock:
  # This check only admits independent jobs. Do not broaden T.articleHeading.
  c=replace(c,"owner?.matches(':is(main > article,body > article,main > article > section,body > article > section) > p') && previous?.matches('p')","owner?.matches('article > p, article > section > p') && previous?.matches('p')")
 if drain:
  c=replace(c,'let running = 0, burst = 0,','let running = 0, single = 0, burst = 0,')
  start=c.index('    const available = () =>')
  end=c.index('    while ((running <',start)
  c=c[:start]+'''    const inArticle = () => page.blocks.size >= 8 && queue[0]?.wide && !jumped && !urgent.length;
    const available = () => {
      if (!inArticle()) return 2;
      // A normal job cannot join a page lease. Don't leave a row of page
      // requests waiting in the serial queue behind an unrelated job.
      if (single || !page.lead) return 1;
      return '''+str(limit)+''';
    };
'''+c[end:]
  c=replace(c,'      running++;\n      job.run().then(job.resolve, job.reject).finally(() => { running--; pump(); });','''      const separate = !job.wide || !page.lead;
      if (separate) single++;
      running++;
      job.run().then(job.resolve, job.reject).finally(() => {
        if (separate) single--;
        running--;
        pump();
      });''')
 if small:
  c=replace(c,"owner?.matches(':is(article,article > section) > :is(p,h1,h2,h3)') && parts.length === 1","owner?.matches(':is(article,article > section,main) > :is(p,h1,h2,h3)') && parts.length === 1")
 return c
def changeopts(name):
 return {'joint':{},'calm':dict(drain=True),'calm3':dict(limit=3,drain=True),'calm2':dict(limit=2,drain=True),'open':dict(drain=True,small=True),'admit':dict(drain=True,unblock=False)}[name]
def create(names):
 for title in names:
  runtime(title,'four',{'content.js':burst(**changeopts(title))})
if __name__=='__main__':create(sys.argv[1:])
