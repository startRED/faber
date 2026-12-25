// node same.mjs <old checkout> <new checkout> <work folder>: both save the same awkward project; what they saved is compared.
import { execFileSync } from 'node:child_process';
import { closeSync, ftruncateSync, linkSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const [first, second, work, only] = process.argv.slice(2);
const top = path.join(path.resolve(work), 'same');
const site = path.join(top, 'site');
const names = JSON.parse(only ? readFileSync(path.join(top, 'names.json'), 'utf8') : 'null') ?? [];
const write = (name, bytes) => { mkdirSync(path.dirname(path.join(site, name)), { recursive: true }); writeFileSync(path.join(site, name), bytes); };
// Each step leaves the tree the same for both: fixed bytes, fixed times.
const step = (n) => { for (let i = n; i < 1500; i += 97) { write(`src/part${i % 40}/file${i}.js`, `step ${n} of ${i}\n`); utimesSync(path.join(site, `src/part${i % 40}/file${i}.js`), 1e6 + n, 1e6 + n); } };
if (only) {
  const { History } = await import(pathToFileURL(path.join(path.resolve(only === 'old' ? first : second), 'src/projects/rewind.ts')).href);
  const data = path.join(top, only);
  mkdirSync(data);
  const listing = Buffer.from(names.map((n) => `${n}\0`).join(''));
  const history = await History.open(realpathSync.native(data), 1, async ({ ignored }) => (ignored ? Buffer.from('build/\0') : listing));
  for (let i = 0; i < 1500; i++) if (i % 97 < 3) write(names[i], Buffer.alloc((i % 60) * 701, `${i % 60} `));
  const said = [];
  for (let n = 0; n < 3; n++) {
    step(n);
    const id = `m${n}`;
    const point = await history.capture({ root: realpathSync.native(site), conversation: '3611dcb7-6387-47c6-8b25-1b6f20903171', saved: { sessions: {}, tentative: {}, choice: null, plan: null, context: null, summary: null }, message: id, turn: id, at: n + 2, unknownAuthor: false });
    const store = path.join(data, 'rewind', readdirSync(path.join(data, 'rewind')).find((x) => /^[0-9a-f]{64}$/.test(x)));
    const { before } = JSON.parse(readFileSync(path.join(store, 'points', `${point.id}.json`), 'utf8'));
    // The two write their changes at different moments: only these three say when.
    const files = Object.fromEntries(Object.entries(before.files).map(([name, { identity, token, pack, ...rest }]) => [name, { ...rest, hasToken: token !== undefined && token !== null }]));
    const packs = readdirSync(path.join(store, 'objects/pack')).sort().map((x) => [x, readFileSync(path.join(store, 'objects/pack', x)).toString('base64')]);
    said.push({ before: { ...before, files }, coverage: point.coverage, work: { ...history.work }, packs });
  }
  history.close();
  writeFileSync(path.join(top, `${only}.json`), JSON.stringify(said));
  process.exit(0);
}
rmSync(top, { recursive: true, force: true });
mkdirSync(path.join(top, 'outside'), { recursive: true });
writeFileSync(path.join(top, 'outside/theirs'), 'theirs');
for (let i = 0; i < 1500; i++) names.push(`src/part${i % 40}/file${i}.js`);
names.forEach((n, i) => write(n, Buffer.alloc((i % 60) * 701, `${i % 60} `)));
for (let i = 0; i < 90; i++) { names.push(`mid/${i}`); write(`mid/${i}`, Buffer.alloc(180_000 + i * 1000, `mid ${i} `)); }
const deep = `${'a folder with a long name/'.repeat(12)}deep.txt`;
for (const n of [deep, 'Ünïcödé 文件.txt', 'large', 'edge', 'over', 'secrets.yaml', '.env', 'conf/id_rsa', 'twice', 'written', 'nested/.git/config', 'nested/source', 'empty']) {
  names.push(n);
  write(n, n === 'large' ? Buffer.alloc(3e6, 'large') : n === 'edge' ? Buffer.alloc(262144, 'e') : n === 'over' ? Buffer.alloc(262145, 'o') : n === 'empty' ? '' : `text of ${n}`);
}
const huge = openSync(path.join(site, 'huge'), 'w');
ftruncateSync(huge, 8 * 1024 * 1024 + 1);
closeSync(huge);
linkSync(path.join(site, 'twice'), path.join(site, 'again'));
symlinkSync(path.join(top, 'outside'), path.join(site, 'junction'), 'junction');
names.push('huge', 'again', 'junction', 'junction/theirs', 'gone', 'gone/below', 'src', 'large/below', '../outside/theirs');
writeFileSync(path.join(top, 'names.json'), JSON.stringify(names));
const writer = openSync(path.join(site, 'written'), 'r+');
for (const which of ['old', 'new']) execFileSync(process.execPath, [import.meta.filename, first, second, work, which], { stdio: 'inherit' });
closeSync(writer);
const [a, b] = ['old', 'new'].map((which) => JSON.parse(readFileSync(path.join(top, `${which}.json`), 'utf8')));
for (const n of [0, 1, 2]) {
  for (const key of ['before', 'coverage', 'work', 'packs']) console.log(`look ${n + 1} ${key}: ${JSON.stringify(a[n][key]) === JSON.stringify(b[n][key]) ? 'same' : 'DIFFERENT'}`);
  console.log('   ', JSON.stringify(b[n].coverage), JSON.stringify(b[n].work), 'packs', b[n].packs.length, 'files', Object.keys(b[n].before.files).length, 'skipped', b[n].before.skipped.join(','), 'absent', b[n].before.absent.join(','));
}
rmSync(top, { recursive: true, force: true });
