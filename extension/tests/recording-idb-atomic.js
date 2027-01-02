import {RecordingQueue,RecordingHistory} from '../recording-queue.mjs';

// Keep two genuine connections to independent synthetic stores. Never open
// the recording database used by the extension, or touch previous test runs.
export async function verifyRecordingTransactions(){
 const side=crypto.randomUUID();
 const requestResult=request=>new Promise((resolve,reject)=>{
  request.onsuccess=()=>resolve(request.result);
  request.onerror=()=>reject(request.error);
 });
 const transactionDone=tx=>new Promise((resolve,reject)=>{
  tx.oncomplete=resolve;
  tx.onabort=()=>reject(tx.error||new Error('transaction aborted'));
 });
 // All IDs and inputs are synthetic. This fixture only runs in a private file origin.
 const validate=(value,label)=>{if(!value)throw Error(label);};
 const info={calls:[],display:[]};
 const open=async suffix=>{
  const h=new RecordingHistory({open:(_,v)=>indexedDB.open('vl-test-'+side+'-'+suffix,v)});
  const db=await h.opened;
  return {h,db};
 };
 const entry=(key,n=0,state='streaming')=>({key,session:'k',group:key,original:'synthetic '+n,translated:'',state,createdAt:17+n});
 async function snapshot(db){
  const tx=db.transaction(['entries','meta']);
  const [rows,seq]=await Promise.all([requestResult(tx.objectStore('entries').getAll()),requestResult(tx.objectStore('meta').get('sequence'))]);
  return {rows,seq:seq??0};
 }
 async function setCounter(db,n){
  const tx=db.transaction('meta','readwrite'),done=transactionDone(tx);
  tx.objectStore('meta').put(n,'sequence');await done;
 }
 const {h,db}=await open('probe');
 const list=[[[entry('a')]],[[entry('a',1)]],[[entry('a',2),entry('b'),entry('c')]],[[entry('b',1),entry('c',1)]],[[entry('a'),entry('a')],{insertOnly:true}],[[entry('a'),entry('d'),entry('d')],{insertOnly:true}],[[]]];
 const storage=IDBObjectStore.prototype,ops={get:storage.get,put:storage.put};
 let log;
 for(const name of ['get','put'])storage[name]=function(...args){
  if(log)log.push(this.name+'.'+name);
  return ops[name].apply(this,args);
 };
 try{
  for(const args of list){
   log=[];await h.write(...args);info.calls.push(log);log=null;
  }
 }finally{Object.assign(storage,ops);}
 const base=await snapshot(db);
 info.ordering=base.seq===4&&base.rows.map(r=>r._sequence).join()==='1,2,3,4';
 validate(info.ordering,'mixed batch order');
 const tx0=db.transaction('entries','readwrite'),t0=transactionDone(tx0);
 tx0.objectStore('entries').put(entry('orphan'));await t0;
 await h.write([entry('orphan',2)]);
 validate((await snapshot(db)).seq===5,'missing sequence');
 const queue=new RecordingQueue({history:h,onChange:()=>info.display.push([queue.pending,queue.failed,queue.rows('k').map(r=>[r.original,r.pending,r.failed])])});
 queue.beginSession('k');
 for(const e of [entry('v'),entry('v'),entry('v',2),entry('v',2,'done')])await queue.updateExternal(e);
 validate(info.display.length===4,'lost update');
 const old=await h.export();db.close();const back=await open('probe');validate(JSON.stringify(await back.h.export())===JSON.stringify(old),'reopen');back.db.close();
 const A=await open('race'),B=await open('race');
 validate(A.db!==B.db,'same connection');
 let active=0,peak=0;
 const raw=IDBDatabase.prototype.transaction;
 IDBDatabase.prototype.transaction=function(...args){
  const tx=raw.apply(this,args);
  if(args[1]==='readwrite'){
   peak=Math.max(peak,++active);
   const finish=()=>{active--;};
   tx.addEventListener('complete',finish);tx.addEventListener('abort',finish);
  }
  return tx;
 };
 try{
  const writes=await Promise.all(Array.from({length:12},(_,i)=>(i%2?A:B).h.write([entry('w'+i),entry('shared',i)],{insertOnly:true})));
  validate(writes.reduce((n,v)=>n+v,0)===13,'duplicate winner');
  await Promise.all(Array.from({length:12},(_,i)=>(i%2?B:A).h.write([entry('w'+i,100+i),entry('shared',100+i)])));
 }finally{IDBDatabase.prototype.transaction=raw;}
 const race=await snapshot(A.db);
 validate(peak>1&&active===0&&race.rows.length===13&&race.seq===13,'concurrent writes');
 validate(race.rows.map(r=>r._sequence).sort((a,b)=>a-b).every((n,i)=>n===i+1),'race sequence');
 info.concurrent={peak,connections:2,transactions:24,rows:race.rows.length,sequence:race.seq};A.db.close();B.db.close();
 const U=await open('clone');
 await U.h.write([entry('existing')]);const pre=await snapshot(U.db);
 try{await U.h.write([entry('first'),{...entry('bad'),invalid:()=>{}}]);}catch(error){info.cloneError=error.name;}
 validate(info.cloneError==='DataCloneError','clone failure missing');
 info.cloneRolledBack=JSON.stringify(pre)===JSON.stringify(await snapshot(U.db));
 try{await U.h.write([entry('after')]);info.recovered=true;}catch(error){info.recovered=false;info.recoveryFailure=error.name;}
 U.db.close();
 const V=await open('async');
 await V.h.write([entry('original')]);await setCounter(V.db,0);
 const initial=await snapshot(V.db);
 try{await V.h.write([entry('original',1),entry('duplicate-sequence')]);}catch(error){info.indexError=error.name;}
 validate(info.indexError&&JSON.stringify(initial)===JSON.stringify(await snapshot(V.db)),'async rollback');
 await setCounter(V.db,1);await V.h.write([entry('fixed')]);validate((await snapshot(V.db)).seq===2,'async recovery');
 V.db.close();
 const C=await open('abort'),D=await open('abort');await C.h.write([entry('old')]);
 let cancelled=false;
 storage.put=function(...args){
  const request=ops.put.apply(this,args);
  if(this.name==='entries'&&args[0].key==='cancelled'){cancelled=true;this.transaction.abort();}
  return request;
 };
 try{
  const results=await Promise.allSettled([C.h.write([entry('old',2),entry('cancelled')]),D.h.write([entry('survivor')])]);
  info.abortResults=results.map(r=>r.status);
  validate(cancelled&&info.abortResults.join()==='rejected,fulfilled','abort statuses');
  const survivor=await snapshot(D.db);
  validate(survivor.seq===2&&survivor.rows.length===2&&survivor.rows[0].original===entry('old').original,'isolation after abort');
 }finally{storage.put=ops.put;C.db.close();D.db.close();}

 validate(info.cloneRolledBack&&info.recovered,'partial batch survived a synchronous failure');
 validate(info.calls.map(c=>c.length).join()==='4,2,8,4,2,6,0','unexpected sequence access');
 validate(info.display[0][2][0][0]===info.display[1][2][0][0]&&info.display.at(-1)[0]===0,'notification change');
 return info;
}
const result=document.getElementById('result');
if(result)verifyRecordingTransactions().then(info=>{
 result.textContent=JSON.stringify({pass:true,...info});
}).catch(error=>{
 result.textContent=JSON.stringify({pass:false,error:error.name});
 throw error;
});
