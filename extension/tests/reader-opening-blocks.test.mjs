import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const code = readFileSync(new URL('../reader/content.js', import.meta.url), 'utf8');
const start = code.indexOf('function openingBlocks(');
const end = code.indexOf('function queueReadingRange(', start);
assert.ok(start >= 0 && end > start);

// IDs give DOM order. Array order is the independent order of registration.
function open(rows) {
  const page = {blocks:new Map()}, matches = [], positions = [], queued = [];
  for (const [id, tag, {rank=1, length=0, role=false, initial=true, state='waiting'}={}] of rows) {
    const el = {id, rank, text:'x'.repeat(length),
      matches(css) {
        matches.push(id);
        return css.split(',').some(s => s === tag || (role && s === '[role="heading"]'));
      },
      compareDocumentPosition(other) {
        positions.push(id);
        return id < other.id ? 4 : 2;
      }};
    page.blocks.set(el, {initial, state});
  }
  vm.runInNewContext(code.slice(start, end) + 'startVisible();', {
    page, Node:{DOCUMENT_POSITION_FOLLOWING:4}, T:{elementText:el=>el.text},
    parallel:()=>true, readingRank:el=>el.rank,
    queueReadingRange:elements=>queued.push(...Array.from(elements, el=>el.id))
  });
  return {opening:Array.from(page.opening, el=>el.id), queued, matches, positions};
}

for (const [name, rows, expected] of [
  ['first eligible h1 in registration order, even when the body comes last',
    [[9,'h1'], [2,'h2'], [4,'h1'], [1,'h1'], [7,'p',{rank:0}]], [7,4]],
  ['last eligible fallback in registration order, including role headings',
    [[5,'h2'], [1,'h3'], [4,'h4'], [2,'div',{role:true,length:60}], [6,'h5'], [8,'p',{rank:0}], [9,'h1']], [8,2]],
  ['without a body the first h1 still wins',
    [[3,'h2'], [7,'h1'], [1,'h1'], [8,'h2']], [7]],
  ['without a body or h1 the last candidate wins',
    [[6,'div',{role:true}], [2,'h2'], [3,'h6']], [2]],
  ['nonvisible, busy and out-of-range headings stay out',
    [[1,'h1',{initial:false}], [2,'h1',{state:'busy'}], [3,'h1',{rank:Infinity}],
     [4,'h1',{rank:2}], [5,'h2',{rank:1.99}], [6,'p',{rank:0.99}]], [6,5]],
  ['rank one requires 40 characters, rank two is excluded',
    [[1,'div',{rank:1,length:39}], [2,'p',{rank:2,length:80}], [3,'p',{rank:1,length:40}], [4,'h1']], [3]],
  ['empty viewport', [], []]
]) test('opening blocks: ' + name, () => {
  const {opening, queued} = open(rows);
  assert.deepEqual(opening, expected);
  assert.deepEqual(queued.slice(0, expected.length), expected);
});

test('after finding the body and first eligible h1, later rows still queue without heading queries', () => {
  const f = open([[5,'p',{rank:0}], [1,'h1'], [2,'h1'], [3,'h2'], [6,'p',{rank:0}]]);
  assert.deepEqual(f.queued, [5,1,6,2,3]);
  assert.deepEqual(f.positions, [1]);
  assert.ok(f.matches.every(id => id === 5 || id === 1));
});
