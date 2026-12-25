import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { commandOf, confirm, confirmed, declared, seen, stampOf } from '../../../src/projects/project/run_app.ts';
import type { Project } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';

const base = temporaryFolder('run-app');
const made = (name: string, scripts?: Record<string, string>) => {
  const root = join(base, name);
  mkdirSync(root);
  const write = (path: string, text: string | Uint8Array): void => writeFileSync(join(root, path), text);
  const declare = (all: Record<string, string>): void => write('package.json', JSON.stringify({ scripts: all }));
  if (scripts) declare(scripts);
  const found = async () => (await declared(root)) ?? assert.fail('nothing declared');
  return { root, write, declare, command: async () => commandOf(await found()), stamp: async () => stampOf(await found(), root), project: { id: 'p', name: 'P', path: root } as Project };
};

test('finds the preferred script and lockfile and asks again when the declaration changes', async () => {
  const app = made('declared');
  app.write('index.html', '<title>App</title>');
  assert.equal(await declared(app.root), null);
  app.declare({ serve: 'serve', start: 'start', dev: 'vite' });
  assert.equal(await app.command(), 'npm run dev');
  app.write('pnpm-lock.yaml', '');
  assert.equal(await app.command(), 'pnpm run dev');
  const first = await app.stamp();
  assert.equal(confirmed(app.project, first), false);
  const saved = confirm(app.project, first);
  assert.ok(confirmed(saved, await app.stamp()));
  app.declare({ dev: 'vite', predev: 'prepare' });
  const changed = await app.stamp();
  assert.notEqual(seen(first, app.root), seen(changed, app.root));
  assert.equal(confirmed(saved, changed), false);
  app.declare({ dev: ' ', start: 'start', serve: 'serve' });
  assert.equal(await app.command(), 'pnpm run start');
  app.declare({ serve: 'serve' });
  assert.equal(await app.command(), 'pnpm run serve');
});

test('config creation, edit and removal each invalidate the confirmation', async () => {
  const app = made('config', { dev: 'vite' });
  for (const name of ['.npmrc', '.yarnrc', '.yarnrc.yml', 'bunfig.toml', 'pnpm-workspace.yaml']) {
    let saved = confirm(app.project, await app.stamp());
    app.write(name, '');
    assert.equal(confirmed(saved, await app.stamp()), false, `adding ${name}`);
    saved = confirm(app.project, await app.stamp());
    app.write(name, Uint8Array.of(0xff));
    assert.equal(confirmed(saved, await app.stamp()), false, `editing ${name}`);
    saved = confirm(app.project, await app.stamp());
    rmSync(join(app.root, name));
    assert.equal(confirmed(saved, await app.stamp()), false, `removing ${name}`);
  }
  app.write('.npmrc', 'x'.repeat(256 * 1024 + 1));
  await assert.rejects(app.stamp(), /too large/);
});
