import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { inventory, patientReader } from '../../../src/projects/tool_inventory.ts';
import type { ToolInventoryList } from '../../../src/shared/projects.ts';
import { temporaryFolder } from '../temp.ts';

const folder = (): string => realpathSync(temporaryFolder('inventory'));
const file = (path: string, text: string | Uint8Array): void => {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
};
/** Its body is no text at all: the list must never read one. */
const skill = (root: string, place: string): void => file(join(root, place, 'SKILL.md'), Uint8Array.of(0xff, 0xfe));
const names = (list: ToolInventoryList | undefined, source: string): string[] => list!.rows.filter((row) => row.source === source).map((row) => row.name);
const said = (list: ToolInventoryList | undefined): string[] => list!.issues.map(({ source, kind, reason }) => `${source} ${kind} ${reason}`);
const MANIFEST = '.claude/plugins/installed_plugins.json';

test('each CLI gets the skills of its own folders, by name, without reading a body or a sign-in', async () => {
  const [home, project] = [folder(), folder()];
  for (const place of ['.claude/skills/personal-writing', '.agents/skills/personal-review', '.codex/skills/legacy-review']) skill(home, place);
  for (const place of ['.claude/skills/project-writing', '.agents/skills/team/project-review']) skill(project, place);
  file(join(home, '.claude/credentials.json'), 'must never leave this file');
  file(join(home, '.codex/auth.json'), 'must never leave this file');
  const lists = await inventory([], home, project);
  assert.deepEqual(lists.map((list) => list.vendor), ['claude', 'codex', 'gemini']);
  assert.deepEqual([names(lists[0], 'user'), names(lists[0], 'project')], [['personal-writing'], ['project-writing']]);
  assert.deepEqual([names(lists[1], 'user'), names(lists[1], 'project')], [['legacy-review', 'personal-review'], ['project-review']]);
  assert.deepEqual(lists[2]!.rows, []);
  assert.ok(lists.flatMap((list) => list.rows).every((row) => row.catalogId === undefined && row.enabled === undefined && !row.location.startsWith('\\\\?\\')));
  assert.doesNotMatch(JSON.stringify(lists), /must never/);
  assert.deepEqual(said(lists[1]), ['user skill unsupported', 'project skill unsupported', 'user plugin unsupported', 'project plugin unsupported']);
});

test('plugins come from their record alone, a project\'s only in that project', async () => {
  const [home, project, other] = [folder(), folder(), folder()];
  file(join(home, MANIFEST), JSON.stringify({ version: 2, plugins: {
    'personal@source': [{ scope: 'user', installPath: 'must never follow this path', secret: 'must never expose' }],
    'team@source': [{ scope: 'project', projectPath: project }],
    'local@source': [{ scope: 'local', projectPath: project }],
    'untrusted@source': [{ scope: 'project', projectPath: '\\\\untrusted.example\\private' }],
    'other@source': [{ scope: 'project', projectPath: other }],
  } }));
  const [claude] = await inventory([], home, project);
  assert.deepEqual([names(claude, 'user'), names(claude, 'project')], [['personal@source'], ['local@source', 'team@source']]);
  assert.ok(claude!.rows.every((row) => row.kind === 'plugin' && row.enabled === undefined && row.location === 'pluginRecord'));
  assert.doesNotMatch(JSON.stringify(claude), /must never/);
  assert.deepEqual(names((await inventory([], home, undefined))[0], 'project'), []);
});

test('a personal link is named and its target neither needed nor read', async () => {
  const [home, outside] = [folder(), folder()];
  mkdirSync(join(home, '.agents/skills'), { recursive: true });
  symlinkSync(outside, join(home, '.agents/skills/linked'), 'junction');
  rmSync(outside, { recursive: true });
  const { rows } = (await inventory([], home, undefined))[1]!;
  assert.deepEqual(rows, [{ name: 'linked', kind: 'skill', source: 'user', location: join(home, '.agents', 'skills', 'linked'), linked: true }]);
});

test('no link of a project or on the way to the record is followed, and home is no project', async () => {
  const [home, project, outside] = [folder(), folder(), folder()];
  skill(outside, 'private');
  file(join(outside, 'installed_plugins.json'), '{"version":2,"plugins":{"private@source":[{"scope":"user"}]}}');
  for (const [root, name] of [[project, 'skills'], [home, 'plugins']] as const) {
    mkdirSync(join(root, '.claude'));
    symlinkSync(outside, join(root, '.claude', name), 'junction');
  }
  const [claude] = await inventory([], home, project);
  assert.deepEqual(claude!.rows, []);
  assert.deepEqual(said(claude).slice(0, 2), ['user plugin unreadable', 'project skill unreadable']);
  skill(home, '.agents/skills/mine');
  assert.ok((await inventory([], home, home)).every((list) => names(list, 'project').length === 0));
});

test('a damaged or huge record is said to be unreadable, and a folder is looked at only so far', async () => {
  const home = folder();
  for (const text of ['broken json', ' '.repeat(1024 * 1024 + 1), '{"version":1,"plugins":{}}']) {
    file(join(home, MANIFEST), text);
    assert.ok(said((await inventory([], home, undefined))[0]).includes('user plugin unreadable'));
  }
  for (let n = 0; n < 257; n++) skill(home, `.agents/skills/s${n}`);
  const codex = (await inventory([], home, undefined))[1];
  assert.ok(codex!.rows.length <= 256);
  assert.ok(said(codex).includes('user skill limited'));
});

test('a stuck disk holds nobody, and trying again starts no second reading', async () => {
  const late: (() => void)[] = [];
  const read = patientReader({ after: (_, work) => (late.push(work), () => {}) });
  let [calls, free] = [0, (): void => {}];
  const stuck = read(true, () => {
    calls += 1;
    return new Promise((done) => void (free = () => done([])));
  });
  late[0]!();
  const lists = await stuck;
  assert.ok(lists.length === 3 && lists.every((list) => list.rows.length === 0 && list.issues.length === 4 && list.issues.every((one) => one.reason === 'unavailable')));
  const again = (): Promise<ToolInventoryList[]> => read(false, async () => (calls++, []));
  assert.ok((await again()).every((list) => list.issues.length === 2));
  assert.equal(calls, 1);
  free();
  await new Promise(setImmediate);
  assert.deepEqual(await again(), []);
  assert.equal(calls, 2);
});
