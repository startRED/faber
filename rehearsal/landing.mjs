// A rehearsal of ci.yml's landing jobs (main, revert, land). The shell text of each job is read from ci.yml and run as it
// is, but `origin` is a bare repository made on this machine and `gh` is a stand-in that prints what it was asked. No
// token is given to it, so nothing here can reach dev, main or a queue branch on GitHub. Runs only on a hosted machine.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';

assert.equal(process.env.GITHUB_ACTIONS, 'true', 'only on a hosted machine: elsewhere the real gh would answer');
assert.ok(!process.env.GH_TOKEN && !process.env.GITHUB_TOKEN, 'no token may be here');
const source = process.cwd();
const base = join(process.env.RUNNER_TEMP, 'rehearsal');
const ci = readFileSync('.github/workflows/ci.yml', 'utf8').replaceAll('\r\n', '\n');

/** The last `run: |` block of a job. */
function script(job) {
  const block = ci.split(new RegExp(`^  ${job}:\\n`, 'm'))[1].split(/^ {2}(?=[a-z_-]+:$)/m)[0];
  const lines = block.split(/^ +run: \|\n/m).at(-1).split('\n');
  const indent = lines[0].length - lines[0].trimStart().length;
  const taken = [];
  for (const line of lines) {
    if (line && line.length - line.trimStart().length < indent) break;
    taken.push(line.slice(indent));
  }
  return taken.join('\n');
}

const FAKE_GH = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_GH_LOG, args.join(' ').replace(/\\n/g, ' ') + '\\n');
const fake = JSON.parse(fs.readFileSync(process.env.FAKE_GH_ANSWERS, 'utf8'));
const asked = args.join(' ');
const found = fake.find(([part]) => asked.includes(part));
if (found) process.stdout.write(typeof found[1] === 'string' ? found[1] : JSON.stringify(found[1]));
`;

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function world(name) {
  const at = join(base, name);
  const origin = join(at, 'origin.git');
  const work = join(at, 'work');
  const bin = join(at, 'bin');
  mkdirSync(bin, { recursive: true });
  execFileSync('git', ['init', '--quiet', '--bare', origin]);
  git(source, 'push', '--quiet', origin, 'HEAD:refs/heads/dev', 'HEAD:refs/heads/main');
  const pushes = join(at, 'pushes.log');
  writeFileSync(join(origin, 'hooks/pre-receive'), `#!/bin/sh\nwhile read old new ref; do echo "$ref $old $new" >> '${pushes}'; done\n`);
  chmodSync(join(origin, 'hooks/pre-receive'), 0o755);
  execFileSync('git', ['clone', '--quiet', '--branch', 'dev', origin, work]);
  git(work, 'config', 'user.name', 'rehearsal');
  git(work, 'config', 'user.email', 'rehearsal@invalid');
  writeFileSync(join(bin, 'gh'), FAKE_GH);
  chmodSync(join(bin, 'gh'), 0o755);
  writeFileSync(pushes, '');
  const w = {
    work,
    ref: (ref) => spawnSync('git', ['-C', origin, 'rev-parse', '--verify', '-q', ref], { encoding: 'utf8' }).stdout.trim(),
    commit(file, message) {
      writeFileSync(join(work, file), `${message}\n`);
      git(work, 'add', file);
      git(work, 'commit', '--quiet', '-m', message);
      return git(work, 'rev-parse', 'HEAD');
    },
    push: (...refs) => git(work, 'push', '--quiet', 'origin', ...refs),
    git: (...args) => git(work, ...args),
    run(job, { sha, ref, answers = [], env = {} }) {
      assert.equal(git(work, 'remote', 'get-url', 'origin'), origin, 'origin must be the repository of this machine');
      writeFileSync(join(at, 'answers.json'), JSON.stringify(answers));
      writeFileSync(join(at, 'gh.log'), '');
      writeFileSync(pushes, '');
      git(work, 'checkout', '--quiet', '--detach', sha);
      const done = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script(job)], {
        cwd: work,
        encoding: 'utf8',
        env: {
          ...process.env, ...env, GITHUB_SHA: sha, GITHUB_REF: ref, GITHUB_REPOSITORY: 'rehearsal/nothing', GITHUB_RUN_ID: '1',
          RUNNER_TEMP: at, PATH: `${bin}${delimiter}${process.env.PATH}`, FAKE_GH_LOG: join(at, 'gh.log'), FAKE_GH_ANSWERS: join(at, 'answers.json'),
        },
      });
      console.log(done.stdout + done.stderr);
      for (const line of readFileSync(pushes, 'utf8').split('\n').filter(Boolean)) console.log(`DRY push (this machine only): ${line}`);
      for (const line of readFileSync(join(at, 'gh.log'), 'utf8').split('\n').filter(Boolean)) console.log(`DRY gh ${line}`);
      return { status: done.status, gh: readFileSync(join(at, 'gh.log'), 'utf8') };
    },
  };
  return w;
}

const results = [];
function scenario(name, body) {
  console.log(`::group::${name}`);
  let failed = '';
  try {
    body(world(name.replace(/\W+/g, '-')));
  } catch (error) {
    failed = error.message;
    console.log(error.stack);
  }
  console.log('::endgroup::');
  results.push(`${failed ? 'FAIL' : 'ok'} ${name}${failed ? `: ${failed.split('\n')[0]}` : ''}`);
}

scenario('main follows a green dev commit', (w) => {
  const green = w.commit('green.txt', 'fix: green');
  w.push(`${green}:refs/heads/dev`);
  assert.equal(w.run('main', { sha: green, ref: 'refs/heads/dev' }).status, 0);
  assert.equal(w.ref('main'), green);
});

scenario('a red commit on a green parent is reverted', (w) => {
  const green = w.commit('green.txt', 'fix: green');
  const red = w.commit('red.txt', 'fix: red');
  w.push(`${red}:refs/heads/dev`);
  const failed = { name: 'Node tests (1/3)', conclusion: 'failure', runner_id: 1, steps: [{ conclusion: 'failure' }] };
  const done = w.run('revert', {
    sha: red,
    ref: 'refs/heads/dev',
    env: { RUNNER_UNAVAILABLE: 'false' },
    answers: [
      ['actions/runs/1/jobs', [{ jobs: [failed] }]],
      [`head_sha=${green}`, { workflow_runs: [{ id: 2, head_sha: green, event: 'push' }] }],
      ['actions/runs/2/jobs', { jobs: [{ name: 'gate', conclusion: 'success' }] }],
    ],
  });
  assert.equal(done.status, 0);
  const tip = w.ref('dev');
  assert.notEqual(tip, red);
  w.git('fetch', '--quiet', 'origin', 'dev');
  assert.match(w.git('show', '-s', '--format=%B', tip), new RegExp(`^revert: fix: red[\\s\\S]*Reverts: ${red}`));
  assert.equal(w.git('rev-parse', `${tip}^{tree}`), w.git('rev-parse', `${green}^{tree}`));
  assert.match(done.gh, /workflow run ci\.yml --ref dev/);
});

scenario('a queued commit on top of dev lands, and main with it', (w) => {
  const queued = w.commit('queued.txt', 'fix: queued');
  w.push(`${queued}:refs/heads/queue/try`);
  assert.equal(w.run('land', { sha: queued, ref: 'refs/heads/queue/try' }).status, 0);
  assert.equal(w.ref('dev'), queued);
  assert.equal(w.ref('main'), queued);
  assert.equal(w.ref('queue/try'), '');
});

scenario('a queued commit whose base moved is rebased and checked again', (w) => {
  const start = w.git('rev-parse', 'HEAD');
  const queued = w.commit('queued.txt', 'fix: queued');
  w.push(`${queued}:refs/heads/queue/try`);
  w.git('checkout', '--quiet', '--detach', start);
  const other = w.commit('other.txt', 'fix: other');
  w.push(`${other}:refs/heads/dev`);
  const done = w.run('land', { sha: queued, ref: 'refs/heads/queue/try' });
  assert.equal(done.status, 0);
  assert.equal(w.ref('dev'), other, 'dev waits for the new check');
  assert.notEqual(w.ref('queue/try'), queued);
  assert.match(done.gh, /workflow run ci\.yml --ref queue\/try/);
});

scenario('a queued pull request lands through the landing script of dev', (w) => {
  const base = w.git('rev-parse', 'HEAD');
  const head = w.commit('change.txt', 'work in progress');
  w.push(`${head}:refs/heads/feature`);
  w.git('checkout', '--quiet', '--detach', base);
  const squash = w.commit('change.txt', `fix: change (#7)\n\nPull-request: #7\nPull-request-head: ${head}`);
  w.push(`${squash}:refs/heads/queue/pr-7`);
  const done = w.run('land', {
    sha: squash,
    ref: 'refs/heads/queue/pr-7',
    answers: [
      ['pr view', { state: 'OPEN', isCrossRepository: false, baseRefName: 'dev', headRefName: 'feature', headRefOid: head }],
      ['run list', []],
    ],
  });
  assert.equal(done.status, 0);
  assert.equal(w.ref('dev'), squash);
  assert.equal(w.ref('feature'), squash);
  assert.equal(w.ref('queue/pr-7'), '');
});

const report = results.join('\n');
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
process.exitCode = results.some((line) => line.startsWith('FAIL')) || !existsSync(base) ? 1 : 0;
