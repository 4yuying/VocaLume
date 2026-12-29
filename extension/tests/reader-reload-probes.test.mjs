import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {NativeClient} from '../native-client.mjs'

const src = readFileSync(new URL('../background.js', import.meta.url), 'utf8')
const start = src.indexOf('const pageLanes=')
const stop = src.indexOf('// Look at a finished page text', start)
assert.ok(start > 0 && stop > start)

test('capability received during the settings read avoids a second native probe', async () => {
  let resume, calls = 0
  const settings = new Promise(resolve => { resume = resolve })
  const desktop = {lanes:0, request:async () => { calls++; return {lanes:8} }}
  const lanes = runInNewContext(src.slice(start, stop) + ';pageLanes', {
    desktop, settings:() => settings, permitted:fn => fn(() => {}),
    running:false, drainingSession:null, selectedApi:() => 'auto'
  })
  const pending = lanes.ask()
  desktop.lanes = 8
  resume({speechMode:'desktop'})
  assert.equal(await pending,8)
  assert.equal(calls,0)
  desktop.lanes = 0
  assert.equal(await lanes.ask(),8)
  assert.equal(calls,1)
})

test('a late prepare response cannot restore an invalidated identity', async () => {
  let receive
  const port = {
    onMessage:{addListener:fn => { receive = fn }}, onDisconnect:{addListener() {}},
    postMessage(m) { this.last = m }, disconnect() {}
  }
  const client = new NativeClient({connectNative:() => port})
  const reply = (id,texts) => receive({id,ok:true,result:{texts,lanes:4}})
  const before = client.request('prepare-text',{launch:false})
  const oldId = port.last.id
  receive({event:'translator-changed'})
  reply(oldId,'A')
  const stale = await before
  assert.equal(stale.lanes,undefined)
  assert.equal(stale.texts,undefined)
  assert.equal(client.texts,'')
  const after = client.request('prepare-text',{launch:false})
  reply(port.last.id,'B')
  await after
  assert.equal(client.texts,'B')
  reply(oldId,'A')
  assert.equal(client.texts,'B')
  client.close()
})
