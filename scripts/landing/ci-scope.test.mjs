// node --test scripts: CI starts only the suites a change set needs, by the rules of ci-scope.mjs (R163).

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { globSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { isWords, scope, suitesFor } from './ci-scope.mjs';

test('each path picks its suites', () => {
  const all = ['node', 'ui', 'screen'];
  const cases = [
    ['src/store/store.ts', all], ['ui/App.tsx', all], ['package.json', all], ['.github/workflows/ci.yml', all], ['native/src/lib.rs', all],
    ['tests/ui/i18n.check.ts', ['ui']], ['tests/screen/run.ts', ['screen']], ['tests/node/lib.test.ts', ['node']],
    ['tests/fixtures/claude/chat.jsonl', all], ['docs/product-map.md', []], ['docs/design.md', []], ['src/README.md', []],
    ['scripts/landing/land.mjs', []], ['scripts/landing/land.test.mjs', []], ['scripts/landing/ci-scope.mjs', all], ['scripts/numbers.mjs', all],
    ['installer/windows/faber.nsi', ['node']], ['scripts/release/prove-install.mjs', ['node']], ['installer/package.json', all], ['scripts/dist.mjs', all],
  ];
  for (const [path, want] of cases) assert.deepEqual(suitesFor(path), want, path);
});

test('docs/ and .md files are words', () => {
  for (const file of ['docs/roadmap.md', 'docs/history/research/probe.json', 'README.md', 'ui/locales/README.md']) assert.ok(isWords(file), file);
  for (const file of ['ui/App.tsx', 'package.json', 'mdfile', 'docs.ts']) assert.ok(!isWords(file), file);
});

test('a change set adds its suites together, words need nothing and an empty set runs everything', () => {
  assert.deepEqual(scope(['ui/App.tsx', 'README.md']), { lints: true, node: true, ui: true, screen: true });
  assert.deepEqual(scope(['tests/node/a.test.ts', 'tests/ui/a.check.ts']), { lints: true, node: true, ui: true, screen: false });
  assert.deepEqual(scope(['tests/ui/a.check.ts']), { lints: true, node: false, ui: true, screen: false });
  assert.deepEqual(scope(['docs/roadmap.md', 'AGENTS.md']), { lints: false, node: false, ui: false, screen: false });
  assert.deepEqual(scope([]), { lints: true, node: true, ui: true, screen: true });
});

test('the queue and release scripts and the scripts tests run the lints only, which run those tests', () => {
  for (const file of ['scripts/landing/land.mjs', 'scripts/tasks.mjs', 'scripts/release/channel.mjs', 'scripts/landing/pace.mjs', 'scripts/landing/direction.mjs', 'scripts/bench/faber-turn.test.mjs', 'scripts/bench/light.test.mjs']) {
    assert.ok(!isWords(file), file);
    assert.deepEqual(scope([file, 'docs/dev/workflow.md']), { lints: true, node: false, ui: false, screen: false }, file);
  }
  // Every scripts test the lints job runs is in the rule, and no script a suite or the runner reads is.
  for (const file of globSync('scripts/**/*.test.mjs', { cwd: fileURLToPath(new URL('../..', import.meta.url)) })) {
    assert.deepEqual(suitesFor(file), [], file);
  }
  for (const file of ['scripts/landing/base.mjs', 'scripts/landing/owed.mjs', 'scripts/landing/ci-scope.mjs', 'scripts/docs.mjs', 'scripts/numbers.mjs', 'scripts/release/release-notes.mjs', 'scripts/screens/shots.mjs', 'scripts/checks/woff2-only.mjs', 'scripts/evals/persona-eval.mjs']) {
    assert.deepEqual(suitesFor(file), ['node', 'ui', 'screen'], file);
  }
});

test('the command reads the list from its input and prints one output line per decision', () => {
  const script = fileURLToPath(new URL('./ci-scope.mjs', import.meta.url));
  const run = (input) => spawnSync(process.execPath, [script], { input, encoding: 'utf8' }).stdout;
  assert.equal(run('docs/roadmap.md\r\nui/App.tsx\r\n'), 'lints=true\nnode=true\nui=true\nscreen=true\n');
  assert.equal(run(''), 'lints=true\nnode=true\nui=true\nscreen=true\n');
});

test('bad documents stop a landing, and no suite waits for them', () => {
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const job = (name) => ci.split(`\n  ${name}:\n`)[1]?.split(/\n  [a-z][\w-]*:/)[0] ?? '';
  assert.match(job('docs'), /node scripts\/docs\.mjs/);
  for (const name of ['checks', 'node', 'ui', 'screen', 'docs']) assert.match(job(name), /^    needs: changes$/m, name);
  const gate = job('gate');
  assert.match(gate, /needs: \[changes, docs,/);
  assert.match(gate, /DOCS: \$\{\{ needs\.docs\.result \}\}/);
  assert.match(gate, /\[ "\$DOCS" = success \].*exit 1/);
});

test('CI jobs inherit only repository content reads', () => {
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  assert.equal(ci.match(/^permissions:[^\n]*(?:\n  [^\n]+)*/m)?.[0], 'permissions:\n  contents: read');
  const main = ci.split('\n  main:')[1].split('\n  revert:')[0];
  assert.match(main, /    permissions:\n      contents: write\n      actions: write\n/);
});

test('shared-base proofs have their own groups while obsolete PR and queue runs still cancel', () => {
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const concurrency = ci.split('\nconcurrency:\n')[1].split('\njobs:')[0];
  assert.match(concurrency, /group: ci-\$\{\{ github\.ref \}\}-\$\{\{ \(github\.event_name == 'pull_request' \|\| startsWith\(github\.ref, 'refs\/heads\/queue\/'\)\) && 'latest' \|\| github\.run_id \}\}/);
  assert.match(concurrency, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \|\| startsWith\(github\.ref, 'refs\/heads\/queue\/'\) \}\}/);
});

test('a landing on top of an unproven one checks what both changed, and everything when main is unproven too', () => {
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const body = ci.split('      - id: decide\n')[1].split('        run: |\n')[1].split('\n\n  #')[0].split('\n').map((line) => line.slice(10)).join('\n');
  const gitPath = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout.trim();
  const bash = process.platform === 'win32' ? path.resolve(gitPath, '../../../bin/bash.exe') : '/bin/bash';
  const [before, head, main] = ['b', 'a', 'c'].map((letter) => letter.repeat(40));
  // `gh api <address> …` and the few jq words the step uses, without the network.
  const mock = `
    files() { printf '{"status":"ahead","merge_base_commit":{"sha":"%s"},"files":[%s]}' "$1" "$2"; }
    gh() { case "$2" in
      *"/compare/${before}...${head}") files ${before} '{"filename":"tests/ui/a.check.ts"}' ;;
      *"/compare/main...${head}") files ${main} '{"filename":"tests/ui/a.check.ts"},{"filename":"tests/node/b.test.ts"}' ;;
      *"head_sha=$GREEN&"*) echo 1 ;;
      *) echo 0 ;;
    esac; }
    jq() { node -e 'const at = process.argv.at(-1); const d = JSON.parse(require("fs").readFileSync(0));
      console.log(at === ".status" ? d.status : at === ".merge_base_commit.sha" ? d.merge_base_commit.sha : at === ".files | length" ? d.files.length : d.files.map((f) => f.filename).join("\\n"))' -- "$@"; }
  `;
  const run = (green) => {
    const result = spawnSync(bash, ['--noprofile', '--norc', '-c', mock + body], {
      cwd: fileURLToPath(new URL('../..', import.meta.url)), encoding: 'utf8',
      env: { ...process.env, GREEN: green, EVENT: 'push', BEFORE: before, HEAD: head, GITHUB_REF: 'refs/heads/dev', GITHUB_REPOSITORY: 'owner/repo', GITHUB_OUTPUT: '/dev/null' },
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.split('\n').filter((line) => /=(true|false)$/.test(line)).join(' ');
  };
  assert.equal(run(before), 'lints=true node=false ui=true screen=false');
  assert.equal(run(main), 'lints=true node=true ui=true screen=false');
  assert.equal(run('none'), 'lints=true node=true ui=true screen=true');
});

test('main only ever moves forward', () => {
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const main = ci.split('\n  main:\n')[1].split(/\n  [a-z][\w-]*:/)[0];
  assert.match(main, /if ! git push origin "\$GITHUB_SHA:refs\/heads\/main"; then\n\s+#.*\n\s+git fetch --quiet origin main\n\s+if git merge-base --is-ancestor "\$GITHUB_SHA" origin\/main; then exit 0; fi/);
  assert.doesNotMatch(main, /git push.*--force/);
});

test('a green workflow change asks for finish instead of splitting and rechecking it', (t) => {
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const report = ci.split('\n  report:')[1].split('\n  train:')[0];
  assert.match(report, /GATE: \$\{\{ needs\.gate\.result \}\}/);
  const body = report.split('        run: |\n')[1].split('\n  #')[0].split('\n').map((line) => line.slice(10)).join('\n');
  const gitPath = spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout.trim();
  const bash = process.platform === 'win32' ? path.resolve(gitPath, '../../../bin/bash.exe') : '/bin/bash';
  const root = realpathSync(tmpdir());
  const work = mkdtempSync(path.join(root, 'faber-report-'));
  t.after(() => { if (path.dirname(realpathSync(work)) === root) rmSync(work, { recursive: true }); });
  const mock = `
    git() { case "$1" in
      log) echo head ;; show) echo "'--split' '--train'" ;;
      fetch) if [ "$CASE" = fetch_error ]; then return 2; fi ;;
      diff) if [ "$CASE" = diff_error ]; then return 2; elif [ "$CASE" != other ] && [ "$CASE" != landed ]; then echo .github/workflows/ci.yml; fi ;;
      ls-remote) if [ "$CASE" = remote_error ]; then return 2; elif [ "$CASE" = stale ]; then printf 'other\\trefs/heads/queue/pr-7\\n'; else printf '%s\\trefs/heads/queue/pr-7\\n' "$GITHUB_SHA"; fi ;;
      merge-base) if [ "$CASE" = merge_error ]; then return 2; fi; [ "$CASE" = landed ] ;;
    esac; }
    gh() { echo "gh:$*"; }
    node() { echo "node:$*"; if [ "$CASE" = landed ] && [[ "$*" = *--split* ]]; then return 3; fi; }
  `;
  const run = (which, gate = 'success') => {
    const result = spawnSync(bash, ['--noprofile', '--norc', '-c', mock + body], {
      cwd: work, encoding: 'utf8', env: { ...process.env, CASE: which, GATE: gate, GITHUB_REF: 'refs/heads/queue/pr-7',
        GITHUB_SHA: 'abc123', GITHUB_REPOSITORY: 'owner/repo', GITHUB_RUN_ID: '1', RUNNER_TEMP: '.', RUN: 'run', FAILED: 'checks failed' },
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const ready = run('workflow');
  assert.match(ready, /Checks passed; finish: node scripts\/landing\/land\.mjs 7 --finish/);
  assert.doesNotMatch(ready, /node:.*--split/);
  assert.match(ready, /node:.*--train/);
  const stale = run('stale');
  assert.doesNotMatch(stale, /gh:/);
  assert.doesNotMatch(stale, /node:.*--split/);
  assert.doesNotMatch(run('landed'), /gh:/);
  for (const out of [run('workflow', 'failure'), run('other')]) {
    assert.match(out, /node:.*--split/);
    assert.doesNotMatch(out, /Checks passed; finish/);
  }
  for (const state of ['fetch_error', 'diff_error', 'remote_error', 'merge_error']) {
    const out = run(state);
    assert.match(out, /node:.*--split/, state);
    assert.match(out, /gh:api.*state=failure/, state);
    assert.doesNotMatch(out, /Checks passed; finish/, state);
  }
});

test('a runner GitHub never provided retries once and never blames riders (41518314073)', async () => {
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const script = (section) => {
    const lines = section.split('          script: |\n')[1].split('\n');
    const end = lines.findIndex((line) => line.trim() && !line.startsWith('            '));
    return lines.slice(0, end < 0 ? lines.length : end).map((line) => line.slice(12)).join('\n');
  };
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const detect = new AsyncFunction('github', 'context', 'core', script(ci.split('\n  gate:')[1]));
  const retry = new AsyncFunction('github', 'context', 'core', 'process', script(ci.split('\n  report:')[1]));
  const context = { repo: { owner: 'owner', repo: 'repo' }, runId: 1, ref: 'refs/heads/queue/pr-1' };
  let unavailable, dispatched;
  const summaries = [];
  const core = {
    setOutput: (_, value) => { unavailable = value; }, warning: () => {},
    summary: { addRaw: (value) => { summaries.push(value); return { write: async () => {} }; } },
  };
  const jobs = [{ name: 'Node tests (1/3)', runner_id: 0, steps: [],
    conclusion: 'cancelled', check_run_url: 'https://api.github.com/repos/owner/repo/check-runs/42' }];
  let annotations = [{ message: 'The job was not acquired by Runner of type hosted even after multiple attempts' }];
  const github = {
    rest: { actions: { listJobsForWorkflowRun: 'jobs', createWorkflowDispatch: async (args) => { dispatched = args; } },
      checks: { listAnnotations: 'annotations' } },
    paginate: async (route) => route === 'jobs' ? jobs : annotations,
  };
  await detect(github, context, core);
  assert.equal(unavailable, 'true', 'actual cancelled/runner_id=0 incident must not blame code');
  for (const name of ['changes', 'docs', 'Lint, types, docs, build', 'Screen checks (1/3)', 'Screen scenarios (2/8)', 'Proofs (1/2)']) {
    jobs[0].name = name;
    await detect(github, context, core);
    assert.equal(unavailable, 'true', name);
  }
  jobs[0].name = 'Node tests (1/3)';
  await retry(github, context, core, { env: { GITHUB_RUN_ATTEMPT: '1' } });
  assert.deepEqual(dispatched, { ...context.repo, workflow_id: 'ci.yml', ref: 'queue/pr-1', inputs: { runner_retry: 'true' } });
  dispatched = undefined;
  await retry(github, context, core, { env: { RUNNER_RETRY: 'true', GITHUB_RUN_ATTEMPT: '1' } });
  assert.equal(dispatched, undefined, 'capacity outages must not loop');
  await retry(github, context, core, { env: { GITHUB_RUN_ATTEMPT: '2' } });
  assert.equal(dispatched, undefined, 'manual reruns must not reset the retry budget');
  assert.match(summaries.join('\n'), /Train held for infrastructure; no rider is blamed/);
  annotations = [{ message: 'Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.' }];
  await detect(github, context, core);
  assert.equal(unavailable, 'false', 'a capacity notice alone is not proof of an unacquired job');
  jobs[0].runner_id = 7;
  jobs[0].steps = [{ name: 'node --test', conclusion: 'failure' }];
  annotations = [{ message: 'The job was not acquired by Runner of type hosted even after multiple attempts' }];
  await detect(github, context, core);
  assert.equal(unavailable, 'false', 'started code failures still blame/split normally');
  github.paginate = async () => { throw new Error('API unavailable'); };
  await detect(github, context, core);
  assert.equal(unavailable, 'true', 'unreadable infrastructure evidence must not blame riders');
  assert.match(ci, /RUNNER_UNAVAILABLE.*steps\.runner\.outputs\.unavailable/);
  assert.match(ci, /\[ "\$RUNNER_UNAVAILABLE" != true \] \|\| .*exit 1/);
  const report = ci.split('\n  report:')[1].split('\n  train:')[0];
  assert.equal(report.match(/if: needs\.gate\.outputs\.runner_unavailable != 'true'/g).length, 3,
    'checkout, setup and blame/split are skipped on infrastructure failure');
});
