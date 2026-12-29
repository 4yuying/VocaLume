// Finished page texts of this browser session, so a page that is opened again or reloaded shows its
// translation at once. They stay in memory: the browser never writes this area to disk and drops it
// when it closes. Texts from private windows are not kept here at all.
const STORE='pageMemory';
export const MAX_TEXTS=800,MAX_LETTERS=400_000,SAVE_MS=1500;

export class PageMemory{
 generation=0;
 constructor(area,later=(run,ms)=>setTimeout(run,ms)){this.area=area;this.later=later;this.owner='';this.texts=new Map();this.letters=0;}
 /** The browser stops an idle background script. The next one continues with what it kept. */
 open(){
  const generation=this.generation;
  return this.opened??=Promise.resolve(this.area?.get(STORE)).then(saved=>{
   const kept=saved?.[STORE];
   if(generation!==this.generation||this.owner||typeof kept?.owner!=='string'||!Array.isArray(kept.texts))return;
   this.owner=kept.owner;
   for(const [key,text] of kept.texts)if(typeof key==='string'&&typeof text==='string')this.put(key,text);
  }).catch(()=>{});
 }
 put(key,text){
  this.drop(key);
  this.texts.set(key,text);this.letters+=key.length+text.length;
  while(this.texts.size>MAX_TEXTS||this.letters>MAX_LETTERS)this.drop(this.texts.keys().next().value);
 }
 drop(key){
  const text=this.texts.get(key);
  if(text===undefined)return;
  this.texts.delete(key);this.letters-=key.length+text.length;
 }
 /** `owner` asks which App, model and terms would translate now. What another one translated never answers here. */
 async find(key,owner){
  const generation=this.generation;
  await this.open();
  if(generation!==this.generation||!this.texts.has(key))return undefined;
  const now=await owner();
  if(generation!==this.generation||!now)return undefined;
  if(now!==this.owner){this.clear();return undefined;}
  const text=this.texts.get(key);
  if(text!==undefined)this.put(key,text);
  return text;
 }
 async keep(key,text,owner){
  const generation=this.generation;
  if(!text)return;
  await this.open();
  if(generation!==this.generation)return;
  const now=await owner();
  if(generation!==this.generation||!now)return;
  if(now!==this.owner){this.reset();this.owner=now;}
  if(this.texts.get(key)===text)return;
  this.put(key,text);this.save();
 }
 clear(){this.generation++;this.opened=Promise.resolve();this.reset();}
 reset(){this.owner='';this.texts.clear();this.letters=0;this.save();}
 /** One write for a burst of paragraphs. */
 save(){
  if(!this.area||this.waiting)return;
  this.waiting=true;
  this.later(()=>{
   this.waiting=false;
   Promise.resolve(this.area.set({[STORE]:{owner:this.owner,texts:[...this.texts]}})).catch(()=>{});
  },SAVE_MS);
 }
}
