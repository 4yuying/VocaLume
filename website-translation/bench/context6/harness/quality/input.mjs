import {header} from '../fixtures.mjs'
export function articlePages(articles, diagnostic=false) {
 const escape=x=>x.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
 const languages=diagnostic?'en,en':process.env.STUDY_SIX==='blind'?'en,en,ja,ja':'en,ja'
 if(!Array.isArray(articles)||articles.map(b=>b.lang).join()!==languages)throw Error('Invalid article bundle')
 let id=0
 return articles.map(({title,lang,paras},n)=>{
  if(!title||paras.length!==(diagnostic?8:9)||paras.some(t=>typeof t!=='string'||!t.trim()))throw Error('Invalid source')
  const content='<h1 data-k="h1">'+escape(title)+'</h1>'+paras.map(t=>'<p id="'+(++id)+'" data-k="'+id+'" data-bench="prose">'+escape(t)+'</p>').join('')
  const html=header(lang)+'<main>'+('<article>'+content+'</article>')+'</main>'
  return {name:(diagnostic?'blind-diagnostic-':'blind-three-')+(n+1),html}
 })
}
