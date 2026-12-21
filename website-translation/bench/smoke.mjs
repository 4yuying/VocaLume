export async function run({open,report,wait}){
 const {page,command}=await open('<!doctype html><html lang=en><meta charset=utf-8><main><h1>Station reopening delayed</h1><p>The north entrance will remain closed until Friday. Trains will not stop here tonight.</p><p>The first train leaves at 7:30 tomorrow morning.</p></main></html>')
 console.log(await command('start',{mode:'bilingual'}))
 await page.waitForFunction(()=>document.querySelectorAll('p .vlr-tr,p sakutto-line').length===2,null,{timeout:75000})
 await wait(900)
 for(let i=0;i<240;i++){const s=await command("state");if(!s?.pending&&s?.done>=3)break;await wait(300)}
 console.log(report.html=await page.locator('main').innerHTML())
}
