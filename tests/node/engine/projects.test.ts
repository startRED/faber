// The projects: what a send in one asks first, and the person's own commands. From `engine/tests/project.rs` and the parts of
// `engine/src/engine.rs` it covers.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { projectsBench, refusal, type ProjectsBench } from './support/projects.ts';

const DAMAGED = '[{"id": "p", "limits"';
const until = async (holds: () => boolean): Promise<void> => {
  for (let n = 0; n < 200 && !holds(); n += 1) await new Promise((done) => setTimeout(done, 10));
  assert.ok(holds(), 'it never happened');
};
const PROOF = '# Rules\n\n## Proof commands\n\n```bash\nnpm test\n```\n';
const inProject = (b: ProjectsBench, projectId: string) => b.s.conversations.create({ area: 'project', projectId }).id;

test('a folder becomes a project once, however it is spelled, and is remembered', async () => {
  const b = await projectsBench();
  const path = b.folder('site');
  const made = await b.projects.openFolder(path);
  assert.deepEqual({ ...made, id: '' }, { id: '', name: 'site', path, separateCopies: true, state: 'present', repository: true });
  assert.equal((await b.projects.openFolder(join(path, '..', 'site'))).id, made.id);
  assert.deepEqual(b.store.recents.now().folders, [path]);
  assert.equal('state' in JSON.parse(readFileSync(join(b.data, 'projects.json'), 'utf8'))[0], false, 'what the folder says is never stored');
  assert.equal(await refusal(b.projects.openFolder(join(b.base, 'none'))), 'error.recents.gone');
  assert.equal(await refusal(b.projects.openFolder(join(b.folder('home/.claude')))), 'error.workingFolder', 'where a CLI keeps its sign-in');
  assert.equal(b.store.projects.now().length, 1);
});

test('two folders opened at once are two projects, and one opened twice at once is one', async () => {
  const b = await projectsBench();
  const [one, two] = [b.folder('one'), b.folder('two')];
  const made = await Promise.all([one, two, one].map((path) => b.projects.openFolder(path)));
  assert.equal(b.store.projects.now().length, 2);
  assert.equal(made[0]?.id, made[2]?.id);
});

test('the folder is checked at every start', async () => {
  const b = await projectsBench();
  const path = b.folder('site');
  const { id } = await b.projects.openFolder(path);
  assert.equal(await b.projects.folder(id), path);
  rmSync(path, { recursive: true });
  assert.equal(await refusal(b.projects.folder(id)), 'error.project.missing');
  assert.equal(b.projects.get(id)?.state, 'missing');
  const secret = b.folder('home/.codex');
  symlinkSync(secret, path, 'junction');
  assert.equal(await refusal(b.projects.folder(id)), 'error.workingFolder', 'a link put there since leads to a sign-in');
  assert.equal(await refusal(b.projects.folder('none')), 'error.projectGone');
});

test('a list that cannot be read asks to publish, is paused, lets no worker in and is never written over', async () => {
  const b = await projectsBench({ seed: (data) => writeFileSync(join(data, 'projects.json'), DAMAGED) });
  assert.equal(b.projects.asksToPublish('p'), true);
  assert.equal(b.projects.paused('p'), true);
  assert.equal(b.projects.whyRefused('p', 'helper'), 'reason.project.paused');
  assert.equal(b.projects.get('p'), undefined);
  assert.equal(await refusal(b.projects.folder('p')), 'error.projectGone');
  assert.equal(await refusal(b.projects.edit('p', (p) => p)), 'error.store.corrupt');
  assert.equal(await refusal(b.projects.openFolder(b.folder('site'))), 'error.store.corrupt');
  assert.equal(readFileSync(join(b.data, 'projects.json'), 'utf8'), DAMAGED);
});

test('a list damaged while Faber is open lifts no gate', async () => {
  const b = await projectsBench();
  const { id } = await b.projects.openFolder(b.folder('site'));
  assert.equal(b.projects.asksToPublish(id), false);
  assert.equal(b.projects.paused(id), false);
  assert.equal(b.projects.whyRefused(id, 'helper'), null);
  await b.projects.edit(id, (p) => ({ ...p, limits: { requirePublishApproval: true } }));
  assert.equal(b.projects.asksToPublish(id), true);
  await b.projects.edit(id, (p) => ({ ...p, limits: {} }));
  writeFileSync(join(b.data, 'projects.json'), DAMAGED);
  await until(() => b.projects.asksToPublish(id));
  assert.equal(b.projects.paused(id), true);
});

test('an edit keeps what another program or a newer Faber wrote, and the same record writes nothing', async () => {
  const b = await projectsBench();
  const { id } = await b.projects.openFolder(b.folder('site'));
  const file = join(b.data, 'projects.json');
  const [record] = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify([{ ...record, newer: { of: 5 } }]));
  await b.projects.edit(id, (p) => ({ ...p, separateCopies: false }));
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), [{ ...record, newer: { of: 5 }, separateCopies: false }]);
  const before = readFileSync(file, 'utf8');
  rmSync(file);
  writeFileSync(file, before);
  let said = 0;
  b.s.news.on('projects', () => (said += 1));
  await b.projects.edit(id, (p) => ({ ...p }));
  assert.equal(said, 0);
  assert.equal(await refusal(b.projects.edit('none', (p) => p)), 'error.project.notFound');
});

test('a chat gets the folder it is given, and its own back', async () => {
  const b = await projectsBench();
  const { id } = b.s.conversations.create({ area: 'chat' });
  b.projects.workIn(id, b.base);
  assert.equal(b.s.conversations.get(id)?.workingFolder, b.base);
  b.projects.workIn(id, null);
  assert.equal('workingFolder' in b.s.conversations.get(id)!, false);
});

test('a session starts with the facts of the project and what the person kept, and its rules file is made again', async () => {
  const b = await projectsBench();
  const path = b.folder('site', { 'package.json': '{"description":"A bakery","dependencies":{"three":"1"}}', 'AGENTS.md': PROOF, '.faber/decisions.md': '- Bread is sold by weight. [by person]\n' });
  const { id } = await b.projects.openFolder(path);
  const card = await b.projects.startCard(inProject(b, id));
  assert.match(card.text ?? '', /^```faber-start-card\n[^]*- `npm test`\n[^]*```$/);
  assert.deepEqual(card.stacks, ['threejs']);
  assert.match(readFileSync(join(path, '.faber/rules.md'), 'utf8'), /A bakery/);
  rmSync(join(path, '.faber/rules.md'));
  b.s.news.say('turnStarted', { conversation: inProject(b, id), reply: 'r', sid: 1, vendor: 'claude' });
  await until(() => existsSync(join(path, '.faber/rules.md')));
  assert.deepEqual(await b.projects.startCard(b.s.conversations.create({ area: 'chat' }).id), { stacks: [] });
});

test('what the person said never to touch holds when its record cannot be read, and in a copy without the notes', async () => {
  const b = await projectsBench();
  const said = 'Never touch `secret`.';
  const path = b.folder('site', { 'secret/a.txt': 'a', '.faber/decisions.md': `# Decisions\n\n- ${said} [by person]\n` });
  const { id } = await b.projects.openFolder(path);
  assert.deepEqual(await b.projects.neverTouch(id, path), []);
  const listed = (await import('../../../src/store/project_memory.ts')).list(path);
  const entry = (await listed).files.flatMap((f) => f.entries).find((e) => e.text.includes('secret'));
  assert.equal(entry?.author, 'person', JSON.stringify(entry));
  await b.store.keepDecision(id, (await import('../../../src/core/model.ts')).keptDecisionOf(entry!.body!), [id]);
  const copy = b.folder('copy', { 'secret/a.txt': 'a' });
  assert.deepEqual(await b.projects.neverTouch(id, copy), [join(copy, 'secret')]);
  assert.deepEqual(await b.projects.neverTouch(id, path), [join(path, 'secret')]);
  writeFileSync(join(b.data, 'decisions-kept.json'), '{"');
  assert.deepEqual(await b.projects.neverTouch(id, path), [join(path, 'secret')], 'a rule this run has seen');
  assert.equal(await refusal(b.projects.neverTouch('other', path)), 'error.store.corrupt', 'nothing says what is forbidden: no start');
});
