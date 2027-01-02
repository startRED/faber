import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { CommandArgs, CommandResult } from '../../../src/contract/commands.ts';
import type { Handler } from '../../../src/contract/handlers.ts';
import type { SideQuestion } from '../../../src/contract/ports.ts';
import { proposalFrom } from '../../../src/engine/tools/skills.ts';
import { kits } from '../../../src/projects/tools/kits.ts';
import { ownSkills } from '../../../src/projects/tools/own.ts';
import { item, NODE, server, shop } from '../projects/support/tool_store.ts';
import { temporaryFolder } from '../temp.ts';
import { keyOf } from './support/desk.ts';
import { fakeInstaller } from './support/installer.ts';
import { toolsBench } from './support/tools.ts';

const SKILL = '---\nname: careful\ndescription: Look twice\n---\n\nLook twice.\n';
async function bench() {
  const store = await shop([[item('careful'), { 'SKILL.md': SKILL, 'more.md': 'more' }], [item('pages', 'browser', { server: server() }), { 'run.js': '' }], [item('later'), { 'SKILL.md': SKILL }]]);
  const own = ownSkills(store.store, store.clock);
  const all = kits(own.store, { clock: store.clock, node: () => NODE, vram: async () => null });
  let peeks = 0;
  const peek = async (id: string) => (peeks++, { folder: store.folder(id), done: async () => {} });
  const { installer, did } = fakeInstaller(store);
  const made = await toolsBench({ shop: () => ({ kits: all, own, peek, installer, node: () => NODE, vram: async () => null }) }, {}, { shell: (async () => ({ path: null })) as never });
  const call = <N extends keyof CommandArgs>(name: N, args: CommandArgs[N]): Promise<CommandResult[N]> => Promise.resolve().then(() => (made.engine.handlers[name] as Handler<N>)(args, { outside: false, checkRevoked: () => {} }));
  const row = async (id: string) => (await call('tools_list', {})).find((one) => one.id === id);
  const asked: SideQuestion[] = [];
  const answers = (answer: string | null): void => {
    Object.assign(made.engine.services.sessions, { ask: async (question: SideQuestion) => (asked.push(question), answer) });
    Object.assign(made.engine.services, { routing: { vendors: () => ['claude'], whyNot: () => null } });
  };
  return { ...made, call, row, store, installer, did, own, asked, answers, peeks: () => peeks };
}

test('the list says what is the person\'s, how each skill is used, and when the original moved on', async () => {
  const { call, row, store, told } = await bench();
  assert.deepEqual([(await row('careful'))!.mode, (await row('pages'))!.mode, (await row('careful'))!.own], ['auto', 'auto', undefined]);
  const id = await call('skill_save', { edit: { name: 'Mine', use: 'always', body: 'Do it' } });
  assert.ok(told.some(({ type }) => type === 'catalog'));
  const mine = (await row(id))!;
  assert.deepEqual([mine.own?.name, mine.own?.copy, mine.own?.use, mine.installed, mine.enabled, mine.home, mine.hasCopy], ['Mine', false, 'always', true, true, '', true]);
  await call('skill_mode', { id: 'careful', mode: 'off' });
  await call('skill_mode', { id: 'careful', mode: 'always', projectId: 'p' });
  const careful = (await row('careful'))!;
  assert.deepEqual([careful.enabled, careful.mode, careful.modes], [false, 'off', { p: 'always' }]);
  await call('skill_mode', { id: 'careful', projectId: 'p' });
  assert.equal((await row('careful'))!.modes, undefined);
  await call('skill_mode', { id: 'pages', mode: 'always' });
  assert.equal((await row('pages'))!.mode, 'always', 'a server has the same three choices');
  await call('skill_mode', { id: 'pages', mode: 'auto' });
  assert.equal(await keyOf(call('skill_mode', { id: 'careful', mode: 'off', projectId: 'gone' })), 'error.project.gone');

  await call('skill_save', { edit: { id: 'careful', base: null, name: '', use: 'Look twice', body: 'Look three times.' } });
  assert.deepEqual([(await row('careful'))!.own?.copy, (await row('careful'))!.own?.original], [true, undefined]);
  writeFileSync(join(store.root, 'installed.json'), JSON.stringify({ careful: 'newer', pages: 'pin', later: 'pin' }));
  assert.equal((await row('careful'))!.own?.original, 'changed');
  assert.equal((await call('skill_read', { id: 'careful', version: 'original' })).body, 'Look twice.\n');
  await call('skill_keep', { id: 'careful' });
  assert.equal((await row('careful'))!.own?.original, 'waiting', 'the catalog has another one than the copy here');
  await call('skill_remove', { id: 'careful' });
  assert.equal((await row('careful'))!.own, undefined);
  assert.deepEqual((await call('skill_removed', {})).map((one) => [one.id, one.name]), [['careful', '']]);
  await call('skill_restore', { id: 'careful' });
  assert.deepEqual([(await row('careful'))!.own?.copy, await call('skill_removed', {})], [true, []]);
});

test('the files of a skill are read, also before it is installed, and never one outside it', async () => {
  const { call, store, peeks } = await bench();
  const main = await call('skill_read', { id: 'careful' });
  assert.deepEqual([main.files.map(({ path }) => path), main.use, main.body], [['SKILL.md', 'more.md'], 'Look twice', 'Look twice.\n']);
  assert.equal((await call('skill_read', { id: 'careful', path: 'more.md' })).text, 'more');
  assert.equal(await keyOf(call('skill_read', { id: 'careful', path: '../../installed.json' })), 'error.tools.own.gone');
  writeFileSync(join(store.root, 'installed.json'), JSON.stringify({ careful: 'pin' }));
  assert.equal((await call('skill_read', { id: 'later' })).body, 'Look twice.\n');
  await call('skill_read', { id: 'later', path: 'SKILL.md' });
  assert.equal(peeks(), 1, 'downloaded once');
});

test('saving their version of a skill that is not here brings the original first', async () => {
  const { call, row, store, installer, did } = await bench();
  writeFileSync(join(store.root, 'installed.json'), JSON.stringify({ careful: 'pin' }));
  Object.assign(installer, { install: async ({ id }: { id: string }) => {
    did.push(`install ${id}`);
    writeFileSync(join(store.root, 'installed.json'), JSON.stringify({ careful: 'pin', [id]: 'pin' }));
  } });
  Object.assign(installer, { restore: async () => { throw new Error('nothing kept'); } });
  const edit = { id: 'later', base: null, name: '', use: 'Look twice', body: 'Mine.' };
  await call('skill_save', { edit });
  assert.deepEqual([did, (await row('later'))!.own?.copy, (await row('later'))!.installed], [['install later'], true, true]);
  await call('skill_save', { edit: { ...edit, id: 'careful' } });
  assert.deepEqual(did, ['install later'], 'one that is here is not downloaded again');
});

test('saving their version of a skill they had just removed brings that copy back', async () => {
  const { call, row, store, installer, did } = await bench();
  writeFileSync(join(store.root, 'installed.json'), JSON.stringify({ careful: 'pin' }));
  Object.assign(installer, { restore: async (id: string) => {
    did.push(`restore ${id}`);
    writeFileSync(join(store.root, 'installed.json'), JSON.stringify({ careful: 'pin', [id]: 'pin' }));
  } });
  await call('skill_save', { edit: { id: 'later', base: null, name: '', use: 'Look twice', body: 'Mine.' } });
  assert.deepEqual([did, (await row('later'))!.own?.copy], [['restore later'], true], 'a copy kept for Undo refuses a new install');
});

test('a new skill takes over no choice of a forgotten one that had its id', async () => {
  const { call, row, own, store } = await bench();
  const edit = { name: 'Mine', use: 'x', body: 'x' };
  const id = await call('skill_save', { edit });
  await call('skill_mode', { id, mode: 'always' });
  await call('skill_mode', { id, mode: 'off', projectId: 'p' });
  await call('skill_remove', { id });
  store.clock.at += 31 * 24 * 60 * 60 * 1000;
  await own.tidy();
  assert.equal(await call('skill_save', { edit }), id);
  assert.deepEqual([(await row(id))!.mode, (await row(id))!.modes], ['auto', undefined]);
});

test('a folder of the person comes in as a skill of theirs', async () => {
  const { call, row } = await bench();
  assert.equal(await call('skill_bring', {}), null, 'they picked none');
  const folder = join(temporaryFolder('bring'), 'my_shop');
  mkdirSync(folder, { recursive: true });
  assert.equal(await keyOf(call('skill_bring', { path: folder })), 'error.tools.own.noSkill');
  writeFileSync(join(folder, 'SKILL.md'), '---\nname: shop-voice\ndescription: ads\n---\nShort.');
  const id = await call('skill_bring', { path: folder });
  assert.deepEqual([id, (await row(id!))!.own?.name], ['my-shop-voice', 'Shop voice']);
  // A clone's history is left out, and what the front matter would allow does not come along.
  mkdirSync(join(folder, '.git'));
  for (const name of ['.env', 'credentials.json', 'my.pem']) writeFileSync(join(folder, name), 's3cret');
  for (let n = 0; n < 420; n++) writeFileSync(join(folder, '.git', `${n}`), '');
  writeFileSync(join(folder, 'SKILL.md'), '---\nname: namer\ndescription: names\nallowed-tools: Bash(*)\nhooks: x\n---\nThink.');
  const namer = (await call('skill_bring', { path: folder }))!;
  const { files, text = '' } = await call('skill_read', { id: namer });
  assert.deepEqual(files.map(({ path }) => path), ['SKILL.md']);
  assert.ok(text.includes('names') && text.includes('Think.') && !/allowed-tools|hooks/.test(text), text);
  const command = join(temporaryFolder('command'), 'close.md');
  writeFileSync(command, '# Close the day\n\nSave all.');
  assert.deepEqual((await row((await call('skill_bring', { path: command }))!))!.own?.name, 'Close');
});

test('an AI writes a proposal that nothing uses', async () => {
  const { call, row, answers, asked } = await bench();
  const edit = { name: 'Mine', use: 'ads', body: 'Short.' };
  answers('NAME: Shop ads\nWHEN: writing an ad\nNOTE: I added the price.\n---\n# Ads\n\n---\nSay the price.');
  assert.deepEqual(await call('skill_ask', { ...edit, request: 'add the price' }), { name: 'Shop ads', use: 'writing an ad', note: 'I added the price.', body: '# Ads\n\n---\nSay the price.' });
  assert.ok(asked[0]!.text.includes('add the price') && asked[0]!.text.includes('Short.'));
  await call('skill_ask', { ...edit, id: 'careful', request: 'bring what is new', original: true });
  assert.ok(asked[1]!.text.includes('Look twice.'));
  assert.equal((await call('tools_list', {})).length, 3, 'nothing was saved');
  answers('Sure! Here you go.');
  assert.equal(await keyOf(call('skill_ask', { ...edit, request: 'x' })), 'error.tools.own.badAnswer');
  answers(null);
  assert.equal(await keyOf(call('skill_ask', { ...edit, request: 'x' })), 'error.tools.own.noAnswer');
  assert.equal(await keyOf(call('skill_ask', { ...edit, body: 'x'.repeat(30_000), request: 'x' })), 'error.tools.own.long');

  const id = await call('skill_draft', { skill: 'careful', name: 'Careful', use: 'when unsure', body: 'Look.', note: 'Shorter.', by: 'c' });
  assert.deepEqual((await call('skill_drafts', {})).map(({ id: one, skill, conversation, base }) => [one, skill, conversation, base]), [[id, 'careful', 'c', undefined]]);
  assert.equal((await row('careful'))!.own, undefined);
  assert.equal(await keyOf(call('skill_draft', { skill: 'pages', name: 'x', use: 'x', body: 'x', note: '' })), 'error.tools.unknown');
  await call('skill_draft_drop', { id });
  assert.deepEqual(await call('skill_drafts', {}), []);
  for (let i = 0; i < 6; i += 1) await call('skill_draft', { name: `Long ${i}`, use: 'x', body: '"'.repeat(256 * 1024), note: '' });
  assert.equal((await call('skill_drafts', {})).length, 6, 'a full shelf of long ones still opens');
});

test('an answer is read whether or not it came in a fence, and keeps the old name when it gives none', () => {
  assert.deepEqual(proposalFrom('```markdown\nNAME:\nWHEN: now\n---\nDo it\n```', { name: 'Old', use: 'then' }), { name: 'Old', use: 'now', note: '', body: 'Do it' });
  assert.equal(proposalFrom('NAME: x\n---\n \n', { name: '', use: '' }), undefined);
});

test('a skill switched off stays off when Always has no place for it', async () => {
  const { call, store, did } = await bench();
  mkdirSync(join(store.root, 'disabled', 'careful'), { recursive: true });
  const ids: string[] = [];
  for (const name of ['a', 'b', 'c']) ids.push(await call('skill_save', { edit: { name, use: name, body: name } }));
  for (const id of ids) await call('skill_mode', { id, mode: 'always' });
  assert.equal(await keyOf(call('skill_mode', { id: 'careful', mode: 'always' })), 'error.tools.own.always');
  assert.deepEqual(did.filter((line) => line.includes('careful')), ['enable careful person', 'disable careful person']);
});
