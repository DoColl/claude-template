// node --test scripts/guards.d/32-release/release-tags.test.mjs — RL-4: the reader of workflow
// files behind RL-2..3 sees every job a tag can start, the secrets it reads
// and its environment, and fails closed on a shape it does not read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readWorkflow, tagTriggered, checkWorkflows, shown, ALL } from './release-tags.mjs';

const wf = (on, jobs, top = '') => `name: x\n${top}on:${on}\njobs:\n${jobs}`;
const job = (body) => `  build:\n    runs-on: ubuntu-latest\n${body}    steps:\n      - run: echo hi\n`;
const tags = (on) => tagTriggered(readWorkflow(wf(on, job(''))).events);

test('which triggers a tag can start', () => {
  const rows = [
    [' push', ['push'], 'push with no filter: branches and tags'],
    [' [push, pull_request]', ['push'], 'flow list'],
    ['\n  - push\n  - pull_request', ['push'], 'block list'],
    ['\n  push:\n    branches: [main]', [], 'a branch filter alone keeps tags out'],
    ['\n  push:\n    branches-ignore:\n      - wip', [], 'branches-ignore alone too'],
    ['\n  push:\n    branches: [main]\n    paths: [src/**]', [], 'branches and paths'],
    ['\n  push:\n    paths: [src/**]', ['push'], 'a path filter is not evaluated for a tag'],
    ['\n  push:\n    branches: []', ['push'], 'an empty branch filter is read as none'],
    ['\n  push:\n    branches:\n    paths: [x]', ['push'], 'a null branch filter is read as none'],
    ['\n  push:\n    tags: [v*]', ['push'], 'tags'],
    ['\n  push:\n    branches: [main]\n    tags-ignore: [x]', ['push'], 'branches and tags-ignore'],
    ['\n  create:', ['create'], 'create'],
    ['\n  delete: {}', ['delete'], 'delete, empty flow mapping'],
    ['\n  release:\n    types: [published]', ['release'], 'release'],
    ['\n  pull_request:\n  workflow_dispatch:\n  schedule:\n    - cron: "0 0 * * 1"', [], 'no tag event'],
    ['\n  workflow_run: # a comment\n    workflows: ["CI"]\n    types: [completed]', [], 'workflow_run is not read as a tag event'],
  ];
  for (const [on, want, why] of rows) assert.deepEqual(tags(on), want, why);
  assert.deepEqual(tagTriggered(readWorkflow(`"on":\n  push:\njobs:\n${job('')}`).events), ['push'], 'quoted on');
  assert.deepEqual(tagTriggered(readWorkflow(`true:\n  push:\njobs:\n${job('')}`).events), ['push'], 'on read as true');
});

test('the secrets a job reads, its environment, and what does not count', () => {
  const one = (body, top = '') => readWorkflow(wf(' push', job(body), top)).jobs[0];
  assert.deepEqual(one('    env:\n      T: ${{ secrets.DEPLOY_KEY }}\n').secrets, ['DEPLOY_KEY']);
  assert.deepEqual(one('    env:\n      T: ${{ secrets[\'deploy_key\'] }}\n').secrets, ['DEPLOY_KEY'], 'index with a literal, names are case-insensitive');
  assert.deepEqual(one('    env:\n      T: ${{ secrets[format(\'{0}\', inputs.k)] }}\n').secrets, [ALL], 'index with an expression');
  assert.deepEqual(one('    env:\n      T: ${{ toJSON(secrets) }}\n').secrets, [ALL]);
  assert.deepEqual(one('    env:\n      T: ${{ secrets.GITHUB_TOKEN }}\n      U: ${{ github.token }}\n').secrets, [], 'the job token is not a secret here');
  assert.deepEqual(one('    # env: ${{ secrets.OLD }}\n    env:\n      A: b # ${{ secrets.ALSO_OLD }}\n').secrets, [], 'a YAML comment is not read');
  assert.deepEqual(one('', 'env:\n  K: ${{ secrets.WIDE }}\n').secrets, ['WIDE'], 'a workflow-level env reaches every job');
  const inRun = readWorkflow(wf(' push', '  b:\n    runs-on: x\n    steps:\n      - run: |\n          # ${{ secrets.IN_SHELL }}\n          echo "#" \'x\'\n')).jobs[0];
  assert.deepEqual(inRun.secrets, ['IN_SHELL'], 'GitHub evaluates an expression in a shell comment');
  assert.equal(one('    environment: release\n').environment, 'release');
  assert.equal(one('    environment: "release"\n').environment, 'release');
  assert.equal(one('    environment:\n      name: release\n      url: https://example.org\n').environment, 'release');
  const ex = one('    environment: ${{ inputs.env }}\n');
  assert.equal(ex.environment, null);
  assert.equal(ex.environmentExpr, true);
  const reusable = readWorkflow(wf(' push', '  call:\n    uses: ./.github/workflows/r.yml\n    secrets: inherit\n')).jobs[0];
  assert.equal(reusable.reusable, './.github/workflows/r.yml');
  assert.deepEqual(reusable.secrets, [ALL]);
  // A quote escaped inside a quoted scalar does not end it: the ` #` after it is text, not a comment.
  assert.deepEqual(one("    env:\n      K: 'it''s # ${{ secrets.HIDDEN_S }}'\n").secrets, ['HIDDEN_S'], 'a doubled single quote');
  assert.deepEqual(one('    env:\n      K: ${{ SECRETS.UPPER }}\n').secrets, ['UPPER'], 'context names ignore case');
  assert.deepEqual(one("    env:\n      K: ${{ format('{0}{1}', '}}', secrets.AFTER_BRACES) }}\n").secrets, ['AFTER_BRACES'], '}} inside a string does not close the expression');
  // An expression that spans lines is read whole.
  assert.deepEqual(one('    steps:\n      - run: |\n          echo ${{\n            secrets.SPLIT }}\n').secrets, ['SPLIT'], 'an expression over two lines');
  const two = readWorkflow(wf(' push', `${job('')}  other:\n    runs-on: x\n    steps:\n      - run: echo\n`)).jobs;
  assert.deepEqual(two.map((j) => j.id), ['build', 'other']);
});

test('readWorkflow: fails closed on what it does not read', () => {
  const rows = [
    [wf(' {push: {tags: [v*]}}', job('')), /flow mapping/, 'on as a flow mapping'],
    [wf('\n  push: {tags: [v*]}', job('')), /flow mapping/, 'an event as a flow mapping'],
    [wf('\n  push:\n    - tags', job('')), /holds a list/, 'a tag event holding a list'],
    [wf('\n  push: yes', job('')), /value this reader does not read/, 'an event with a scalar value'],
    [wf(' &on\n  push:', job('')), /anchor/, 'an anchor'],
    [wf('\n  push: *ev', job('')), /anchor, an alias/, 'an alias'],
    [wf('\n  push:\n    <<: *base', job('')), /merge key/, 'a merge key'],
    [wf(' push', job('    environment: {name: release}\n')), /flow value/, 'environment as a flow mapping'],
    [wf(' push', job('    environment:\n      url: https://x\n')), /no `name:`/, 'environment with no name'],
    [wf(' push', job('    environment: >\n      release\n')), /block scalar/, 'environment as a block scalar'],
    [wf(' push', '  build: {runs-on: x}\n'), /inline value/, 'a job as a flow mapping'],
    [wf(' push', '\tbuild:\n'), /tab/, 'a tab'],
    [`${wf(' push', job(''))}---\nname: y\n`, /second YAML document/, 'two documents'],
    [`name: x\njobs:\n${job('')}`, /no `on:`/, 'no on'],
    ['name: x\non: push\n', /no `jobs:`/, 'no jobs'],
    [wf(' push', ''), /holds no job/, 'no job'],
    [`on: push\non: create\njobs:\n${job('')}`, /more than one/, 'two on keys'],
    [wf('\n  - push: x', job('')), /list item/, 'a list item that is not an event'],
    [`name: x\n- y\non: push\njobs:\n${job('')}`, /top-level key/, 'a top-level line that is no key'],
    [wf(' push', job('    env: {K: *s}\n'), 'env: {A: &s "${{ secrets.PROD }}"}\n'), /anchor, an alias/, 'an anchor and an alias in flow mappings'],
    [wf(' push', job('    env:\n      K: [a, *s]\n')), /anchor, an alias/, 'an alias in a flow list'],
    [wf(' push', job('    env:\n      K: ${{ secrets.X\n')), /never closed/, 'an expression never closed'],
    [wf(' push', job('    env:\n      K: "a \\" # ${{ secrets.HIDDEN }}"\n')), /backslash escape/, 'an escaped quote'],
    [wf(' push', job('    environment: "productio\\x6e"\n')), /backslash escape/, 'an escape that spells production'],
    [wf(' push', job('    env:\n      K: "a\n        # ${{ secrets.HIDDEN }}"\n')), /goes on to the next line/, 'a double-quoted scalar over two lines'],
    [wf(' push', job("    env:\n      K: 'a\n        b # ${{ secrets.HIDDEN }}'\n")), /goes on to the next line/, 'a single-quoted scalar over two lines'],
    [wf('\n  workflow_dispatch: # manual\r  push:\r    tags: [v*]', job('')), /line break other than LF/, 'a lone CR'],
    [wf(' push', job('    env:\n      A: x\u0085    environment: production\n')), /line break other than LF/, 'NEL'],
    [wf(' push', job('    environment: release\n      candidate\n')), /goes on to the next line/, 'an environment name that goes on'],
    [wf(' push', job('    environment:\n      name: release\n        candidate\n')), /goes on to the next line/, 'a name: that goes on'],
    [wf(' push', job('    environment:\n      name:\n        production\n')), /no value on its line/, 'a name: on the next line'],
    [wf(' push', '  call:\n    uses: ./.github/workflows/r.yml\n    secrets:\n      inherit\n'), /value on the next line/, 'secrets: inherit on the next line'],
    [wf(' push\n  create', job('')), /goes on to the next line/, 'an on: value that goes on'],
    [wf(' push', job('    steps:\n      - run:\n          |\n          # ${{ secrets.HIDDEN }}\n')), /block indicator alone/, 'a block indicator on the next line'],
    [wf(' !!str push', job('')), /YAML tag/, 'a tag on on:'],
    [wf(' [!!str push]', job('')), /YAML tag/, 'a tag in a flow list'],
    [wf(' push', job('    environment: !!str production\n')), /YAML tag/, 'a tag on an environment'],
    [wf(' push', job('    steps:\n      - run: !!str |\n          echo\n')), /YAML tag/, 'a tag on a block scalar'],
  ];
  for (const [text, re, why] of rows) assert.throws(() => readWorkflow(text, 'w.yml'), re, why);
  // An alias-looking word inside a value is plain text, not an alias.
  assert.doesNotThrow(() => readWorkflow(wf(' push', job('    env:\n      G: ls *.txt && rm -f a*b\n'))));
  assert.doesNotThrow(() => readWorkflow(wf(' push', job("    if: ${{ !cancelled() && !contains(x, '*y') }}\n"))), 'a ! or a * inside an expression');
});

test('checkWorkflows: RL-2 and RL-3 on a scratch repository', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'release-tags-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, '.github/workflows');
  mkdirSync(dir, { recursive: true });
  const cfg = { releaseEnv: '^release$', productionEnv: 'production', productionSecrets: '^(DEPLOY_KEY|PROD_.*)$' };
  const put = (files) => {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, f), text);
    return checkWorkflows(root, cfg);
  };
  const fails = (out, id) => out.filter((r) => r.level === 'fail' && r.text.startsWith(`${id}:`)).map((r) => r.text);
  const sign = (body) => wf('\n  push:\n    tags: [v*]', job(body));

  let out = put({ 'ci.yml': wf('\n  push:\n    branches: [main]', job('    env:\n      K: ${{ secrets.DEPLOY_KEY }}\n    environment: production\n')) });
  assert.deepEqual([...fails(out, 'RL-2'), ...fails(out, 'RL-3')], [], 'a workflow no tag starts is not judged');

  out = put({ 'tag.yml': sign('    environment: release\n    env:\n      S: ${{ secrets.SIGNING_KEY }}\n') });
  assert.deepEqual([...fails(out, 'RL-2'), ...fails(out, 'RL-3')], [], 'the release environment, a release secret');

  out = put({ 'tag.yml': sign('    env:\n      S: ${{ secrets.SIGNING_KEY }}\n') });
  assert.match(fails(out, 'RL-2')[0], /outside any environment/);

  out = put({ 'tag.yml': sign('    environment: staging\n    env:\n      S: ${{ secrets.SIGNING_KEY }}\n') });
  assert.match(fails(out, 'RL-2')[0], /does not match/);

  out = put({ 'tag.yml': sign('    environment: ${{ inputs.e }}\n    env:\n      S: ${{ secrets.SIGNING_KEY }}\n') });
  assert.match(fails(out, 'RL-2')[0], /expression/);
  assert.match(fails(out, 'RL-3')[0], /expression/);

  out = put({ 'tag.yml': sign('    environment: Production\n') });
  assert.match(fails(out, 'RL-3')[0], /the production environment/, 'names are case-insensitive, and no secret is needed: OIDC binds to the environment');

  out = put({ 'tag.yml': sign('    environment: release\n    env:\n      K: ${{ secrets.deploy_key }}\n') });
  assert.match(fails(out, 'RL-3')[0], /production secret\(s\) DEPLOY_KEY/);

  out = put({ 'tag.yml': sign('    environment: Release\n    env:\n      S: ${{ secrets.SIGNING_KEY }}\n') });
  assert.deepEqual(fails(out, 'RL-2'), [], 'environment names ignore case');

  // A reusable workflow a tag job calls is judged as a tag job, with the secrets its caller hands it.
  const call = (body) => wf('\n  push:\n    tags: [v*]', `  call:\n    uses: ./.github/workflows/deploy.yml\n${body}`);
  const callee = (body) => wf('\n  workflow_call:', job(body));
  out = put({ 'tag.yml': call(''), 'deploy.yml': callee('    environment: production\n') });
  assert.match(fails(out, 'RL-3')[0], /tag\.yml.*→ .*deploy\.yml, job build runs in production/, 'a called job in production, no secret passed');
  out = put({ 'tag.yml': call('    secrets: inherit\n'), 'deploy.yml': callee('    environment: release\n') });
  assert.match(fails(out, 'RL-3')[0], /every secret/, 'inherit hands every secret down');
  out = put({ 'tag.yml': call('    secrets:\n      key: ${{ secrets.STORE_KEY }}\n'), 'deploy.yml': callee('    env:\n      K: ${{ secrets.key }}\n') });
  assert.match(fails(out, 'RL-2')[0], /deploy\.yml, job build reads a secret outside any environment/, 'a secret passed down');
  out = put({ 'tag.yml': call('    secrets:\n      key: ${{ secrets.STORE_KEY }}\n'), 'deploy.yml': callee('    environment: release\n    env:\n      K: ${{ secrets.key }}\n') });
  assert.deepEqual([...fails(out, 'RL-2'), ...fails(out, 'RL-3')], [], 'a secret passed down to the release environment');
  out = put({ 'tag.yml': call('') });
  assert.match(fails(out, 'RL-2')[0], /is not there/, 'a called workflow that is missing');
  out = put({ 'tag.yml': wf('\n  push:\n    tags: [v*]', '  call:\n    uses: some-org/ci/.github/workflows/deploy.yml@v1\n') });
  assert.match(fails(out, 'RL-3')[0], /cannot read/, 'a workflow of another repository');

  out = put({ 'any.yml': wf(' push', job('    env:\n      K: ${{ secrets.PROD_DB }}\n')) });
  assert.equal(fails(out, 'RL-2').length, 1, 'push with no filter starts on a tag');
  assert.equal(fails(out, 'RL-3').length, 1);

  out = put({ 'bad.yml': 'on: {push: {}}\njobs:\n  a:\n    runs-on: x\n' });
  assert.match(fails(out, 'RL-2')[0], /cannot tell whether a tag starts it/, 'an unreadable workflow fails');

  out = put({ 'ok.yml': wf(' push', job('')) });
  assert.ok(out.some((r) => r.level === 'ok' && /RL-2: .*1 a tag can start/.test(r.text)));
  out = checkWorkflows(root, { ...cfg, productionSecrets: '^$' });
  assert.ok(out.some((r) => r.level === 'note' && /PRODUCTION_SECRETS_RE is \^\$/.test(r.text)));
});

test('shown: nothing of the file starts a workflow command or a control sequence', () => {
  assert.equal(shown('a\n::error::x\u001b[31m'), 'a?::error::x??31m');
  assert.equal(shown('x'.repeat(300)).length, 120);
});
