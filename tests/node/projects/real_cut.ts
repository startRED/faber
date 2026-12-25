// A replacement cut by one engine and opened by the other, both ways, on one real catalog tool. Not a unit test: it brings the
// tool from its own pin and runs the first engine (`scripts/compare/engine.mjs`), and ends only that program. Run by hand:
//   node tests/node/projects/real_cut.ts <an existing folder> [catalog id]
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { Engine } from '../../../scripts/compare/engine.mjs';
import { type Closable, type HeldFile, openCatalogFile } from '../../../src/native/index.ts';
import type { Step } from '../../../src/projects/tools.ts';
import { tools } from '../../../src/projects/tools.ts';
import { archivePath, archiveUrl } from '../../../src/projects/tools/catalog.ts';
import type { ToolItem } from '../../../src/shared/projects.ts';

const [parent, id = 'systematic-debugging'] = process.argv.slice(2);
if (parent === undefined) throw new Error('Say which folder to work in.');
const base = mkdtempSync(join(realpathSync(parent), 'real-cut-'));
const OLD = '\nAn older text.\n';
const reach = { version: '0.0.0-proof' };
const item = tools({ data: base, reach }).items.find((one) => one.id === id) ?? assert.fail(`${id} is not in the catalog`);
const archive = Buffer.from(await (await fetch(archiveUrl(item))).arrayBuffer());
const site = createServer((request, response) => void (request.url === archivePath(item) ? response.end(archive) : response.writeHead(404).end()));
await new Promise<void>((done) => void site.listen(0, '127.0.0.1', done));
const source = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;

interface World { readonly world: string; readonly data: string; readonly root: string; readonly live: string; readonly kept: string }
let count = 0;
const open = (data: string, items: readonly ToolItem[] = [item], fault?: (step: Step) => void) => tools({ data, items, plugins: [], reach, source, ...(fault ? { fault } : {}) });
/** The tool as an older pin left it. */
async function older(): Promise<World> {
  const world = join(base, `${count++}`);
  const data = join(world, 'data');
  for (const name of ['data', 'tmp', 'home']) mkdirSync(join(world, name), { recursive: true });
  await open(data).install(item, 'person');
  const root = join(data, 'tools');
  const live = join(root, 'plugin/skills', id);
  appendFileSync(join(live, 'SKILL.md'), OLD);
  writeFileSync(join(root, 'installed.json'), JSON.stringify({ [id]: 'older' }));
  return { world, data, root, live, kept: join(root, 'replacements', id) };
}
const journal = ({ kept }: World): { finished: boolean; rolled_back: boolean } => JSON.parse(readFileSync(join(kept, 'state.json'), 'utf8')) as { finished: boolean; rolled_back: boolean };
const undone = (at: World): void => {
  assert.ok(readFileSync(join(at.live, 'SKILL.md'), 'utf8').endsWith(OLD), 'the old copy is back');
  assert.deepEqual(JSON.parse(readFileSync(join(at.root, 'installed.json'), 'utf8')), { [id]: 'older' });
  assert.deepEqual([journal(at).finished, journal(at).rolled_back], [false, true]);
};
const first = async <T>({ world }: World, work: (engine: Engine) => Promise<T>): Promise<T> => {
  const engine = new Engine('rust', world, [], source);
  try {
    await engine.started();
    return await work(engine);
  } finally {
    await engine.stop();
  }
};
/** The first engine opens the folder and can change the tool again. */
const goesOn = (at: World): Promise<void> => first(at, async (engine) => {
  const prepared = await engine.call('tools_prepare_replacement', { id });
  assert.ok('ok' in prepared, JSON.stringify(prepared));
  undone(at);
  const replaced = await engine.call('tools_replace', { plan: (prepared.ok as { plan: unknown }).plan });
  assert.ok(!('error' in replaced), JSON.stringify(replaced));
  assert.equal(journal(at).finished, true);
});

const soon = (): Promise<void> => new Promise((done) => void setTimeout(done, 1));
const until = async <T>(look: () => T | undefined): Promise<T> => {
  for (const end = Date.now() + 30_000; Date.now() < end; await soon()) {
    const found = look();
    if (found !== undefined) return found;
  }
  throw new Error('waited too long');
};
/** Where the first engine is stopped: a file held open makes its next step wait, and it is ended while it waits. */
const STOPS: Readonly<Record<string, { hold(at: World): Promise<HeldFile>; reached(at: World): boolean }>> = {
  'the journal alone': { hold: ({ live }) => openCatalogFile(live, 'SKILL.md'), reached: ({ kept }) => existsSync(join(kept, 'state.json')) },
  'the old copy moved away': {
    async hold({ root }) {
      const made = await until(() => readdirSync(root).find((name) => name.startsWith('.staging-') && existsSync(join(root, name, 'SKILL.md'))));
      return openCatalogFile(join(root, made), 'SKILL.md');
    },
    reached: ({ kept }) => existsSync(join(kept, 'old')),
  },
  'the new copy in place': { hold: ({ root }) => openCatalogFile(root, 'installed.json'), reached: ({ kept, live }) => existsSync(join(kept, 'old')) && existsSync(live) },
};
async function cutByFirst(at: World, name: string): Promise<void> {
  const stop = STOPS[name]!;
  const engine = new Engine('rust', at.world, [], source);
  let held: Closable | undefined;
  try {
    await engine.started();
    const { ok } = (await engine.call('tools_prepare_replacement', { id })) as { ok: { plan: unknown } };
    if (name !== 'the old copy moved away') held = await stop.hold(at);
    void engine.call('tools_replace', { plan: ok.plan }).catch(() => {});
    held ??= await stop.hold(at);
    await until(() => stop.reached(at) || undefined);
  } finally {
    engine.child.kill();
    await engine.exited;
    held?.close();
  }
  assert.deepEqual([journal(at).finished, journal(at).rolled_back], [false, false], 'it was cut');
}

const say = (text: string): void => console.log(`ok  ${text}`);
try {
  const later: ToolItem = { ...item, commit: 'f'.repeat(40), digest: 'f'.repeat(64) };
  const another: ToolItem = { ...item, id: 'another' };
  for (const name of Object.keys(STOPS)) {
    for (const [catalog, items] of [['the same catalog', [item]], ['a newer pin', [later]]] as const) {
      const at = await older();
      await cutByFirst(at, name);
      assert.deepEqual([...(await open(at.data, items).recover())], []);
      undone(at);
      await goesOn(at);
      say(`cut by the first engine with ${name}, undone by this one with ${catalog}, and the first goes on`);
    }
    const at = await older();
    await cutByFirst(at, name);
    assert.deepEqual([...(await open(at.data, [another]).recover())], []);
    await goesOn(at);
    say(`cut by the first engine with ${name}, left alone by this one without the tool, and the first undoes it`);
  }
  // This engine cut: the disk as its own steps leave it when nothing more runs.
  const halt = new Promise<never>(() => {});
  const cutHere = async (at: World, wanted: Step, work: (store: ReturnType<typeof open>) => Promise<unknown>): Promise<void> => {
    await new Promise<void>((reached) => {
      const store = open(at.data, [item], ((step: Step) => (step === wanted ? (reached(), halt) : undefined)) as (step: Step) => void);
      void work(store);
    });
  };
  const published = await older();
  await cutHere(published, 'published', async (store) => store.replace(await store.capture(id)));
  await goesOn(published);
  say('cut by this engine with the new copy in place, undone by the first');
  const recovering = await older();
  await cutByFirst(recovering, 'the new copy in place');
  await cutHere(recovering, 'recovery', (store) => store.recover());
  assert.ok(!existsSync(recovering.live));
  await goesOn(recovering);
  say('cut by the first, and this one cut while it undid it: undone by the first');
} finally {
  site.close();
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
process.exit(0);
