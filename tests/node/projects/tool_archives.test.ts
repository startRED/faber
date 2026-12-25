import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { folderDigest } from '../../../src/projects/tools/kits/files.ts';
import { portableName, portablePath } from '../../../src/projects/tools/names.ts';
import { downloadTree, extractTree, type TreeFiles } from '../../../src/projects/tools/npm.ts';
import { extractPackage, extractSkill, unpackTar, unpackZip } from '../../../src/projects/tools/unpack.ts';
import type { ToolItem } from '../../../src/shared/projects.ts';
import { temporaryFolder } from '../temp.ts';
import { type Files, integrityOf, type Net, net, paxOf, pinnedTree, repoZip, saved, SKILL, tarOf, zipOf } from './support/tool_files.ts';

const dir = realpathSync(temporaryFolder('archives'));
const fresh = (): string => join(dir, randomUUID());

test('a name is portable only when every system holds it the same way', () => {
  for (const name of ['SKILL.md', 'a b', '.mcp.json', 'console.js', 'com10', 'ação']) assert.ok(portableName(name), name);
  for (const name of ['', '.', '..', 'a.', 'a ', 'a:b', 'a\\b', 'a?', 'a\n', 'NUL', 'nul.txt', 'com1.md', 'LPT¹', 'x'.repeat(256)]) assert.ok(!portableName(name), JSON.stringify(name));
  assert.ok(portablePath('a/b') && !portablePath('/a') && !portablePath('a//b') && !portablePath('a/../b') && !portablePath('C:/a'));
});

test('a skill unpacks only the files under its own path', async () => {
  const dest = fresh();
  await extractSkill(saved(dir, repoZip([['skills/careful/SKILL.md', SKILL], ['skills/careful/more/a.md', 'a'], ['skills/careless/b.md', 'b'], ['README.md', 'c']])), 'skills/careful', dest);
  assert.equal(readFileSync(join(dest, 'SKILL.md'), 'utf8'), SKILL);
  assert.deepEqual(readdirSync(dest, { recursive: true }).map((name) => String(name).replaceAll('\\', '/')).sort(), ['SKILL.md', 'more', 'more/a.md']);
  await assert.rejects(extractSkill(saved(dir, repoZip([['README.md', 'c']])), 'skills/careful', fresh()), /skills\/careful is not in the archive/);
});

test('a skill with a link, an unsafe name, a repeated name or a false size is refused', async () => {
  const at = 'skills/careful/';
  const cases: [RegExp, Buffer][] = [
    [/^A link in the skill/, zipOf([[`r/${at}SKILL.md`, 'target']], { mode: () => 0o120777 })],
    [/^Unsafe path/, repoZip([[`${at}../../../x`, 'x']])],
    [/^A name no system/, repoZip([[`${at}a:b`, 'x']])],
    [/^A name no system/, repoZip([[`${at}nul.txt`, 'x']])],
    [/^Two files differ only by case/, repoZip([[`${at}a`, 'x'], [`${at}A`, 'x']])],
    [/is not the size/, zipOf([[`r/${at}a`, 'some text']], { bend: (central) => central.writeUInt32LE(3, 24) })],
    [/^Invalid checksum/, zipOf([[`r/${at}a`, 'some text']], { bend: (central) => central.writeUInt32LE(1, 16) })],
    [/larger than a skill/, repoZip(Array.from({ length: 2001 }, (_, i) => [`${at}${i}`, '']))],
  ];
  for (const [why, bytes] of cases) await assert.rejects(extractSkill(saved(dir, bytes), 'skills/careful', fresh()), { message: why });
  assert.ok(!existsSync(join(dir, 'x')));
});

test('a package unpacks its plain files, and a link, another root or a repeated name refuses it', async () => {
  const dest = fresh();
  await extractPackage(saved(dir, tarOf([['package/', '', '5'], ['package/lib/a.js', 'a']])), dest);
  assert.equal(readFileSync(join(dest, 'lib/a.js'), 'utf8'), 'a');
  const cases: [RegExp, Parameters<typeof tarOf>[0]][] = [
    [/Not a plain file/, [['package/a', '', '2']]],
    [/Not a plain file/, [['package/a', '', '1']]],
    [/Outside the package/, [['other/a', 'a']]],
    [/A name no system/, [['package/../a', 'a']]],
    [/A name twice/, [['package/a', 'a'], ['package/A', 'b']]],
    [/error\.tools\.native/, [['package/build/x.NODE', 'a']]],
    [/error\.tools\.scripts/, [['package/package.json', '{"scripts":{"install":""}}']]],
    [/The package is empty/, []],
  ];
  for (const [why, files] of cases) await assert.rejects(extractPackage(saved(dir, tarOf(files)), fresh()), why);
});

test('a file npm gave a long name comes with its size twice, and two sizes refuse it', async () => {
  const name = `package/lib/${'n'.repeat(120)}/é.js`;
  const with_ = (size: number | string): string => saved(dir, tarOf([['PaxHeader/x', paxOf({ path: name, size, mtime: 1 }), 'x'], ['cut', 'some text'], ['package/b.js', 'b']]));
  const dest = fresh();
  await extractPackage(with_(9), dest);
  assert.equal(readFileSync(join(dest, name.slice('package/'.length)), 'utf8'), 'some text');
  assert.equal(readFileSync(join(dest, 'b.js'), 'utf8'), 'b', 'the record is of one entry only');
  for (const size of [8, 10, '', '-9', '9x']) await assert.rejects(extractPackage(with_(size), fresh()), /two sizes/, String(size));
  await assert.rejects(extractPackage(saved(dir, tarOf([['x', paxOf({ 'GNU.sparse.size': 9 }), 'x'], ['package/a', 'some text']])), fresh()), /not supported/);
});

test('a release archive writes only portable names, each once, and no link', async () => {
  const good: Files = [['bin/', ''], ['bin/run.exe', 'run'], ['LICENSE', 'text']];
  for (const [unpack, archive] of [[unpackZip, zipOf(good)], [unpackTar, tarOf([['bin/', '', '5'], ['bin/run.exe', 'run'], ['LICENSE', 'text']])]] as const) {
    const dest = fresh();
    mkdirSync(dest);
    await unpack(saved(dir, archive), dest);
    assert.equal(readFileSync(join(dest, 'bin/run.exe'), 'utf8'), 'run');
  }
  for (const name of ['../out', '/out', 'a:b', 'a\\b', 'x/nul']) {
    await assert.rejects(unpackZip(saved(dir, zipOf([[name, 'x']])), fresh()), /error\.tools\.digest/, name);
    await assert.rejects(unpackTar(saved(dir, tarOf([[name, 'x']])), fresh()), /error\.tools\.digest/, name);
  }
  await assert.rejects(unpackZip(saved(dir, zipOf([['a', 'x'], ['A', 'y']])), fresh()), /error\.tools\.digest/);
  await assert.rejects(unpackZip(saved(dir, zipOf([['a', 'b']], { mode: () => 0o120777 })), fresh()), /error\.tools\.digest/);
  await assert.rejects(unpackTar(saved(dir, tarOf([['a', '', '2']])), fresh()), /error\.tools\.digest/);
});

/** Downloads and unpacks a server's tree, as an install does. */
async function bring(item: ToolItem, reach: Net): Promise<string> {
  const got: TreeFiles = { files: [], packages: new Map() };
  const dest = fresh();
  await downloadTree(item.server!, dir, reach, got);
  await extractTree(item.server!, got.files[0]!.path, got.packages, dest);
  return dest;
}
const refused = async (item: ToolItem, archives: Record<string, Buffer>, key: string): Promise<Net> => {
  const reach = net(archives);
  await assert.rejects(bring(item, reach), { message: `error.tools.${key}` });
  return reach;
};
/** The tree with one package changed. */
const bent = (item: ToolItem, at: number, over: object): ToolItem => ({ ...item, server: { ...item.server!, tree: item.server!.tree!.map((one, i) => (i === at ? { ...one, ...over } : one)) } });

test('a pinned tree lands package by package where the catalog says, without following a redirect', async () => {
  const { item, archives } = await pinnedTree(dir);
  const reach = net(archives);
  assert.equal(await folderDigest(await bring(item, reach)), item.digest);
  assert.deepEqual(reach.asked, Object.keys(archives));
  assert.deepEqual(new Set(reach.redirects), new Set(['manual']));
  const [first, ...rest] = Object.keys(archives);
  const moved = net({ [first!]: () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:9/elsewhere.tgz' } }), ...Object.fromEntries(rest.map((key) => [key, archives[key]!])), '/elsewhere.tgz': archives[first!]! });
  await assert.rejects(bring(item, moved), { message: 'error.tools.host' });
  assert.deepEqual(moved.asked, [first]);
});

test('a package with another digest, a script or a native addon refuses the whole tree', async () => {
  const { item, archives } = await pinnedTree(dir);
  await refused(bent(item, 2, { integrity: item.server!.tree![0]!.integrity }), archives, 'integrity');
  for (const name of ['preinstall', 'install', 'postinstall']) {
    const made = await pinnedTree(dir, { scripts: { [name]: '' } });
    await refused(made.item, made.archives, 'scripts');
  }
  for (const name of ['binding.gyp', 'build/native.node', 'build/Native.NODE']) {
    const made = await pinnedTree(dir, { leaf: [[name, 'native payload']] });
    await refused(made.item, made.archives, 'native');
  }
});

test('another host, a path out of the tree or too many packages is refused before any request', async () => {
  const { item, archives } = await pinnedTree(dir);
  for (const host of ['https://github.com', 'http://registry.npmjs.org', 'https://user@registry.npmjs.org', 'https://registry.npmjs.org:444', 'https://registry.npmjs.org:443', 'https://registry.npmjs.org.evil.invalid']) {
    assert.deepEqual((await refused(bent(item, 2, { url: `${host}/@scope/leaf/-/leaf-1.0.0.tgz` }), archives, 'host')).asked, [], host);
  }
  for (const path of ['../outside', 'node_modules/middle/../../outside', 'node_modules/MIDDLE', 'run.js']) assert.deepEqual((await refused(bent(item, 2, { path }), archives, 'tree')).asked, [], path);
  for (const entry of ['../outside.js', '/outside.js', 'C:/outside.js', '..\\outside.js', 'run.js:stream', 'node_modules/../run.js', '', '.']) {
    assert.deepEqual((await refused({ ...item, server: { ...item.server!, entry } }, archives, 'tree')).asked, [], entry);
  }
  const many = Array.from({ length: 510 }, (_, i) => ({ ...item.server!.tree![1]!, path: `node_modules/package-${i}`, package: `package-${i}` }));
  assert.deepEqual((await refused({ ...item, server: { ...item.server!, tree: [...item.server!.tree!, ...many] } }, archives, 'size')).asked, []);
});

test('the size limit covers the whole tree, not each package', async () => {
  const { item, archives } = await pinnedTree(dir);
  const padding = Buffer.alloc(33 * 1024 * 1024);
  let heavy = item;
  for (const [at, name] of [[0, '@scope/tree'], [1, 'middle']] as const) {
    const address = Object.keys(archives)[at]!;
    archives[address] = tarOf([['package/package.json', JSON.stringify({ name, version: '1.0.0' })], ['package/padding.bin', padding]]);
    heavy = bent(heavy, at, { integrity: integrityOf(archives[address]) });
  }
  await refused(heavy, archives, 'size');
});

test('a package of a pinned tree may have one portable root of any name, never two', async () => {
  const { item, archives } = await pinnedTree(dir);
  const address = Object.keys(archives)[2]!;
  const manifest = JSON.stringify({ name: '@scope/leaf', version: '1.0.0', main: 'run.js', dependencies: {} });
  for (const [second, right] of [['node v22.20', true], ['another root', false]] as const) {
    archives[address] = tarOf([['node v22.20/package.json', manifest], [`${second}/run.js`, "module.exports = 'leaf';"]]);
    const own = bent(item, 2, { integrity: integrityOf(archives[address]) });
    if (right) assert.equal(await folderDigest(await bring(own, net(archives))), item.digest);
    else await refused(own, archives, 'tree');
  }
});
