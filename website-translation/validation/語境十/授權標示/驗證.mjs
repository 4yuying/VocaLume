// 用法：node --expose-internals --no-warnings 驗證.mjs 修改前資料夾 修改後資料夾
// 只讀檔與解析單檔，不執行受測程式。
import {createRequire, stripTypeScriptTypes} from 'node:module';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const acorn = createRequire(import.meta.url)('internal/deps/acorn/acorn/dist/acorn');
const FILES = ['extension/reader/text-tools.js', 'extension/reader/content.js', 'desktop-app/src/main/page-prompt.ts'];
const [before, after] = process.argv.slice(2);

function parse(source, ts) {
  const comments = [];
  const code = ts ? stripTypeScriptTypes(source, {mode: 'strip'}) : source;
  assert.equal(code.length, source.length); // 去除型別後位置不變
  const tree = acorn.parse(code, {ecmaVersion: 'latest', sourceType: ts ? 'module' : 'script', onComment: comments});
  const json = JSON.stringify(tree, (key, value) => key === 'start' || key === 'end' ? undefined :
    typeof value === 'bigint' ? value + 'n' : value instanceof RegExp ? String(value) : value);
  return {json, comments};
}
function check(old, now, ts) {
  const a = parse(old, ts), b = parse(now, ts);
  assert.equal(b.json, a.json, '語法樹不同');
  const source = old.split('\n'), lines = now.split('\n');
  let at = 0, offset = 0, added = 0;
  for (const line of lines) {
    const end = offset + line.length;
    if (at < source.length && line === source[at]) at++;
    else {
      const start = offset + line.length - line.trimStart().length;
      assert(b.comments.some(c => c.start <= start && end <= c.end), '新增行不在註解內：' + line);
      added++;
    }
    offset = end + 1;
  }
  assert.equal(at, source.length, '有既有行被改動或刪除');
  return {added, tree: createHash('sha256').update(a.json).digest('hex')};
}
for (const name of FILES) {
  const ts = name.endsWith('.ts');
  const old = readFileSync(join(before, name), 'utf8'), now = readFileSync(join(after, name), 'utf8');
  const {added, tree} = check(old, now, ts);
  console.log(`相同  ${name}  新增註解 ${added} 行  語法樹 ${tree}`);
  // 反例：確認檢查真的會擋下程式改動
  const bad = [now.replace(' || ', ' && '), now + '\nvoid 0;\n'];
  if (ts) bad.push(now.replace('raw: string', 'raw: number'));
  for (const text of bad) {
    assert.notEqual(text, now);
    assert.throws(() => check(old, text, ts), undefined, '反例沒有被擋下');
  }
  console.log(`      反例 ${bad.length} 個都被擋下`);
}
