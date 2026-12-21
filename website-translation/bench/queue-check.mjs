// Unit check of the actual dispatch function, without loading a model.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const file=readFileSync('release/extension/reader/content.js','utf8')
const src=file.slice(file.indexOf('  let running = 0, burst'),file.indexOf('  function pump()'))
const check=(sizes,jump=false)=>{
 const initial=sizes.map((cost,i)=>({cost,initial:true,visible:false,id:'start-'+i}))
 const queue=initial.concat([{cost:1,initial:false,visible:true,id:'reading'},{cost:1,initial:false,visible:false,id:'prefetch'}])
 const order=vm.runInNewContext(src+'\njumped=jump;const result=[];while(queue.length)result.push(nextReadingJob().id);result',{queue,jump})
 assert.equal(new Set(order).size,sizes.length+2)
 assert.equal(order.at(-1),'prefetch')
 return order
}
assert.equal(check([1,1,1,1,1,1])[4],'reading')
assert.equal(check([1,1,1,1,...Array(14).fill(.2)])[18],'reading')
assert.equal(check([1,1,1,1,1,1],true)[0],'reading')
console.log('Priority verified for a sustained scroll, a short initial tail, and a multi-viewport jump.')
