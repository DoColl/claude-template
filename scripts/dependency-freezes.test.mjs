// Self-test of scripts/dependency-freezes.mjs (DF-1): the reader of
// dependabot.yml fails closed on a shape it does not read, and the register
// refuses a freeze with no reason, no date, or a date past the bound.
// Run: node --test scripts/dependency-freezes.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readIgnores, checkRegister, compare, run, normDir, parseDay, shown } from './dependency-freezes.mjs';

const today = parseDay('2030-01-15');
const yml = (ignore, extra = '') => `version: 2
updates:
  - package-ecosystem: github-actions
    directory: /
    schedule:
      interval: weekly
  - package-ecosystem: "npm"
    directory: "/app/"   # the app
${extra}    schedule:
      interval: weekly
${ignore}`;
const freeze = (over = {}) => ({ ecosystem: 'npm', directory: '/app', dependency: 'framework-*', reason: 'moves with its CLI; needs device testing', review_by: '2030-06-01', ...over });

test('readIgnores: the shapes Dependabot documents', () => {
  assert.deepEqual(readIgnores(yml('')), []);
  assert.deepEqual(readIgnores('version: 2\n'), []);
  const block = yml(`    ignore:
      # a framework that moves as one
      - dependency-name: "framework-*"
        update-types: ["version-update:semver-major"]
      - dependency-name: typescript
        versions:
          - ">= 6"
      - "dependency-name": 'left-pad'
`);
  assert.deepEqual(readIgnores(block).map(({ ecosystem, directory, dependency }) => `${ecosystem} ${directory} ${dependency}`),
    ['npm /app framework-*', 'npm /app typescript', 'npm /app left-pad']);
  const compact = yml(`    ignore:
    - dependency-name: a
      update-types:
      - version-update:semver-major
    - dependency-name: b
  - package-ecosystem: pip
    directory: /
    ignore:
      - dependency-name: c
`);
  assert.deepEqual(readIgnores(compact).map((i) => `${i.ecosystem} ${i.directory} ${i.dependency}`), ['npm /app a', 'npm /app b', 'pip / c']);
  assert.deepEqual(readIgnores(yml('    ignore:\r\n      - dependency-name: crlf\r\n')).map((i) => i.dependency), ['crlf']);
  assert.deepEqual(readIgnores(yml("    # Don't bump: see #12, it's pinned\n    ignore:\n      - dependency-name: a # it's 'held' #1\n")).map((i) => i.dependency), ['a'], 'apostrophes and # in comments');
});

test('readIgnores: fails closed on what it does not read', () => {
  const refused = [
    [yml('    ignore: [{dependency-name: a}]\n'), /flow list/],
    [yml('    ignore: []\n'), /flow list/],
    [yml('    ignore:\n      - {dependency-name: a}\n'), /not a block mapping/],
    [yml('    ignore:\n      - dependency-name: a\n        version: ">= 2"\n'), /not a key of an ignore entry/],
    [yml('    ignore:\n      - versions: ["2.x"]\n'), /without a single `dependency-name`/],
    [yml('    ignore:\n      - dependency-name: [a, b]\n'), /without a single `dependency-name`/],
    [yml('    ignore:\n      - dependency-name: a\n        dependency-name: b\n'), /twice/],
    [yml('    ignore:\n') + '  - package-ecosystem: pip\n', /empty `ignore`/],
    [yml('    ignore: &frozen\n      - dependency-name: a\n'), /anchor/],
    [yml('    ignore: *frozen\n'), /anchor/],
    [yml('    ignore:\n      - <<: *base\n'), /anchor/],
    [yml('    ignore:\n\t- dependency-name: a\n'), /tab/],
    ['version: 2\nupdates: [{package-ecosystem: npm, directory: /, ignore: [{dependency-name: a}]}]\n', /flow list/],
    [yml('    ignore:\n      - dependency-name: a\n', '    directories: ["/a", "/b"]\n'), /directories/],
    ['version: 2\nupdates:\n  - package-ecosystem: npm\n    ignore:\n      - dependency-name: a\n', /without `package-ecosystem` or `directory`/],
    ['version: 2\nupdates:\n  -\n    package-ecosystem: npm\n    directory: /\n    ignore:\n      - dependency-name: a\n', /first key is not on the dash line/],
    ['version: 2\nupdates:\n  - # main\n    package-ecosystem: npm\n    directory: /\n    ignore:\n      - dependency-name: a\n', /first key is not on the dash line/],
    ['version: 2\nupdates:\n  - {package-ecosystem: npm, directory: /, ignore: [{dependency-name: a}]}\n', /flow style/],
    [yml('    ? ignore\n    : - dependency-name: a\n'), /explicit key/],
    [yml('    ignore:\n      - dependency-name: a\n    ignore:\n      - dependency-name: b\n'), /`ignore` twice/],
    [yml('    ignore:\n      - dependency-name: a\n', '    directory: /other\n'), /`directory` twice/],
    [yml('    schedule2:\n      ignore:\n        - dependency-name: a\n'), /does not place/],
    [yml('    ignore:\n      - dependency-name: "a #b"\n'), /holding " #"/],
    [yml('    ignore:\n      - dependency-name: a\n') + '---\nversion: 2\n', /second YAML document/],
  ];
  for (const [text, re] of refused) assert.throws(() => readIgnores(text), re, text);
});

test('checkRegister: a reason, a real date at most a year ahead, a narrow track', () => {
  assert.deepEqual(checkRegister({ freezes: [] }, today), []);
  assert.equal(checkRegister({ freezes: [freeze({ track: { package: 'framework', max_majors_behind: 1 } })] }, today).length, 1);
  assert.equal(checkRegister({ freezes: [freeze({ review_by: '2031-01-16' })] }, today).length, 1, 'exactly 366 days ahead');
  const refused = [
    [null, /an object/],
    [{}, /`freezes` is a list/],
    [{ freezes: [], extra: 1 }, /unknown key/],
    [{ freezes: [freeze({ reason: '  ' })] }, /`reason` is missing/],
    [{ freezes: [freeze({ reason: undefined })] }, /`reason` is missing/],
    [{ freezes: [freeze({ review_by: '2030-02-30' })] }, /not a YYYY-MM-DD/],
    [{ freezes: [freeze({ review_by: '2030-6-1' })] }, /not a YYYY-MM-DD/],
    [{ freezes: [freeze({ review_by: '2031-01-17' })] }, /more than 366 days ahead/],
    [{ freezes: [freeze({ note: 'x' })] }, /unknown key/],
    [{ freezes: [freeze(), freeze({ directory: 'app/' })] }, /a second freeze/],
    [{ freezes: [freeze({ track: { package: 'framework', max_majors_behind: 4 } })] }, /0 to 3/],
    [{ freezes: [freeze({ track: { package: 'framework', max_majors_behind: 1.5 } })] }, /0 to 3/],
    [{ freezes: [freeze({ track: { package: 'framework' } })] }, /0 to 3/],
    [{ freezes: [freeze({ track: { package: 'Not A Name', max_majors_behind: 1 } })] }, /npm package name/],
    [{ freezes: [freeze({ track: { package: 'x', max_majors_behind: 1, forever: true } })] }, /unknown key/],
    [{ freezes: [freeze({ ecosystem: 'pip', track: { package: 'x', max_majors_behind: 1 } })] }, /npm ecosystem/],
  ];
  for (const [data, re] of refused) assert.throws(() => checkRegister(data, today), re, JSON.stringify(data));
});

test('compare: every ignore has a freeze, every freeze an ignore; a lapsed review is a note', () => {
  const ignores = [{ ecosystem: 'npm', directory: '/app', dependency: 'framework-*', line: 9 }];
  assert.deepEqual(compare(ignores, [freeze()], today).map((r) => r.level), ['ok']);
  assert.deepEqual(compare([], [], today).map((r) => r.level), ['ok']);
  const missing = compare(ignores, [], today);
  assert.deepEqual(missing.map((r) => r.level), ['fail']);
  assert.match(missing[0].text, /has no freeze/);
  const orphan = compare([], [freeze()], today);
  assert.match(orphan.find((r) => r.level === 'fail').text, /matches no ignore entry/);
  assert.deepEqual(compare(ignores, [freeze({ directory: '/' })], today).filter((r) => r.level === 'fail').length, 2, 'another directory is another freeze');
  const lapsed = compare(ignores, [freeze({ review_by: '2030-01-14' })], today);
  assert.deepEqual(lapsed.map((r) => r.level), ['ok', 'note'], 'a lapsed date never fails');
  assert.deepEqual(compare(ignores, [freeze({ review_by: '2030-01-15' })], today).map((r) => r.level), ['ok'], 'due today is not lapsed');
});

test('run: on a project directory', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'df-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, '.github'));
  mkdirSync(join(root, 'scripts'));
  assert.deepEqual(run(root, today).map((r) => r.level), ['ok'], 'neither file');
  writeFileSync(join(root, '.github/dependabot.yml'), yml('    ignore:\n      - dependency-name: "framework-*"\n'));
  assert.match(run(root, today)[0].text, /is missing/);
  writeFileSync(join(root, 'scripts/dependency-freezes.json'), '{ "freezes": [ ');
  assert.match(run(root, today)[0].text, /not valid JSON/);
  writeFileSync(join(root, 'scripts/dependency-freezes.json'), JSON.stringify({ freezes: [freeze()] }));
  assert.deepEqual(run(root, today).map((r) => r.level), ['ok']);
  writeFileSync(join(root, '.github/dependabot.yml'), yml('    ignore: [{dependency-name: a}]\n'));
  assert.equal(run(root, today)[0].level, 'fail', 'an unread shape fails');
});

test('helpers', () => {
  assert.deepEqual(['/', '', 'app', '/app/', 'app/web/', '/.'].map(normDir), ['/', '/', '/app', '/app', '/app/web', '/']);
  assert.equal(parseDay('2030-02-29'), null);
  assert.equal(shown('::error::x\n'), '??error??x?');
});
