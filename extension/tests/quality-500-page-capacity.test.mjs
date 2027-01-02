import {test} from 'node:test';
import assert from 'node:assert/strict';
import {NativeClient} from '../native-client.mjs';

// Synthetic messages only. No extension, App, browser or model is started.
function fixture() {
  const ports = [];
  const client = new NativeClient({connectNative() {
    const port = {
      sent: [],
      onMessage: {addListener(fn) { port.deliver = fn; }},
      onDisconnect: {addListener(fn) { port.disconnected = fn; }},
      postMessage(message) { port.sent.push(message); },
      disconnect() { port.disconnected(); },
      reply(id, lanes) { port.deliver({id, ok:true, result:{lanes, text:String(id)}}); }
    };
    ports.push(port);
    return port;
  }});
  return {client, ports};
}
const fields = {pagePrompt:true, pageRun:'synthetic:1', direction:'en-zh', text:'Synthetic paragraph'};
async function establish(client, ports) {
  const prepared = client.request('prepare-text', {launch:false});
  const port = ports.at(-1);
  port.reply(port.sent[0].id, 8);
  await prepared;
  assert.equal(client.lanes, 8);
  return port;
}

test('an idle close must not lend a replacement port the previous page capacity', async t => {
  const {client, ports} = fixture();
  t.after(() => client.close());
  const first = await establish(client, ports);
  client.close();
  assert.equal(client.lanes, 0);
  const jobs = Array.from({length:13}, () => client.request('translate', fields));
  const all = Promise.allSettled(jobs);
  const second = ports[1];
  assert.equal(second.sent.length, 12);
  first.reply(second.sent[0].id, 8);
  assert.equal(client.lanes, 0);
  second.reply(second.sent[0].id, 1);
  assert.equal(second.sent.length, 13);
  for (const item of second.sent.slice(1)) second.reply(item.id, 1);
  const results = await all;
  assert.deepEqual(results.map(r => r.value?.text), second.sent.map(m => String(m.id)));
  assert.ok(second.sent.every(m => m.pageRun === fields.pageRun && m.text === fields.text));
});

test('old replies settle their own work without overriding the new translator capacity', async t => {
  const {client, ports} = fixture();
  t.after(() => client.close());
  const port = await establish(client, ports);
  const original = client.request('translate', fields);
  const id = port.sent.at(-1).id;
  port.deliver({event:'translator-changed'});
  assert.equal(client.lanes, 0);
  const next = client.request('prepare-text', {launch:false});
  port.reply(port.sent.at(-1).id, 1);
  await next;
  port.reply(id, 8);
  assert.equal((await original).text, String(id));
  assert.equal(client.lanes, 1);
  assert.equal(port.sent.length, 3);
});

test('a timed-out page cannot downgrade a working connection or trigger a replay', async t => {
  const {client, ports} = fixture();
  t.after(() => client.close());
  const port = await establish(client, ports);
  await assert.rejects(client.request('translate', fields, 5), /timed out/);
  port.reply(port.sent.at(-1).id, 1);
  assert.equal(client.lanes, 8);
  assert.equal(port.sent.length, 2);
});

test('cancelled replies cannot increase capacity and new work can still report it', async t => {
  const {client, ports} = fixture();
  t.after(() => client.close());
  const job = client.request('translate', fields);
  const port = ports[0];
  const cancelled = client.cancelTranslations();
  const [text, control] = port.sent;
  port.deliver({id:control.id, ok:true, result:{cancelled:true}});
  await assert.rejects(job, /TRANSLATION_DISABLED/);
  await cancelled;
  port.reply(text.id, 8);
  assert.equal(client.lanes, 0);
  const fresh = client.request('translate', {...fields, pageRun:'synthetic:2'});
  port.reply(port.sent.at(-1).id, 8);
  await fresh;
  assert.equal(client.lanes, 8);
  assert.equal(port.sent.length, 3);
});

test('a synchronous failed send drops the old capacity without resending on that port', async t => {
  const {client, ports} = fixture();
  t.after(() => client.close());
  const port = await establish(client, ports);
  port.postMessage = () => { throw new Error('send failed'); };
  await assert.rejects(client.request('translate', fields), /send failed/);
  assert.equal(client.lanes, 0);
  assert.equal(client.pending.size, 0);
  assert.equal(ports.length, 1);
});

test('a cancelled probe and unrelated replies cannot replace the current text owner', async t => {
  const {client, ports} = fixture();
  t.after(() => client.close());
  const old = client.request('prepare-text', {launch:false});
  const rejected = assert.rejects(old, /TRANSLATION_DISABLED/);
  const port = ports[0], cancel = client.cancelTranslations();
  port.deliver({id:port.sent[1].id,ok:true,result:{cancelled:true}});
  await Promise.all([rejected, cancel]);
  const fresh = client.request('prepare-text', {launch:false});
  port.deliver({id:port.sent[2].id,ok:true,result:{texts:'current',lanes:4}});
  await fresh;
  port.deliver({id:port.sent[0].id,ok:true,result:{texts:'old',lanes:1}});
  const status = client.request('status', {launch:false});
  port.deliver({id:port.sent[3].id,ok:true,result:{texts:'wrong',lanes:8}});
  await status;
  assert.equal(client.lanes, 4);
  assert.equal(client.texts, 'current');
});
