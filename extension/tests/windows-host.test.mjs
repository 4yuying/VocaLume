import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const {endpoint,decoder}=createRequire(import.meta.url)('../desktop/windows-host.cjs');
test('native host closes the active pipe and drops queued work on a framing or JSON error', async () => {
 const { readFileSync } = await import('node:fs');
 const { runInNewContext } = await import('node:vm');
 const { EventEmitter } = await import('node:events');
 const code = readFileSync(new URL('../desktop/windows-host.cjs', import.meta.url), 'utf8');
 for (const invalid of [Buffer.from([0,0,0,0]), Buffer.from([1,0,0,0,123])]) {
  let connects = 0, closes = 0, stops = 0, errors = 0;
  const writes = [];
  const peer = Object.assign(new EventEmitter(), {
   setEncoding() {}, destroy() { closes++; }, write(line) { writes.push(JSON.parse(line).id); return true; }
  });
  const stdin = Object.assign(new EventEmitter(), { destroy() { stops++; } });
  const process = { platform:'darwin', argv:[], stdin, stdout:new EventEmitter(),
   stderr:{ write() { errors++; } }, execPath:'/mock/desktop' };
  const module = {};
  const modules = {
   'node:net': { createConnection() { connects++; queueMicrotask(() => peer.emit('connect')); return peer; } },
   'node:path': await import('node:path'), 'node:fs':{}, 'node:os':{}, 'node:crypto':{}, 'node:child_process':{}
  };
  function require(name) {
   if (!Object.hasOwn(modules, name)) throw new Error('Unexpected host dependency');
   return modules[name];
  }
  require.main = module;
  runInNewContext(code, { require, module, process, Buffer, Uint8Array, __dirname:'/mock' });
  const status = id => {
   const bytes = Buffer.from(JSON.stringify({id, op:'status'})), head = Buffer.alloc(4);
   head.writeUInt32LE(bytes.length);
   return Buffer.concat([head, bytes]);
  };
  stdin.emit('data', status(1));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes, [1]);
  stdin.emit('data', Buffer.concat([status(2), invalid, status(3)]));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes, [1]);
  assert.deepEqual([process.exitCode, errors, stops, closes, connects], [1,1,1,1,1]);
 }
});
test('Windows host uses the same endpoint hash as the desktop app',()=>{
 const directory='C:\\Users\\測試\\Library\\Application Support\\JapaneseLiveCaption';
 assert.equal(endpoint(directory),'\\\\.\\pipe\\japanese-live-caption-'+createHash('sha256').update(directory).digest('hex').slice(0,20));
 assert.equal(endpoint(directory,'win32',true),endpoint(directory)+'-ui-language');
 assert.equal(endpoint('/tmp/vocalume','darwin',true),'/tmp/vocalume/ui.sock');
});
test('Windows language helper leaves the app closed if its pipe is absent',()=>{
 const host=fileURLToPath(new URL('../desktop/windows-host.cjs',import.meta.url));
 const result=spawnSync(process.execPath,[host,'--ui-language'],{
  env:{...process.env,HOME:'nonexistent-vocalume-test-user',USERPROFILE:'nonexistent-vocalume-test-user'},
  encoding:'utf8',timeout:5000
 });
 assert.equal(result.error,undefined);
 assert.notEqual(result.status,0);
 assert.match(result.stderr,/VocaLume language connection is unavailable/);
});
test('native messages handle fragmented UTF-8 and multiple frames',()=>{
 const messages=[],feed=decoder(message=>messages.push(message));
 const frame=value=>{const body=Buffer.from(JSON.stringify(value)),header=Buffer.alloc(4);header.writeUInt32LE(body.length);return Buffer.concat([header,body]);};
 const data=Buffer.concat([frame({id:1,text:'你好'}),frame({id:2,op:'status'})]);
 for(const byte of data)feed(Buffer.from([byte]));
 assert.deepEqual(messages,[{id:1,text:'你好'},{id:2,op:'status'}]);
});
test('native transport refuses oversized input before buffering its payload',()=>{
 const header=Buffer.alloc(4);header.writeUInt32LE(2000001);
 assert.throws(()=>decoder(()=>{})(header),/length/);
});

function browserFrame(value) {
 const body = Buffer.from(JSON.stringify(value)), header = Buffer.alloc(4);
 header.writeUInt32LE(body.length);
 return Buffer.concat([header, body]);
}

test('native transport bounds incomplete input by received bytes and never reserves the whole announced limit', t => {
 const header = Buffer.alloc(4), first = Buffer.alloc(1), more = Buffer.alloc(511);
 header.writeUInt32LE(2000000);
 const feed = decoder(() => assert.fail('incomplete message'));
 const alloc = t.mock.method(Buffer, 'alloc');
 const unsafe = t.mock.method(Buffer, 'allocUnsafe');
 const sizes = () => [...alloc.mock.calls, ...unsafe.mock.calls].map(c => c.arguments[0]);
 feed(header.subarray(0, 3));
 feed(header.subarray(3));
 assert.deepEqual(sizes(), []);
 feed(first);
 assert.ok(sizes().every(n => n <= 256));
 feed(more);
 assert.ok(sizes().every(n => n <= 1024));
});
test('native transport takes the direct path for complete messages and accumulates fragmented audio linearly', t => {
 const message = { id: 82, op: 'decode', audio: 'Ab0+'.repeat(32768), text: '音聲' };
 const frame = browserFrame(message), control = browserFrame({ id: 83, op: 'stop' });
 const messages = [], feed = decoder(value => messages.push(value));
 const concat = t.mock.method(Buffer, 'concat'), alloc = t.mock.method(Buffer, 'alloc');
 feed(frame);
 assert.equal(alloc.mock.callCount(), 0);
 assert.equal(concat.mock.callCount(), 0);
 for (let i = 0; i < frame.length - 5; i += 1024) {
  const part = Buffer.from(frame.subarray(i, Math.min(frame.length - 5, i + 1024)));
  feed(part);
  part.fill(0);
 }
 assert.equal(messages.length, 1);
 assert.equal(concat.mock.callCount(), 0);
 const bytes = alloc.mock.calls.reduce((sum, call) => sum + call.arguments[0], 0);
 assert.ok(bytes <= 3 * frame.length);
 feed(Buffer.concat([frame.subarray(-5), control, control.subarray(0, 2)]));
 feed(control.subarray(2));
 assert.deepEqual(messages,[message, message, {id:83, op:'stop'}, {id:83, op:'stop'}]);
});
test('native transport stops after malformed JSON or a rejected length, including language-only mode', () => {
 const good = browserFrame({id:4, op:'status'});
 for (const [limit, bad] of [[8192, 8193], [2000000, 0], [2000000, 2000001], [8192, -1]]) {
  const seen = [], feed = decoder(message => seen.push(message), limit);
  const frame = Buffer.alloc(4);
  frame.writeUInt32LE(bad < 0 ? 1 : bad);
  feed(frame.subarray(0, 2));
  const suffix = Buffer.concat([frame.subarray(2), Buffer.from('{'), good]);
  assert.throws(() => feed(suffix), bad < 0 ? SyntaxError : /length/);
  assert.throws(() => feed(good), /closed/);
  assert.deepEqual(seen, []);
 }
});
