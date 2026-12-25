import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { commandTokens, confirm, declared, parseDeclared, view, viewIn } from '../../../src/projects/project/checks.ts';
import type { Project } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';

const base = temporaryFolder('project-checks');
const folder = (name: string, files: Record<string, string> = {}): string => {
  const root = join(base, name);
  mkdirSync(root, { recursive: true });
  for (const [path, text] of Object.entries(files)) writeFileSync(join(root, path), text);
  return root;
};
const project = (path: string): Project => ({ id: 'p1', name: 'P', path }) as Project;
const proof = (...commands: string[]): string => `## Proof commands\n\`\`\`\n${commands.join('\n')}\n\`\`\``;
const AGENTS = '# Guide\n\nSome text.\n\n## Rules\n\n```\nnot a proof\n```\n\n## Proof commands\n\nAll exit 0 before any commit:\n\n```bash\nnpm run lint\n# a comment\n$ cargo fmt --all --check\ncargo clippy --workspace -- -D warnings && cargo t\n```\n\n## Stack\n\n```\nignored\n```\n';

test('the declared list is the code block under the proof commands heading', () => {
  assert.deepEqual(parseDeclared(AGENTS), ['npm run lint', 'cargo fmt --all --check', 'cargo clippy --workspace -- -D warnings', 'cargo t']);
  assert.deepEqual(parseDeclared('# Proof\n```\nnpm test\n```'), [], 'the heading must say proof commands');
  assert.deepEqual(parseDeclared('## Proof commands\nno block here\n## Next\n```\nx\n```'), []);
  assert.deepEqual(parseDeclared('### proof commands (CI)\n```\nmake test\n```'), ['make test']);
});

test('a command is plain words naming a program, not a path or a shell line', () => {
  assert.deepEqual(commandTokens('cargo test --workspace'), ['cargo', 'test', '--workspace']);
  const long = ['x'.repeat(513), Array(33).fill('a').join(' ')];
  for (const bad of ['', '   ', 'cargo test | tee out', 'npm test > log', 'echo $HOME', './run.sh', 'C:\\tools\\x.exe a', 'a/b c', 'x "quoted"', 'rm -rf *', 'a & b', 'a\u0007b', 'a ^b', '%x% a', ...long])
    assert.equal(commandTokens(bad), null, JSON.stringify(bad));
});

test('the declared list falls back to the detected default', async () => {
  const detected = async (name: string, files: Record<string, string>, ...commands: string[]) =>
    assert.deepEqual(await declared(folder(name, files)), { commands, source: 'detected' });
  assert.deepEqual(await declared(folder('none')), { commands: [], source: 'none' });
  await detected('node', { 'package.json': '{"scripts":{"test":"vitest"}}' }, 'npm test');
  const scripts = { test: 'echo "Error: no test specified" && exit 1', typecheck: 'tsc --noEmit', lint: 'eslint .', build: 'vite build' };
  await detected('multi', { 'package.json': JSON.stringify({ scripts }), 'Cargo.toml': '[package]' }, 'npm run typecheck', 'npm run lint', 'npm run build', 'cargo test');
  await detected('py', { 'pyproject.toml': "[tool.pytest.ini_options]\naddopts = '-q'\n" }, 'pytest');
  await detected('go', { 'go.mod': 'module example.com/app\n' }, 'go test ./...');
  await detected('mk', { Makefile: 'all:\n\techo hi\ntest:\n\techo ok\n' }, 'make test');
  assert.deepEqual(await declared(folder('mkvar', { Makefile: 'test := 1\n' })), { commands: [], source: 'none' }, 'a variable is no target');
  assert.ok((await view(project(join(base, 'node')))).autoFound, 'safe detected checks are marked so');
  assert.equal((await declared(folder('agents', { 'AGENTS.md': AGENTS, 'package.json': '{"scripts":{"test":"x"}}' }))).source, 'agents');
  assert.deepEqual(await declared(folder('claude', { 'AGENTS.md': 'no proof here', 'CLAUDE.md': proof('make check') })), { commands: ['make check'], source: 'claude' });
});

test('an unconfirmed proof shows the declared list and a changed one asks again', async () => {
  const root = folder('trust', { 'AGENTS.md': proof('npm test') });
  const mine = project(root);
  const shown = await view(mine);
  assert.deepEqual([shown.confirmed, shown.changed, shown.commands, shown.autoFound], [false, false, ['npm test'], false]);

  // The owner confirms an edited list; it is what runs.
  const edited = await confirm(mine, ['npm test', 'npm run lint'], [], ['npm test']);
  assert.deepEqual([(await view(edited)).commands, (await view(edited)).confirmed], [['npm test', 'npm run lint'], true]);

  // A list that needs a shell is never saved.
  await assert.rejects(confirm(mine, ['npm test | tee x'], [], ['npm test']), { message: 'reason.proof.command' });
  await assert.rejects(confirm(mine, [], [], ['npm test']), { message: 'reason.proof.command' });

  // The project's declaration changes: the confirmation no longer holds.
  writeFileSync(join(root, 'AGENTS.md'), proof('npm test', 'npm run e2e'));
  const again = await view(edited);
  assert.deepEqual([again.confirmed, again.changed, again.commands], [false, true, ['npm test', 'npm run e2e']]);
  await assert.rejects(confirm(mine, ['npm test | tee x'], [], ['npm test']), { message: 'reason.proof.declaredChanged' }, 'the stale list is told first');
});

test('the setup is part of the confirmation and a change asks again', async () => {
  const root = folder('setup', { 'AGENTS.md': proof('npm test'), 'package.json': '{}' });
  const first = await confirm(project(root), ['npm test'], [], ['npm test']);
  assert.deepEqual([(await view(first)).confirmed, (await view(first)).setup], [true, []]);
  // A lock file appears: npm ci would now run, which the owner never saw.
  writeFileSync(join(root, 'package-lock.json'), '{}');
  assert.deepEqual([(await view(first)).confirmed, (await view(first)).changed], [false, true]);
  await assert.rejects(confirm(first, ['npm test'], [], ['npm test']), { message: 'reason.proof.setupChanged' });
  const again = await confirm(first, ['npm test'], ['npm ci'], ['npm test']);
  assert.deepEqual([(await view(again)).confirmed, (await view(again)).setup], [true, ['npm ci']]);
  // A confirmation saved before the setup was part of it asks again.
  const old = { ...again, proof: { declared: ['npm test'], commands: ['npm test'] } } as Project;
  assert.equal((await view(old)).confirmed, false);
});

test('a copy keeps the confirmed list when its own lock file adds a setup line', async () => {
  const files = { 'AGENTS.md': proof('cargo test'), 'Cargo.toml': '[package]' };
  const root = folder('person', files);
  const mine = ['cargo test', 'cargo fmt --check'];
  const saved = await confirm(project(root), mine, [], ['cargo test']);
  // The copy's build made a gitignored lock file: it fetches first, and still passes the person's whole list.
  const copy = folder('copy', { ...files, 'Cargo.lock': '' });
  const inside = await viewIn(saved, copy);
  assert.deepEqual([inside.confirmed, inside.commands, inside.setup], [true, mine, ['cargo fetch']]);
  // The person's folder gets a lock file the person never saw: that asks again, in the copy too.
  writeFileSync(join(root, 'Cargo.lock'), '');
  assert.equal((await viewIn(saved, copy)).confirmed, false);
});
