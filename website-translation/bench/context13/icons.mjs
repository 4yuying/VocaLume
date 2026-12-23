// Run in the isolated fixture driver with the actual packaged MV3 extension.
// Only the synthetic range is measured. No override of the content script or host.
export async function icons({open,wait,report,save,out}){
  report.icons=[];
  for(const [width,height] of [[320,480],[390,610],[1140,790]]){
    const {page,ui}=await open('<!doctype html><html lang="en"><meta charset="utf-8"><style>body{margin:0;background:#fff;color:#172d42;font:16px/26px system-ui}p{position:absolute;margin:0;white-space:pre}</style><main><p></p></main>',width,height);
    for(const kind of ['short','bottom','tall']){
      const anchor=await page.evaluate(kind=>{
        const p=document.querySelector('p');
        p.style.right=kind==='short'?'80px':'2px';
        p.style.top=kind==='bottom'?(innerHeight-31)+'px':'3px';
        p.textContent=Array(kind==='tall'?Math.floor((innerHeight-5)/26):1).fill('The museum is open today.').join('\n');
        const s=getSelection(),r=document.createRange();r.selectNodeContents(p.firstChild);
        s.removeAllRanges();s.addRange(r);
        p.dispatchEvent(new MouseEvent('mouseup',{button:0,bubbles:true,composed:true}));
        return r.getBoundingClientRect().toJSON();
      },kind);
      await wait(135);
      const rect=(await ui()).find(n=>n[1]==='fab')?.[2];
      const overlap=rect&&Math.min(rect.right,anchor.right)>Math.max(rect.left,anchor.left)&&Math.min(rect.bottom,anchor.bottom)>Math.max(rect.top,anchor.top);
      const inside=!!rect&&rect.left>=0&&rect.top>=0&&rect.right<=width&&rect.bottom<=height;
      if((width===320 && kind!=='short')||(width===390&&kind==='tall'))await page.screenshot({path:out.replace('.json','-'+width+'-'+kind+'.png')});
      await page.keyboard.press('Escape');await wait(40);
      const closed=!(await ui()).some(n=>n[1]==='fab');
      report.icons.push({width,height,kind,anchor,rect,inside,overlap,closed});
      await save();
    }
    await page.close();
  }
}
export async function inPage({open,wait,report,save,out}){
  const {docs}=await import('./fixtures.mjs');
  const {page,command,ui}=await open(docs.busy,390,680);
  const baseline=await page.locator('main').innerHTML();
  await command('start',{mode:'bilingual'});
  const state=await command('state');
  const anchor=await page.evaluate(()=>{
    const n=document.querySelectorAll('main p')[1].firstChild;
    const s=getSelection(),r=document.createRange();
    r.selectNodeContents(n);s.removeAllRanges();s.addRange(r);
    return r.getBoundingClientRect().toJSON();
  });
  const start=Date.now();await command('select');
  let bubble;
  for(let n=0;n<120;n++){
    await wait(90);
    bubble=(await ui()).find(item=>item[1]==='bubble');
    if(bubble&&/[\u3400-\u9fff]/u.test(bubble[3].split('\n').slice(1,-1).join(''))&&!bubble[3].includes('…'))break;
  }
  const ms=Date.now()-start;
  const current=await page.evaluate(()=>getSelection().rangeCount?getSelection().getRangeAt(0).getBoundingClientRect().toJSON():null);
  const rect=bubble?.[2];
  const overlap=rect&&current&&Math.min(rect.right,current.right)>Math.max(rect.left,current.left)&&Math.min(rect.bottom,current.bottom)>Math.max(rect.top,current.top);
  await page.screenshot({path:out.replace('.json','-popup.png')});
  await page.keyboard.press('Escape');await wait(70);
  const closed=!(await ui()).some(n=>n[1]==='bubble');
  let end;
  for(let j=0;j<100;j++){
    end=await command('state');
    if(end.done===end.total&&!end.pending)break;
    await wait(120);
  }
  await command('restore');await wait(320);
  const restored=baseline===await page.locator('main').innerHTML();
  report.samePage={anchor,current,state,ms,bubble,closed,overlap,end,restored};
  await save();
  await page.close();
}
