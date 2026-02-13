import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync, mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {compare, slots} from '../compass.js';

const command = (...args) => spawnSync(process.execPath, ['cli.js', ...args], {encoding:'utf8'});
const exampleArgs = ['examples/en.json', 'examples/ru.json', 'examples/draft.json'];

test('missing, extra and wrong types stop at the first mismatched subtree', () => {
  const ref = {list: [null, {qty:2}], more: {a:1, b:2}};
  const got = {list: [false, null, 'other']};
  assert.deepEqual(compare(ref, got).issues, [
    {code:'type', path:'/list/0', expected:'null', actual:'boolean'},
    {code:'type', path:'/list/1', expected:'object', actual:'null'},
    {code:'extra', path:'/list/2'},
    {code:'missing', path:'/more'}
  ]);
});

test('array indices are ordered numerically, scalar content is not compared', () => {
  const result = compare({a:Array(12).fill('abc'), x:2}, {a:['text'], x:3});
  assert.equal(result.checkedStrings, 1);
  assert.equal(result.issues.length, 11);
  assert.equal(result.issues.at(-1).path, '/a/11');
});

test('prototype keys and JSON pointer escaping', () => {
  const base = JSON.parse('{"__proto__":1,"constructor":"x","foo/bar":{"a~b.c":true}}');
  assert.deepEqual(compare(base, {'foo/bar':{}}).issues.map(i => i.path),
    ['/__proto__','/constructor','/foo~1bar/a~0b.c']);
});

test('supports named, numeric, unicode, printf and prefixed placeholders', () => {
  assert.deepEqual(slots('For {{ person.name }} {год} {0} %s %d %% \u0024{v} %{n}'),
    ['{{person.name}}', '{год}', '{0}', '%1$s', '%2$d', '\u0024{v}', '%{n}'].sort());
});

test('reordering and multiplicity', () => {
  assert.equal(compare({x:'%s %d'}, {x:'%2$d %1$s'}).issues.length, 0);
  assert.deepEqual(compare({x:'{x} {x}'}, {x:'{x} {{x}}'}).issues,
    [{code:'placeholders',path:'/x',missing:['{x}'],extra:['{{x}}']}]);
  assert.equal(compare({x:'%s %d'}, {x:'%d %s'}).issues.length, 1);
});

test('backslashes, percent literals and unbalanced tokens', () => {
  assert.deepEqual(slots('\\{word} %%d \\\\{{ ok }} {bad'), ['{{ok}}']);
});

test('ignore extra never suppresses a missing key', () => {
  const result = compare({x:false}, {y:1}, {ignoreExtra:true});
  assert.deepEqual(result.issues, [{code:'missing',path:'/x'}]);
});

test('root has to be an object', () => {
  for (const value of [null, 'en', 1, true, []]) assert.throws(() => compare({}, value), /object/);
});

test('JSON report matches committed example exactly', () => {
  const r = command(...exampleArgs, '--format', 'json');
  assert.equal(r.status, 1);
  assert.equal(r.stderr, '');
  assert.deepEqual(JSON.parse(r.stdout), JSON.parse(readFileSync('examples/report.json','utf8')));
  assert.doesNotMatch(r.stdout, /Стоимость|Акция/);
});

test('text limit is per file, does not affect totals', () => {
  const r = command(...exampleArgs, '--limit', '1');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /4 more/);
  assert.match(r.stdout, /Locales: 2 .* issues: 5/);
});

test('clean input, invalid arguments and unreadable files', () => {
  assert.equal(command(...exampleArgs.slice(0,2)).status, 0);
  assert.equal(command(...exampleArgs,'--limit','-1').status, 2);
  assert.equal(command(...exampleArgs,'--limit','1','--format','json').status, 2);
  assert.equal(command(...exampleArgs,'nonexistent-locale.json').status, 2);
});

test('BOM accepted, terminal control characters escaped, parse errors hide content', t => {
  const dir = mkdtempSync(join(tmpdir(), 'compass-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const file = join(dir, 'sample.json');
  writeFileSync(file, '\ufeff{"field\\n": "hidden"}');
  const r = command('examples/en.json', file);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /field\\u\{a\}/);
  writeFileSync(file, '{"secret":"should-not-leak", invalid}');
  const bad = command(...exampleArgs, file);
  assert.equal(bad.status, 2);
  assert.equal(bad.stdout, '');
  assert.doesNotMatch(bad.stderr, /should-not-leak/);
});
