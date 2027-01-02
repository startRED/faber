// The projects: what a send in one asks first, and the person's own commands. From `engine/tests/project.rs` and the parts of
// `engine/src/engine.rs` it covers.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { type ProjectsPlus, projectsWith } from '../../../src/engine/projects.ts';
import { editProjectMemory } from '../../../src/engine/memory/notes.ts';
import type { Projects } from '../../../src/contract/ports.ts';
import { workers as workersOf } from '../../../src/lib/workers.ts';
import { keptDecisionOf } from '../../../src/core/model.ts';
import { Fail } from '../../../src/shared/failure.ts';
import { list, revision } from '../../../src/store/project_memory.ts';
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

test('opening a restored folder clears the missing state in the project list', async () => {
  const b = await projectsBench();
  const path = b.folder('site');
  const { id } = await b.projects.openFolder(path);
  rmSync(path, { recursive: true });
  await (b.projects as ProjectsPlus).refreshFolders();
  assert.equal(b.projects.get(id)?.state, 'missing');
  assert.equal((await b.projects.openFolder(b.folder('site'))).id, id);
  assert.equal(b.projects.get(id)?.state, 'present');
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

test('only approved taste reaches the project start card', async () => {
  const b = await projectsBench();
  const kept = '- Keep the colours warm.';
  const path = b.folder('site', { '.faber/taste.md': `- Unreviewed [by person]\n${kept}\n` });
  const { id } = await b.projects.openFolder(path);
  await b.store.keepLearning(id, 'taste', revision(kept));
  const card = await b.projects.startCard(inProject(b, id));
  assert.ok(card.text?.includes(kept));
  assert.doesNotMatch(card.text ?? '', /Unreviewed/);
});

test('only Codex, where it asks for every command, hears of the plan before its first one', async () => {
  const b = await projectsBench();
  const { id } = await b.projects.openFolder(b.folder('site'));
  const hears = async (vendor: 'claude' | 'codex', permissions: 'ask' | 'auto'): Promise<boolean> => {
    const one = inProject(b, id);
    b.s.conversations.edit(one, 'projects', (c) => void Object.assign(c, { access: { level: permissions, epoch: 'e', revision: 'r' }, choice: { vendor, model: 'default' } }));
    return (await b.projects.startCard(one)).text?.includes('## Before your first command') ?? false;
  };
  assert.deepEqual([await hears('codex', 'ask'), await hears('codex', 'auto'), await hears('claude', 'ask')], [true, false, false]);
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
  await (b.projects as ProjectsPlus).rulesFile(inProject(b, id));
  assert.ok(existsSync(join(path, '.faber/rules.md')), 'also for a session that goes on');
  assert.deepEqual(await b.projects.startCard(b.s.conversations.create({ area: 'chat' }).id), { stacks: [] });
});


const RULE = (name: string): string => `- Never touch \`${name}\`. [by person]\n`;
const NOTES = '.faber/decisions.md';
const RECORD = 'decisions-kept.json';
const keeps = async (b: ProjectsBench, id: string, path: string): Promise<void> => {
  for (const { author, body } of (await list(path)).files.flatMap((f) => f.entries)) if (author === 'person') await b.store.keepDecision(id, keptDecisionOf(body!), [id]);
};
const protecting = async (rules: readonly string[], opts: Parameters<typeof projectsBench>[0] = {}) => {
  const b = await projectsBench(opts);
  const files = { 'secret/a.txt': 'a', 'legacy/a.txt': 'a' };
  const notes = (names: readonly string[]): string => `# Decisions\n\n${names.map(RULE).join('')}`;
  const path = b.folder('site', { ...files, [NOTES]: notes(rules) });
  const { id } = await b.projects.openFolder(path);
  await keeps(b, id, path);
  const projects: Projects = b.projects;
  /** The names alone, read with the clock going on: what fails is read once more after a moment. */
  const rulesOf = (folder: string, of = id): Promise<readonly string[] | string> =>
    ticking(projects.neverTouch(of, folder).then((paths) => paths.map((path) => path.slice(folder.length + 1)).toSorted(), (e: unknown) => (e as Fail).key));
  const ticking = async <T>(work: Promise<T>): Promise<T> => {
    let over = false;
    void work.finally(() => (over = true));
    await until(() => (b.clock.tick(250), over));
    return work;
  };
  const write = (folder: string, names: readonly string[]): void => writeFileSync(join(folder, NOTES), notes(names));
  /** The notes are there and cannot be read. */
  const breaks = (folder: string): void => (rmSync(join(folder, NOTES), { force: true }), void mkdirSync(join(folder, NOTES)));
  const change = async (made: () => unknown = () => {}): Promise<void> => {
    const saved = await ticking(projects.changing(id));
    await made();
    saved();
  };
  return { b, id, path, projects, copy: (names?: readonly string[]) => b.folder('copy', { ...files, ...(names && { [NOTES]: notes(names) }) }), rulesOf, write, breaks, change };
};
/** The record of what the person kept cannot be read, until the answer is called. */
const unread = (b: ProjectsBench): (() => void) => {
  const decisions = b.store.decisions as { checked: typeof b.store.decisions.checked };
  const { checked } = decisions;
  decisions.checked = async () => Promise.reject(new Fail('error.store.read'));
  return () => void (decisions.checked = checked);
};

test('what the person said never to touch holds when its record cannot be read, and in a copy without the notes', async () => {
  const p = await protecting(['secret']);
  const copy = p.copy();
  assert.deepEqual([await p.rulesOf(copy), await p.rulesOf(p.path)], [['secret'], ['secret']]);
  const back = unread(p.b);
  assert.deepEqual([await p.rulesOf(copy), await p.rulesOf(p.path)], [['secret'], ['secret']], 'a rule this run has seen');
  assert.equal(await p.rulesOf(p.path, 'other'), 'error.memory.approvalsRead', 'nothing says what is forbidden: no start');
  await p.change();
  assert.equal(await p.rulesOf(p.path), 'error.memory.approvalsRead', 'after a change the rule seen before is not the answer');
  assert.equal(await p.rulesOf(copy), 'error.memory.approvalsRead');
  back();
  assert.deepEqual(await p.rulesOf(p.path), ['secret']);
  assert.ok(p.b.logged.some((line) => line.includes('error.store.read')), 'the log has the cause');
});

test('the last list seen of a folder is never that of a copy whose notes are older, and each is read again after a change', async () => {
  const p = await protecting(['secret', 'legacy']);
  const copy = p.copy(['secret']);
  const both = async () => [await p.rulesOf(p.path), await p.rulesOf(copy)];
  assert.deepEqual(await both(), [['legacy', 'secret'], ['secret']]);
  let back = unread(p.b);
  assert.deepEqual(await both(), [['legacy', 'secret'], ['secret']]);
  back();
  await p.change();
  assert.deepEqual(await p.rulesOf(copy), ['secret']);
  back = unread(p.b);
  assert.deepEqual(await both(), ['error.memory.approvalsRead', ['secret']], 'the other was read before the change');
  back();
  assert.deepEqual(await both(), [['legacy', 'secret'], ['secret']]);
  unread(p.b);
  assert.deepEqual(await both(), [['legacy', 'secret'], ['secret']], 'the lists of two folders are both of now');
});

test('notes that disappear lift no rule, and the empty list never becomes the last one', async () => {
  for (const gone of [NOTES, '.faber', '']) {
    const p = await protecting(['secret']);
    const copy = p.copy(['legacy', 'secret']);
    await p.change(() => p.write(p.path, ['legacy', 'secret']));
    await keeps(p.b, p.id, p.path);
    await p.change(() => p.write(p.path, ['secret']));
    assert.deepEqual([await p.rulesOf(p.path), await p.rulesOf(copy)], [['secret'], ['legacy', 'secret']]);
    rmSync(join(p.path, gone), { recursive: true });
    rmSync(join(copy, gone), { recursive: true });
    for (const time of [1, 2]) assert.deepEqual([await p.rulesOf(p.path), await p.rulesOf(copy)], [['secret'], ['legacy', 'secret']], `${gone}, ${time}`);
    await p.change();
    assert.deepEqual([await p.rulesOf(p.path), await p.rulesOf(copy)], [['secret'], ['legacy', 'secret']], `${gone}, after a save of something else`);
    assert.deepEqual(await p.rulesOf(p.b.folder('bare')), ['secret'], `${gone}, a copy that never had notes follows the project`);
  }
});

test('a stale copy keeps its own paths and new main paths until revoked, even at the deadline', async () => {
  for (const gone of [true, false]) {
    const p = await protecting(['secret']);
    const copy = p.copy(['secret']);
    assert.deepEqual(await p.rulesOf(copy), ['secret']);
    await p.change(async () => {
      p.write(p.path, ['legacy']);
      await keeps(p.b, p.id, p.path);
    });
    if (gone) rmSync(join(copy, NOTES));
    else p.breaks(copy);
    assert.deepEqual(await p.rulesOf(copy), ['legacy', 'secret']);
    assert.deepEqual((await p.projects.neverTouch(p.id, copy, 0)).toSorted(), ['legacy', 'secret'].map((name) => join(copy, name)));
    await p.change(() => p.b.store.decisions.change(p.id, (kept) => kept.slice(1)));
    assert.deepEqual(await p.rulesOf(copy), ['legacy']);
  }
});

test('a missing copy keeps every rule except the one revoked', async () => {
  const p = await protecting(['secret', 'legacy']);
  const copy = p.copy(['secret', 'legacy']);
  p.write(p.path, ['secret']);
  assert.deepEqual(await p.rulesOf(copy), ['legacy', 'secret']);
  await p.change();
  rmSync(join(copy, NOTES));
  assert.deepEqual(await p.rulesOf(copy), ['legacy', 'secret']);
  await p.change(() => p.b.store.decisions.change(p.id, (kept) => kept.slice(1)));
  assert.deepEqual(await p.rulesOf(copy), ['legacy']);
});

test('notes that were emptied, or a rule taken back in Faber, lift the rule', async () => {
  const p = await protecting(['secret', 'legacy']);
  assert.deepEqual(await p.rulesOf(p.path), ['legacy', 'secret']);
  p.write(p.path, ['legacy']);
  assert.deepEqual(await p.rulesOf(p.path), ['legacy'], 'the person edited the file');
  p.write(p.path, []);
  assert.deepEqual(await p.rulesOf(p.path), []);
  rmSync(join(p.path, NOTES));
  assert.deepEqual(await p.rulesOf(p.path), [], 'nothing was protected when it went');
  p.write(p.path, ['secret']);
  assert.deepEqual(await p.rulesOf(p.path), ['secret']);
  await p.change(() => p.b.store.decisions.change(p.id, () => []));
  assert.deepEqual(await p.rulesOf(p.path), [], 'they stand and the person keeps them no more');
  await p.b.store.keepDecision(p.id, 'Use tabs.', [p.id]);
  rmSync(join(p.path, NOTES));
  assert.deepEqual(await p.rulesOf(p.path), [], 'and the list from before that does not come back');
});

test('notes that are there and cannot be read keep the list of their own folder, and with none seen nothing starts', async () => {
  const p = await protecting(['secret']);
  const copy = p.copy(['legacy', 'secret']);
  p.write(p.path, ['legacy']);
  await keeps(p.b, p.id, p.path);
  p.write(p.path, ['secret']);
  assert.deepEqual(await p.rulesOf(copy), ['legacy', 'secret']);
  p.breaks(copy);
  assert.deepEqual([await p.rulesOf(copy), await p.rulesOf(copy)], [['legacy', 'secret'], ['legacy', 'secret']], 'not the shorter list of the project');
  await p.change();
  assert.deepEqual(await p.rulesOf(copy), ['legacy', 'secret'], 'a save in the project says nothing of what the copy forbade');
  await p.rulesOf(p.path);
  p.breaks(p.path);
  assert.deepEqual(await p.rulesOf(p.path), ['secret']);
  await p.change();
  assert.equal(await p.rulesOf(p.path), 'error.memory.rulesRead', 'the save may have added one');
  assert.equal(await p.rulesOf(copy), 'error.memory.rulesRead');
  assert.equal(await p.rulesOf(p.b.folder('bare')), 'error.memory.rulesRead', 'nor for a copy that follows them');
});

test('overlapping saves take turns and the next read remembers the addition', async () => {
  const p = await protecting(['secret']);
  const one = await p.projects.changing(p.id);
  let entered = false;
  const second = p.projects.changing(p.id).then((over) => (entered = true, over));
  await p.b.store.decisions.change(p.id, () => []);
  assert.deepEqual(await p.rulesOf(p.path), ['secret'], 'the approval is away and nothing was seen before the save but by the save');
  assert.equal(entered, false);
  one();
  const two = await second;
  p.write(p.path, ['legacy']);
  await keeps(p.b, p.id, p.path);
  const reading = p.rulesOf(p.path);
  two();
  assert.deepEqual(await reading, ['legacy']);
  rmSync(join(p.path, NOTES));
  assert.deepEqual(await p.rulesOf(p.path), ['legacy']);
});

test('rewording a rule in Memory never reads as no rule, at any step of it', async () => {
  const p = await protecting(['secret']);
  const { sessions, workers } = p.b.s;
  // As the real one does: the project knows of the save before any of it is written, and until it is over.
  Object.assign(sessions, { neverTouch: async (_: string, change: () => Promise<unknown>) => {
    const saved = await p.projects.changing(p.id);
    try { return await change(); } finally { saved(); }
  } });
  const pool = workersOf();
  after(() => pool.close());
  const seen: unknown[] = [];
  const look = async (when: string) => void seen.push([when, await p.rulesOf(p.path)]);
  const run = workers.run.bind(workers) as (...asked: unknown[]) => Promise<unknown>;
  Object.assign(workers, { run: async (...asked: unknown[]) => {
    if (asked[0] !== 'applyEdit') return run(...asked);
    assert.equal((await p.b.store.decisions.read(p.id)).length, 0, 'the old review went first');
    await look('before');
    // In a worker, as in the app: there the edit takes turns with the others by a lock the engine's thread holds here.
    const made = await (pool.run as (...asked: unknown[]) => Promise<unknown>)(...asked);
    await look('written');
    return made;
  } });
  const [file] = (await list(p.path)).files;
  const [entry] = file!.entries;
  await editProjectMemory(p.b.s, p.id, { path: NOTES, revision: file!.revision, start: entry!.start, end: entry!.end, text: '- Never touch `secret` or `legacy`. [by person]' });
  await look('over');
  assert.deepEqual(seen, [['before', ['secret']], ['written', ['secret']], ['over', ['legacy', 'secret']]]);
});

test('a paused approval read cannot mix with a later edit', async () => {
  const p = await protecting(['secret']);
  const decisions = p.b.store.decisions as { checked: typeof p.b.store.decisions.checked };
  const { checked } = decisions;
  const [read, go] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  decisions.checked = async (id) => {
    const kept = await checked(id);
    read.resolve();
    await go.promise;
    return kept;
  };
  const reading = p.projects.neverTouch(p.id, p.path);
  await read.promise;
  let checks = 0;
  decisions.checked = (id) => (++checks, checked(id));
  const edit = p.projects.changing(p.id).then(async (over) => {
    p.write(p.path, ['legacy']);
    await keeps(p.b, p.id, p.path);
    over();
  });
  const next = p.projects.neverTouch(p.id, p.path);
  await new Promise(setImmediate);
  assert.equal(checks, 0, 'neither the save nor the later read can pass the paused read');
  go.resolve();
  assert.deepEqual(await reading, [join(p.path, 'secret')]);
  await edit;
  assert.deepEqual(await next, [join(p.path, 'legacy')]);
  rmSync(join(p.path, NOTES));
  assert.deepEqual(await p.rulesOf(p.path), ['legacy']);
});

test('a failed first snapshot leaves the next start free to retry', async () => {
  const p = await protecting(['secret']);
  const back = unread(p.b);
  let failed: unknown;
  const first = refusal(p.projects.changing(p.id)).then((result) => (failed = result));
  await until(() => (p.b.clock.tick(250), failed !== undefined));
  assert.equal(await first, 'error.memory.approvalsRead', 'no save enters the gap without a safe list');
  back();
  assert.deepEqual(await p.rulesOf(p.path), ['secret']);
  const saved = await p.projects.changing(p.id);
  await p.b.store.decisions.change(p.id, () => []);
  assert.deepEqual(await p.rulesOf(p.path), ['secret'], 'a save that hangs cannot lift it');
  saved();
});

test('an expired read after a save cannot reuse an empty snapshot', async () => {
  const p = await protecting([]);
  await p.change(async () => {
    p.write(p.path, ['secret']);
    await keeps(p.b, p.id, p.path);
  });
  assert.equal(await refusal(p.projects.neverTouch(p.id, p.path, 0)), 'error.memory.rulesRead');
  assert.deepEqual(await p.rulesOf(p.path), ['secret']);
});

test('a save spends its read deadline in the queue only once', async () => {
  const p = await protecting(['secret']);
  await p.rulesOf(p.path);
  let reads = 0;
  const held = Promise.withResolvers<never[]>();
  Object.assign(p.b.store.decisions, { checked: () => (++reads, held.promise) });
  const reading = p.projects.neverTouch(p.id, p.path);
  const saving = p.projects.changing(p.id);
  await new Promise(setImmediate);
  p.b.clock.tick(10_000);
  await reading;
  await new Promise(setImmediate);
  held.resolve([]);
  (await saving)();
  assert.equal(reads, 1);
});

test('expiry during damage recovery prevents another approval read', async () => {
  const p = await protecting([]);
  let reads = 0;
  Object.assign(p.b.store.decisions, { checked: async () => {
    reads++;
    throw new Fail('error.store.corrupt');
  } });
  Object.assign(p.b.store, { setDecisionsAside: async () => (p.b.clock.tick(10_000), false) });
  const reading = refusal(p.projects.neverTouch(p.id, p.path));
  await new Promise(setImmediate);
  p.b.clock.tick(250);
  assert.equal(await reading, 'error.memory.rulesRead');
  await new Promise(setImmediate);
  assert.equal(reads, 2);
});

test('an early timer abandons recovery before the clock reaches the deadline', async () => {
  const p = await protecting([]);
  const clock = p.b.clock;
  clock.steady = () => 0;
  let active = true;
  Object.assign(p.b.store.decisions, { checked: async () => { throw new Fail('error.store.corrupt'); } });
  Object.assign(p.b.store, { setDecisionsAside: async (current: () => boolean) => {
    clock.tick(10_000);
    active = current();
    return false;
  } });
  const reading = refusal(p.projects.neverTouch(p.id, p.path));
  await new Promise(setImmediate);
  clock.tick(250);
  assert.equal(await reading, 'error.memory.rulesRead');
  assert.equal(active, false);
});

test('a retry that reports damage after expiry cannot set the record aside', async () => {
  const p = await protecting(['secret']);
  const retry = Promise.withResolvers<never>();
  let reads = 0;
  let aside = false;
  Object.assign(p.b.store.decisions, { checked: async () => {
    if (++reads === 1) throw new Fail('error.store.read');
    return retry.promise;
  } });
  Object.assign(p.b.store, { setDecisionsAside: async () => (aside = true) });
  const reading = refusal(p.projects.neverTouch(p.id, p.path));
  await new Promise(setImmediate);
  p.b.clock.tick(250);
  await new Promise(setImmediate);
  assert.equal(reads, 2);
  p.b.clock.tick(10_000);
  assert.equal(await reading, 'error.memory.rulesRead');
  retry.reject(new Fail('error.store.corrupt'));
  await new Promise(setImmediate);
  assert.equal(aside, false);
});

test('a stalled first read expires and a later start retries', async () => {
  const p = await protecting(['secret']);
  const decisions = p.b.store.decisions as { checked: typeof p.b.store.decisions.checked };
  const { checked } = decisions;
  const held = Promise.withResolvers<never[]>();
  decisions.checked = () => held.promise;
  const stalled = async () => {
    const result = refusal(p.projects.neverTouch(p.id, p.path));
    await new Promise(setImmediate);
    p.b.clock.tick(10_000);
    return result;
  };
  assert.equal(await stalled(), 'error.memory.rulesRead');
  decisions.checked = checked;
  assert.deepEqual(await p.rulesOf(p.path), ['secret']);
  decisions.checked = () => held.promise;
  assert.deepEqual(await stalled(), [join(p.path, 'secret')]);
  held.resolve([]);
  decisions.checked = checked;
  await new Promise(setImmediate);
  rmSync(join(p.path, NOTES));
  assert.deepEqual(await p.rulesOf(p.path), ['secret']);
});

test('a damaged record of what the person keeps is set aside and said, and every rule they wrote holds until they keep again', async () => {
  for (const damaged of ['{"', '']) {
    const p = await protecting([]);
    const other = p.b.folder('other', { 'secret/a.txt': 'a', 'legacy/a.txt': 'a', [NOTES]: `${RULE('secret')}- Never touch \`legacy\`. [by AI]\n` });
    const { id } = await p.b.projects.openFolder(other);
    const record = join(p.b.data, RECORD);
    const aside = (n = ''): string => join(p.b.data, `faber-trust/decisions-kept.damaged${n}.json`);
    writeFileSync(record, damaged);
    const said = () => p.b.told.filter((e) => e.type === 'saveFailed');
    assert.deepEqual([await p.rulesOf(p.path), await p.rulesOf(other, id)], [[], ['secret']], 'a project without a rule starts, one with a rule has it');
    assert.deepEqual(said(), [{ type: 'saveFailed', key: 'error.memory.approvalsDamaged' }], 'once');
    assert.deepEqual([existsSync(record), readFileSync(aside(), 'utf8')], [false, damaged], 'nothing is deleted');
    await keeps(p.b, id, other);
    assert.equal((await p.b.store.decisions.read(id)).length, 1, 'Keep writes a new record');
    p.write(p.path, ['legacy']);
    assert.deepEqual(await p.rulesOf(p.path), ['legacy'], 'the other projects were not looked at yet');
    writeFileSync(record, '[');
    assert.deepEqual(await p.rulesOf(other, id), ['secret']);
    assert.deepEqual([readFileSync(aside(), 'utf8'), readFileSync(aside('-2'), 'utf8')], [damaged, '['], 'the first one is not written over');
  }
});

test('that nothing was kept is no answer once the record was lost', async () => {
  const p = await protecting([]);
  p.write(p.path, ['secret']);
  assert.deepEqual(await p.rulesOf(p.path), [], 'they never kept it');
  writeFileSync(join(p.b.data, RECORD), '[');
  assert.deepEqual(await p.rulesOf(p.path), ['secret']);
  unread(p.b);
  assert.equal(await p.rulesOf(p.copy(['legacy'])), 'error.memory.approvalsRead');
});

test('a damaged record that is whole a moment later is not set aside', async () => {
  const p = await protecting(['secret']);
  const record = join(p.b.data, RECORD);
  const whole = readFileSync(record, 'utf8');
  writeFileSync(record, whole.slice(0, 5));
  const reading = p.projects.neverTouch(p.id, p.path);
  let over = false;
  void reading.then(() => (over = true));
  for (let n = 0; n < 20; n += 1) await new Promise((done) => setTimeout(done, 5));
  p.b.clock.tick(249);
  await new Promise(setImmediate);
  assert.equal(over, false, 'not at once: whoever writes the file needs the moment');
  writeFileSync(record, whole);
  p.b.clock.tick(1);
  assert.deepEqual(await reading, [join(p.path, 'secret')]);
  assert.deepEqual([readFileSync(record, 'utf8'), p.b.told.filter((e) => e.type === 'saveFailed')], [whole, []]);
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
  assert.deepEqual(done, ['apps true', 'apps true', 'apps false', 'terminals false']);
  assert.deepEqual(gone, [{ project: id, removed: true }]);
  assert.deepEqual((await b.ask('projects', {})).map((p) => p.id), [other.id]);
  assert.equal(readFileSync(join(path, 'a.txt'), 'utf8') + readFileSync(join(path, '.faber/taste.md'), 'utf8'), 'a- Warm.\n');
  assert.ok(b.s.conversations.get(c), 'its conversations stay');
  assert.equal(await refusal(b.ask('remove_project', { id })), 'error.project.notFound');
});

test('removing a project while its app is being confirmed never leaves both waiting for each other', async () => {
  const b = await projectsBench({
    more: {
      projects: projectsWith(() => ({
        // As `run_app.ts` does: an app that is starting is waited for, and it keeps what the person confirmed in the project.
        stopApps: async (id) => void (await b.projects.edit(id, (p) => ({ ...p, paused: true })).catch(() => {})),
        endTerminals: () => {},
      })),
    },
  });
  const { id } = await b.projects.openFolder(b.folder('site'));
  let removed = false;
  void b.ask('remove_project', { id }).then(() => { removed = true; });
  await until(() => removed);
  assert.equal(b.projects.get(id), undefined);
});

test('a reply that starts while a removal is being saved keeps the project', async () => {
  const b = await projectsBench();
  const { id } = await b.projects.openFolder(b.folder('site'));
  const c = inProject(b, id);
  const write = b.s.store.writeJson;
  Object.assign(b.s.store, { writeJson: async (...args: Parameters<typeof write>) => (await write(...args), void b.working.add(c)) });
  assert.equal(await refusal(b.ask('remove_project', { id })), 'error.project.busy');
  assert.ok(b.projects.get(id));
});

test('a folder added again after its project was removed is the same project, so its conversations are back', async () => {
  const b = await projectsBench();
  const path = b.folder('site');
  const { id } = await b.projects.openFolder(path);
  await b.projects.edit(id, (p) => ({ ...p, separateCopies: false, disabledMcpServers: ['m'], limits: { requirePublishApproval: true }, paused: true, starts: { choice: { vendor: 'claude' }, access: 'dontAsk' }, appStamp: 'x' }));
  await b.ask('remove_project', { id });
  const other = await b.projects.openFolder(b.folder('other'));
  assert.notEqual(other.id, id, 'another folder is another project');
  const back = await b.projects.openFolder(path);
  assert.deepEqual(back, { id, name: 'site', path, separateCopies: false, disabledMcpServers: ['m'], limits: { requirePublishApproval: true }, paused: true, state: 'present', repository: back.repository }, 'its limits hold, and what the person allowed there is asked again');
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

test('a new conversation starts with what the earlier ones of its project concluded, and with no other', async () => {
  const b = await projectsBench();
  const { id } = await b.projects.openFolder(b.folder('site'));
  const { id: other } = await b.projects.openFolder(b.folder('other'));
  const ended = (projectId: string, title: string, recap: string, more: object = {}): string =>
    b.s.conversations.create({ area: 'project', projectId, title, updatedAt: 5, messages: [
      { id: `${title}-q`, role: 'user', text: 'do it', at: 4 },
      { id: `${title}-a`, role: 'assistant', text: 'ok', at: 5, status: 'done', wrapUp: { recap, done: true, outcome: 'done' } },
    ], ...more } as never).id;
  const first = ended(id, 'Sword', 'The sword hits for 42.');
  ended(other, 'Elsewhere', 'Nothing of this project.');
  ended(id, 'Piece', 'A piece of a bigger work.', { startedBy: first });
  const card = (await b.projects.startCard(inProject(b, id))).text ?? '';
  assert.ok(card.includes(`"Sword": "The sword hits for 42." (${first})`), card);
  assert.ok(!card.includes('Nothing of this project') && !card.includes('A piece of'));
  assert.ok(!((await b.projects.startCard(first)).text ?? '').includes('Sword'), 'a conversation is not told of itself');
});
