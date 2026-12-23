from trial13 import *
def harness():
    base=profile12.harness12()
    target=X/('placement13-'+sha(H/'icons.mjs')[:10]+sha(Path(__file__))[:6])
    text=(base/'suites.mjs').read_text()
    needle="  if(mode==='layout'){"
    text=z.replace(text,needle,"""  if(mode==='layout' && vl){
    const {icons,inPage}=await import('./icons.mjs')
    await icons({open,wait,report,save,out})
    await inPage({open,wait,report,save,out})
  }
"""+needle)
    text=z.replace(text,"    await shot('replace'+width)","""    job.swapped=await command('state')
    await shot('replace'+width)
    if(!vl){
      await command('swap')
      await wait(400)
      job.next=await command('state')
      if(job.next.display!=='bilingual'||job.swapped.display!=='replace')throw Error('Unexpected display state')
    }""")
    if not target.exists():
        z.duplicate(base,target)
        (target/'suites.mjs').write_text(text)
        (target/'icons.mjs').write_bytes((H/'icons.mjs').read_bytes())
    assert (target/'suites.mjs').read_text()==text
    return target
def layout(arm,k):
    t=TAGS[arm]
    key='lane13-layout'+k+arm
    if not (X/f'runs/{key}-load.json').exists():
        run8.ready=gate
        run8.launch(key,t,'layout',None,False,False,'f16',{'SHOTS':'1','VL_REAL_LAYOUT':'1'},harness())
    r=read(X/f'runs/{key}.json')
    print(key,[(i['kind'],i['inside'],i.get('overlap'),i['closed']) for i in r.get('icons',[])])
    print([(p['metrics']['coverage'],p['overflow'],len(p['diff']))for p in r['pages'][:3]],r['pages'][-1]['restored'])
if __name__=='__main__':
    verify()
    for arm in sys.argv[1]: layout(arm,sys.argv[2])
