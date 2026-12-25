// The projects: what a send in one asks first, and the person's own commands. From `engine/tests/project.rs` and the parts of
// `engine/src/engine.rs` it covers.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { type ProjectsPlus, projectsWith } from '../../../src/engine/projects.ts';
import type { WithFreshRules } from '../../../src/engine/projects/card.ts';
import { Fail } from '../../../src/shared/failure.ts';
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
  const decisions = b.store.decisions as { checked: typeof b.store.decisions.checked };
  const { checked } = decisions;
  const [read, go] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  decisions.checked = async (of) => {
    const kept = await checked.call(decisions, of);
    read.resolve();
    await go.promise;
    return kept;
  };
  const before = b.projects.neverTouch(id, path);
  await read.promise;
  decisions.checked = checked;
  writeFileSync(join(b.data, 'decisions-kept.json'), '{"');
  assert.deepEqual(await b.projects.neverTouch(id, path), [join(path, 'secret')], 'a rule this run has seen');
  const asked = b.projects as unknown as WithFreshRules;
  /** Read once more after a moment, and it is no better. */
  const refused = async (read: Promise<unknown>): Promise<unknown> => {
    const said = refusal(read);
    let over = false;
    void said.then(() => (over = true));
    await until(() => (b.clock.tick(250), over));
    return said;
  };
  assert.equal(await refused(b.projects.neverTouch('other', path)), 'error.store.corrupt', 'nothing says what is forbidden: no start');
  assert.equal(await refused(asked.neverTouch(id, path, true)), 'error.store.corrupt', 'after a change the rule seen before is not the answer');
  assert.equal(await refused(b.projects.neverTouch(id, path)), 'error.store.corrupt', 'nor for the next start');
  go.resolve();
  assert.deepEqual(await before, [join(path, 'secret')]);
  assert.equal(await refused(b.projects.neverTouch(id, path)), 'error.store.corrupt', 'nor does one that was being read then become it');
});

test('the last list seen of a folder is never that of a copy whose notes are older, and a change forgets those of every folder', async () => {
  const b = await projectsBench();
  const files = { 'secret/a.txt': 'a', 'legacy/a.txt': 'a' };
  const [old, added] = ['- Never touch `secret`. [by person]\n', '- Never touch `legacy`. [by person]\n'];
  const path = b.folder('site', { ...files, '.faber/decisions.md': `# Decisions\n\n${old}${added}` });
  const copy = b.folder('copy', { ...files, '.faber/decisions.md': `# Decisions\n\n${old}` });
  const { id } = await b.projects.openFolder(path);
  const { list } = await import('../../../src/store/project_memory.ts');
  const { keptDecisionOf } = await import('../../../src/core/model.ts');
  for (const entry of (await list(path)).files.flatMap((f) => f.entries)) if (entry.author === 'person') await b.store.keepDecision(id, keptDecisionOf(entry.body!), [id]);
  const asked = b.projects as unknown as WithFreshRules;
  const [both, one] = [[join(path, 'secret'), join(path, 'legacy')], [join(copy, 'secret')]];
  assert.deepEqual([(await asked.neverTouch(id, path)).toSorted(), await asked.neverTouch(id, copy)], [both.toSorted(), one]);
  const decisions = b.store.decisions as { checked: typeof b.store.decisions.checked };
  const { checked } = decisions;
  const damaged = async () => Promise.reject(new Fail('error.store.corrupt'));
  decisions.checked = damaged;
  assert.deepEqual([(await asked.neverTouch(id, path)).toSorted(), await asked.neverTouch(id, copy)], [both.toSorted(), one]);
  decisions.checked = checked;
  assert.deepEqual(await asked.neverTouch(id, copy, true), one);
  decisions.checked = damaged;
  assert.deepEqual(await asked.neverTouch(id, copy), one);
  const said = refusal(asked.neverTouch(id, path));
  let over = false;
  void said.then(() => (over = true));
  await until(() => (b.clock.tick(250), over));
  assert.equal(await said, 'error.store.corrupt', 'read before the change');
});

test('rules that could not be read for a moment are read once more before anybody hears that they cannot', async () => {
  const b = await projectsBench();
  const path = b.folder('site', { 'secret/a.txt': 'a' });
  const { id } = await b.projects.openFolder(path);
  const decisions = b.store.decisions as { checked: typeof b.store.decisions.checked };
  const { checked } = decisions;
  let reads = 0;
  decisions.checked = async (of) => {
    reads += 1;
    if (reads === 1) throw new Fail('error.store.corrupt');
    return checked.call(decisions, of);
  };
  let paths: readonly string[] | undefined;
  void (b.projects as unknown as WithFreshRules).neverTouch(id, path, true).then((read) => (paths = read));
  await until(() => reads === 1);
  await new Promise(setImmediate);
  b.clock.tick(249);
  await new Promise(setImmediate);
  assert.deepEqual([reads, paths], [1, undefined], 'not at once: whoever holds the file needs the moment');
  b.clock.tick(1);
  await until(() => paths !== undefined);
  assert.deepEqual([reads, paths], [2, []]);
});

test('removing a project waits for its work, ends its apps first and never touches the folder', async () => {
  const done: string[] = [];
  let held = true;
  const b = await projectsBench({
    more: {
      projects: projectsWith((s) => ({
        stopApps: async (id) => {
          done.push(`apps ${s.store.projects.now().some((p) => p.id === id)}`);
          if (held) throw new Fail('error.runApp.held');
        },
        endTerminals: (id) => void done.push(`terminals ${s.store.projects.now().some((p) => p.id === id)}`),
      })),
    },
  });
  const path = b.folder('site', { 'a.txt': 'a', '.faber/taste.md': '- Warm.\n' });
  const { id } = await b.projects.openFolder(path);
  const other = await b.projects.openFolder(b.folder('other'));
  const c = inProject(b, id);
  b.working.add(c);
  assert.equal(await refusal(b.ask('remove_project', { id })), 'error.project.busy');
  assert.deepEqual(done, []);
  b.working.clear();
  assert.equal(await refusal(b.ask('remove_project', { id })), 'error.runApp.held');
  assert.ok(b.projects.get(id), 'an app that cannot be ended leaves the project in the list');
  held = false;
  const gone: unknown[] = [];
  b.s.news.on('projects', (news) => gone.push(news));
  await b.ask('remove_project', { id });
  assert.deepEqual(done, ['apps true', 'apps true', 'terminals false']);
  assert.deepEqual(gone, [{ project: id, removed: true }]);
  assert.deepEqual((await b.ask('projects', {})).map((p) => p.id), [other.id]);
  assert.equal(readFileSync(join(path, 'a.txt'), 'utf8') + readFileSync(join(path, '.faber/taste.md'), 'utf8'), 'a- Warm.\n');
  assert.ok(b.s.conversations.get(c), 'its conversations stay');
  assert.equal(await refusal(b.ask('remove_project', { id })), 'error.project.notFound');
});

test('a moved project gets its new folder and keeps everything else', async () => {
  const b = await projectsBench();
  const [old, now, other] = [b.folder('old'), b.folder('new'), b.folder('other')];
  const { id } = await b.projects.openFolder(old);
  await b.projects.openFolder(other);
  await b.projects.edit(id, (p) => ({ ...p, paused: true }));
  await b.ask('save_environment', { name: 'Work', folders: [old, other] });
  const c = inProject(b, id);
  assert.equal(await refusal(b.ask('repoint_project', { id, path: join(b.base, 'none') })), 'error.project.missing');
  assert.equal(await refusal(b.ask('repoint_project', { id, path: b.folder('home/.ssh') })), 'error.workingFolder');
  assert.equal(await refusal(b.ask('repoint_project', { id, path: other })), 'error.project.changed', 'another project has it');
  assert.equal(await refusal(b.ask('repoint_project', { id: '../x', path: now })), 'error.journal.badId');
  assert.equal(await refusal(b.ask('repoint_project', { id: 'none', path: now })), 'error.project.notFound');
  b.working.add(c);
  assert.equal(await refusal(b.ask('repoint_project', { id, path: now })), 'error.project.busy');
  b.working.clear();
  assert.equal(b.projects.get(id)?.path, old);
  const moved = await b.ask('repoint_project', { id, path: now });
  assert.deepEqual(moved, { id, name: 'new', path: now, separateCopies: true, paused: true, state: 'present', repository: true });
  assert.deepEqual(b.asked, [`retire ${c} true`], 'its process works in the old folder');
  const view = await b.ask('recents', {});
  assert.deepEqual(view.folders.map((f) => f.path), [now, other]);
  assert.deepEqual(view.environments[0]?.folders.map((f) => f.path), [now, other]);
});

test('the dialog picks a folder, a closed one changes nothing, and a hidden Faber never opens it to move a project', async () => {
  const b = await projectsBench({ test: false });
  const path = b.folder('site');
  assert.equal(await refusal(b.ask('add_project', {})), 'error.host.noWindow');
  b.picks.push(null, path, null);
  assert.equal(await b.ask('add_project', {}), null);
  const made = await b.ask('add_project', {});
  assert.equal(made?.path, path);
  assert.equal(await b.ask('repoint_project', { id: made!.id }), null);
  const hidden = await projectsBench();
  assert.equal(await refusal(hidden.ask('repoint_project', { id: 'p' })), 'error.project.missing');
  assert.deepEqual(hidden.asked, []);
});

test('an environment opens what it can, its first folder the most recent', async () => {
  const b = await projectsBench();
  const [one, two] = [b.folder('one'), b.folder('two')];
  await b.ask('save_environment', { name: ' Both ', folders: [one, two] });
  const [saved] = (await b.ask('recents', {})).environments;
  assert.equal(saved?.name, 'Both');
  assert.deepEqual((await b.ask('start_environment', { id: saved!.id })).map((p) => p.path), [one, two]);
  assert.deepEqual(b.store.recents.now().folders, [one, two]);
  rmSync(one, { recursive: true });
  assert.deepEqual((await b.ask('start_environment', { id: saved!.id })).map((p) => p.path), [two]);
  rmSync(two, { recursive: true });
  assert.equal(await refusal(b.ask('start_environment', { id: saved!.id })), 'error.recents.gone');
  await b.ask('forget_recent', { path: one });
  assert.deepEqual((await b.ask('recents', {})).folders, [{ path: two, name: 'two', parent: b.base, reason: 'reason.recents.gone' }]);
  await b.ask('forget_environment', { id: saved!.id });
  assert.equal(await refusal(b.ask('start_environment', { id: saved!.id })), 'error.environment.gone');
  assert.equal(await refusal(b.ask('save_environment', { name: '', folders: [b.base] })), 'error.environment.name');
});

test('the person chooses how conversations start, pauses a project and sets its limits', async () => {
  const b = await projectsBench();
  const { id } = await b.projects.openFolder(b.folder('site'));
  const starts = { choice: { vendor: 'claude' as const, model: 'opus' }, access: 'plan' as const };
  await b.ask('project_starts', { projectId: id, starts });
  assert.deepEqual(b.projects.get(id)?.starts, starts);
  await b.ask('project_starts', { projectId: id });
  assert.equal('starts' in b.projects.get(id)!, false);
  const c = inProject(b, id);
  b.working.add(c);
  assert.equal((await b.ask('project_pause', { projectId: id, paused: true })).paused, true);
  assert.deepEqual(b.asked, [`interrupt ${c}`]);
  assert.equal(b.projects.whyRefused(id, 'reviewHelper'), 'reason.project.paused');
  assert.equal('paused' in (await b.ask('project_pause', { projectId: id, paused: false })), false);
  assert.deepEqual((await b.ask('project_limits', { projectId: id, limits: { proposeBeforeStart: true } })).limits, { proposeBeforeStart: true });
  assert.equal(b.projects.whyRefused(id, 'childConversation'), 'reason.project.proposeBeforeStart');
  assert.equal(await refusal(() => b.ask('project_limits', { projectId: id })), 'error.host.badArgs');
  assert.equal(await refusal(() => b.ask('project_limits', { projectId: id, limits: {}, rules: 'Ask before publishing' })), 'error.host.badArgs');
  assert.equal(await refusal(() => b.ask('project_limits', { projectId: id, rules: 'Be kind.' })), 'error.project.rules');
});

test('the list hides private automation, and says when a folder went away while nobody looked', async () => {
  const b = await projectsBench({ seed: (data, base) => writeFileSync(join(data, 'projects.json'), JSON.stringify([{ id: 'p', name: 'site', path: join(base, 'site'), schedules: { secret: 1 }, workflows: [], other: 1 }])) });
  const path = b.folder('site');
  await (b.projects as ProjectsPlus).refreshFolders();
  assert.deepEqual(await b.ask('projects', {}), [{ id: 'p', name: 'site', path, separateCopies: true, other: 1, state: 'present', repository: true }]);
  rmSync(path, { recursive: true });
  let said = 0;
  b.s.news.on('listed', () => (said += 1));
  await (b.projects as ProjectsPlus).refreshFolders();
  await (b.projects as ProjectsPlus).refreshFolders();
  assert.equal((await b.ask('projects', {}))[0]?.state, 'missing');
  assert.equal(said, 1);
  // The window comes to the front.
  await b.engine.start();
  b.folder('site');
  b.s.news.say('focused', {});
  for (let i = 0; i < 100 && b.projects.get('p')?.state !== 'present'; i += 1) await new Promise((again) => setTimeout(again, 10));
  assert.equal(b.projects.get('p')?.state, 'present');
});
