// Builds the Windows installer of the Electron Faber into dist-installer/ (docs/dev/windows-installer.md).
//
//   node scripts/dist.mjs                       the app: `npm run build` first, then src/ and dist/ are packed
//   --set-version X.Y.Z   the version, when package.json's is not the one to build
//   --product Name        another product name, folder and registry keys: the only way to try an installer on a PC that
//                         has a real Faber
//   --edition             the test edition: the app itself knows --product as its name and keeps to a data folder of its own
//                         (src/edition.ts, docs/dev/dev-edition.md)
//   --define NAME         a switch of installer/windows/faber.nsi; --out and --electron <folder> name other places
//
// electron-builder is not used: it registers an app under a key and a folder of its own and would leave Faber 2.0's
// beside it, so the old Electron Faber needed three NSIS includes that fought its templates. One plain NSIS script keeps
// 2.0's places exactly, and swaps the files in whole or not at all.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { joinScripts } from './release/join-scripts.mjs';
import { needsOf, walk } from './release/package-files.mjs';

const root = path.resolve(import.meta.dirname, '..');
const LIST = 'resources/installed-files.txt';
/** Chromium's own words (menus of a page, form messages), for the languages Faber speaks. English is its fallback. */
const LOCALES = ['de', 'en-US', 'es', 'es-419', 'fr', 'pt-BR'];
/** Electron files Faber does without: the start page of a bare Electron, its version note, and the shader compiler of
 * WebGPU (25 MB; Chromium then uses `d3dcompiler_47.dll`, which it needs anyway). */
const LEFT_OUT = new Set(['version', 'dxcompiler.dll', 'dxil.dll', 'resources/default_app.asar']);
/** The NSIS that Tauri 2.12 downloads and 2.0 was built with. */
const NSIS = {
  url: 'https://github.com/tauri-apps/binary-releases/releases/download/nsis-3.13/nsis-3.13.zip',
  sha256: 'ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8',
  folder: 'nsis-3.13',
};
const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-preview\.(\d+))?$/;

/** The four numbers Windows wants. A preview of a line comes before its release, which gets the highest last number. */
export function fourNumbers(version) {
  const found = VERSION.exec(version);
  if (!found) throw new Error(`Not a Faber version: ${version}`);
  const last = found[4] === undefined ? 65535 : Number(found[4]);
  const numbers = [...found.slice(1, 4).map(Number), last];
  if (numbers.some((n) => n > 65535)) throw new Error(`Windows cannot hold this version: ${version}`);
  return numbers.join('.');
}

/** Whether an Electron file, by its path with `/`, goes into Faber. */
export function wanted(file) {
  if (LEFT_OUT.has(file)) return false;
  const locale = /^locales\/(.+)\.pak$/.exec(file);
  return !locale || LOCALES.includes(locale[1]);
}

/** A source file as Node and Electron run it from the package: no types, and imports that name the `.js` beside it. */
export function plainScript(source) {
  return stripTypeScriptTypes(source).replace(/(['"`])(\.{1,2}\/[^'"`\n]+)\.ts\1/g, '$1$2.js$1');
}

/** The installer's list of files, by their Windows paths. `faber.exe` comes once all the rest is there,
 * and after it the command line that starts it: beside an older `faber.exe` it would open that one as an app. */
export function fileList(files) {
  const all = [...new Set([...files, 'uninstall.exe', LIST])].map((file) => file.replaceAll('/', '\\'));
  const bad = all.find((file) => !/^[\x20-\x7e]+$/.test(file) || /[:"$*?]|\.\.|(?:^|\\)\.|^\\|\\\\|\\$/.test(file));
  if (bad !== undefined) throw new Error(`The installer cannot name this file: ${bad}`);
  const missing = programs.find((file) => !all.includes(file));
  if (missing) throw new Error(`There is no ${missing} to install`);
  return [...all.filter((file) => !programs.includes(file)).sort(), ...programs];
}

// The two packages before installed-files.txt. 1.0 shipped Electron, 2.0 only the three programs.
const programs = ['faber.exe', 'bin\\faber.exe'];
export const previousFiles = {
  one: [
    'chrome_100_percent.pak', 'chrome_200_percent.pak', 'd3dcompiler_47.dll', 'dxcompiler.dll', 'dxil.dll',
    'electron_wer.dll', 'ffmpeg.dll', 'icudtl.dat', 'libEGL.dll', 'libGLESv2.dll', 'LICENSE.electron.txt',
    'LICENSES.chromium.html', 'resources.pak', 'snapshot_blob.bin', 'v8_context_snapshot.bin', 'vk_swiftshader.dll',
    'vk_swiftshader_icd.json', 'vulkan-1.dll', ...LOCALES.map((name) => `locales\\${name}.pak`),
    'resources\\app.asar', 'resources\\elevate.exe', 'resources\\faber-sidecar.exe', 'resources\\default_app.asar',
    'Uninstall faber.exe', ...programs,
  ],
  two: ['uninstall.exe', ...programs],
};

function run(file, args, options = {}) {
  const result = spawnSync(file, args, { cwd: root, stdio: 'inherit', windowsHide: true, shell: false, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${path.basename(file)} failed: ${result.status ?? result.signal}`);
}

/** Copies a source folder as plain scripts: types stripped, everything else as it is. */
function scripts(from, to, take = () => true) {
  for (const file of walk(from).filter(take)) {
    const target = path.join(to, file.replace(/\.ts$/, '.js'));
    mkdirSync(path.dirname(target), { recursive: true });
    if (file.endsWith('.ts')) writeFileSync(target, plainScript(readFileSync(path.join(from, file), 'utf8')));
    else copyFileSync(path.join(from, file), target);
  }
}

/** The addon, in `resources` once: the app and the command line both look there first (src/native/index.ts). */
const ADDON = 'native/prebuilt';
/** Made by a run from the sources, never by the packed app (src/desktop/start.ts). */
const COMPILED = 'out/compiled';
/** What runs by itself: the window's process, the engine's, its worker threads and the command line. */
export const APP = ['src/desktop/start.js', 'src/host/main.js', 'src/worker/entry.js'];
export const CLI = 'src/cli/main.js';
/** What the test edition's uninstaller runs. */
export const EDITION_REMOVE = 'src/edition_remove.js';
/** What the installer runs to write down the place the person chose, and the uninstaller to clear it. */
export const PLACE_CHOICE = 'src/place_choice.js';
/** Windows' name for a Faber packed under another name, in its shortcuts and its windows. */
const bundleOf = (product) => `io.github.startred.faber.${product.toLowerCase()}`;
/** The packages the engine uses, and what of them runs. */
const PACKAGES = {
  entities: ['package.json', 'LICENSE', ...['index', 'decode', 'decode-codepoint', 'encode', 'escape', 'generated/decode-data-html', 'generated/decode-data-xml', 'generated/encode-html'].map((file) => `dist/esm/${file}.js`)],
  marked: ['package.json', 'LICENSE', 'lib/marked.esm.js'],
};

/** The files `entries` need, or an error that names what the package lacks. */
export const packedFor = (entries, staged) => followed(entries, staged).needed;
function followed(entries, staged) {
  const { needed, started, missing } = needsOf(entries, { staged, source: root, elsewhere: [ADDON, COMPILED], bundled: ['dist/'] });
  if (missing.length) throw new Error(`The package lacks what the app opens:\n  ${missing.join('\n  ')}`);
  return { needed, started };
}
/** Joins the app's scripts into a few files (join-scripts.mjs says why). The command line keeps its own, also in there: an AI's
 * tool server is started from the archive too. */
export async function joinApp(staged) {
  const cli = packedFor([CLI], staged);
  // A script of the sources that is JavaScript already is one Faber hands to a page: it is read, not run.
  const own = (file) => !cli.includes(file) && existsSync(path.join(root, file.replace(/\.js$/, '.ts')));
  const entries = [...new Set([...APP, ...followed(APP, staged).started])].filter(own);
  return joinScripts(staged, entries, cli);
}

/** The commit the package is made of, which Faber says in reports. */
function commit() {
  const said = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true, shell: false });
  return said.status === 0 ? said.stdout.trim() : undefined;
}

/** What goes into `app.asar`. */
export function stageApp(to, version, screen = path.join(root, 'dist'), edition) {
  if (!existsSync(path.join(screen, 'index.html'))) throw new Error('Run `npm run build` first: there is no screen in dist/');
  scripts(path.join(root, 'src'), path.join(to, 'src'), (file) => !/\.d\.ts$|(^|\/)README\.md$/.test(file));
  // The words the engine and the shell say by themselves.
  scripts(path.join(root, 'ui/locales'), path.join(to, 'ui/locales'));
  cpSync(path.join(root, 'assets'), path.join(to, 'assets'), { recursive: true });
  cpSync(screen, path.join(to, 'dist'), { recursive: true });
  for (const [name, files] of Object.entries(PACKAGES)) {
    for (const file of files) cpSync(path.join(root, 'node_modules', name, file), path.join(to, 'node_modules', name, file));
  }
  const { description, author, license } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  writeFileSync(path.join(to, 'package.json'), JSON.stringify({ name: 'faber', productName: edition ?? 'Faber', ...(edition && { edition: { name: edition, id: bundleOf(edition) } }), version, type: 'module', main: 'src/desktop/start.js', commit: commit(), description, author, license }, null, 2));
}

/** Gives a program Faber's icon and names instead of Electron's: Windows shows them in the taskbar and Task Manager. */
async function brand(ResEdit, file, version, name, product = 'Faber') {
  const exe = ResEdit.NtExecutable.from(readFileSync(file), { ignoreCert: true });
  const resources = ResEdit.NtExecutableResource.from(exe);
  const icon = ResEdit.Data.IconFile.from(readFileSync(path.join(root, 'installer/windows/icon.ico')));
  const old = ResEdit.Resource.IconGroupEntry.fromEntries(resources.entries);
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(resources.entries, old[0]?.id ?? 1, old[0]?.lang ?? 1033, icon.icons.map((item) => item.data));
  const [found] = ResEdit.Resource.VersionInfo.fromEntries(resources.entries);
  const info = found ?? ResEdit.Resource.VersionInfo.createEmpty();
  const four = fourNumbers(version);
  const language = { lang: 1033, codepage: 1200 };
  for (const other of info.getAllLanguagesForStringValues()) info.removeAllStringValues(other);
  info.setFileVersion(four, 1033);
  info.setProductVersion(four, 1033);
  info.setStringValues(language, {
    ProductName: product, FileDescription: name, FileVersion: version, ProductVersion: version, OriginalFilename: 'faber.exe', InternalName: 'faber',
    LegalCopyright: 'MIT License',
  });
  info.outputToResourceEntries(resources.entries);
  resources.outputResource(exe);
  writeFileSync(file, Buffer.from(exe.generate()));
}

async function nsis(tools) {
  const known = [process.env.FABER_NSIS, path.join(process.env.LOCALAPPDATA ?? '', 'tauri/NSIS')].filter(Boolean);
  for (const folder of known) {
    const file = path.join(folder, 'makensis.exe');
    if (existsSync(file) && spawnSync(file, ['-VERSION'], { encoding: 'utf8', windowsHide: true }).stdout?.trim() === 'v3.13') return file;
  }
  const file = path.join(tools, NSIS.folder, 'makensis.exe');
  if (existsSync(file)) return file;
  const answer = await fetch(NSIS.url);
  if (!answer.ok) throw new Error(`NSIS could not be downloaded: ${answer.status}`);
  const bytes = Buffer.from(await answer.arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== NSIS.sha256) throw new Error('The downloaded NSIS is not the expected one');
  mkdirSync(tools, { recursive: true });
  writeFileSync(path.join(tools, 'nsis.zip'), bytes);
  // Windows' own tar reads zip files; the one of Git for Windows does not.
  run(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', 'nsis.zip'], { cwd: tools });
  return file;
}

/** Makes a package trust another update key, so the proof can offer it updates without the owner's. */
function trust(staged, key) {
  const file = path.join(staged, 'src/desktop/update/release.js');
  const parts = readFileSync(file, 'utf8').split(/'dW50cnVzdGVkIGNvbW1lbnQ6[A-Za-z0-9+/=]+'/);
  if (parts.length !== 2 || !/^[A-Za-z0-9+/=]+$/.test(key)) throw new Error('The update key is not in its place once');
  writeFileSync(file, parts.join(`'${key}'`));
}

/** `key` stands in for the update key in a package of the proof; `installer: false` stops at the unpacked app. */
export async function dist({ version, product = 'Faber', edition = false, key, installer: packed = true, define = [], out = path.join(root, 'dist-installer'), electron } = {}) {
  if (process.platform !== 'win32') throw new Error('The Windows installer is built on Windows');
  // The joiner and the installer's compiler each look for it from a folder of their own.
  out = path.resolve(out);
  if (!/^[A-Za-z][A-Za-z0-9]{0,40}$/.test(product) || define.some((name) => !/^[A-Z_]+$/.test(name))) throw new Error('Not a name');
  if (edition && /^faber$/i.test(product)) throw new Error('The test edition needs a name of its own');
  // Under its name a normal Faber would open the installed one's data.
  if (!edition && /^fabertest$/i.test(product)) throw new Error('FaberTest is the test edition: say --edition');
  const need = createRequire(path.join(root, 'installer/package.json'));
  const tool = (name) => import(pathToFileURL(need.resolve(name)).href);
  const asar = await tool('@electron/asar');
  const { flipFuses, FuseVersion, FuseV1Options: fuse } = await tool('@electron/fuses');
  const ResEdit = await tool('resedit');
  const four = fourNumbers(version);
  const from = electron ?? path.join(root, 'node_modules/electron/dist');
  if (!existsSync(path.join(from, 'electron.exe'))) throw new Error('Electron is not installed: run `npm ci`');

  out = path.resolve(out);
  const work = path.join(out, 'work');
  const app = path.join(work, 'app');
  const staged = path.join(work, 'staged');
  rmSync(work, { recursive: true, force: true });
  for (const file of walk(from).filter(wanted)) {
    const target = path.join(app, file === 'electron.exe' ? 'faber.exe' : file === 'LICENSE' ? 'LICENSE.electron.txt' : file);
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(path.join(from, file), target);
  }
  mkdirSync(staged, { recursive: true });
  stageApp(staged, version, undefined, edition ? product : undefined);
  if (key) trust(staged, key);
  mkdirSync(path.join(app, 'resources'), { recursive: true });
  packedFor([...APP, CLI], staged);
  // Windows cannot load a native module from inside the archive.
  copyFileSync(path.join(root, ADDON, 'win32-x64/faber-native.node'), path.join(app, 'resources/faber-native.node'));
  // The command line runs from plain files (installer/cli/faber.c says why): only the scripts it needs.
  const cli = path.join(app, 'resources/cli');
  const own = packedFor([CLI, edition ? EDITION_REMOVE : PLACE_CHOICE], staged);
  for (const file of ['package.json', ...own]) {
    mkdirSync(path.dirname(path.join(cli, file)), { recursive: true });
    copyFileSync(path.join(staged, file), path.join(cli, file));
  }
  await joinApp(staged);
  await asar.createPackage(staged, path.join(app, 'resources/app.asar'));
  mkdirSync(path.join(app, 'bin'));
  copyFileSync(path.join(root, 'installer/cli/faber.exe'), path.join(app, 'bin/faber.exe'));
  await brand(ResEdit, path.join(app, 'faber.exe'), version, edition ? product : 'Faber', edition ? product : 'Faber');
  await brand(ResEdit, path.join(app, 'bin/faber.exe'), version, 'Faber command line');
  // The starter runs whatever is above it, by any name: this one is for the person, and the AIs of the edition say `faber`.
  if (edition) copyFileSync(path.join(app, 'bin/faber.exe'), path.join(app, `bin/${product.toLowerCase()}.exe`));
  await flipFuses(path.join(app, 'faber.exe'), {
    version: FuseVersion.V1,
    // `bin\faber.exe` starts the command line this way (installer/cli/faber.c).
    [fuse.RunAsNode]: true,
    [fuse.EnableNodeOptionsEnvironmentVariable]: false,
    [fuse.EnableNodeCliInspectArguments]: false,
    [fuse.OnlyLoadAppFromAsar]: true,
    [fuse.EnableCookieEncryption]: true,
    [fuse.GrantFileProtocolExtraPrivileges]: false,
  });

  const files = fileList(walk(app));
  writeFileSync(path.join(app, LIST), files.map((file) => `${file}\r\n`).join(''));
  for (const [name, list] of Object.entries(previousFiles)) writeFileSync(path.join(work, `${name}.txt`), list.join('\r\n') + '\r\n');
  const kilobytes = Math.ceil(walk(app).reduce((sum, file) => sum + statSync(path.join(app, file)).size, 0) / 1024);
  const installedMegabytes = (kilobytes * 1024) / 1e6;
  if (!packed) return { app, installedMegabytes };
  const installer = path.join(out, `${product}_${version}_x64-setup.exe`);
  rmSync(installer, { force: true });
  const real = product === 'Faber';
  const defines = {
    VERSION: version, VERSION4: four, PRODUCT: product, APPDIR: app, OUTFILE: installer, SIZE_KB: kilobytes,
    MANUFACTURER: real ? 'github' : product.toLowerCase(),
    BUNDLEID: real ? 'io.github.startred.faber' : bundleOf(product),
  };
  const compiler = await nsis(path.join(out, 'tools'));
  run(compiler, ['-V2', '-WX', '-INPUTCHARSET', 'UTF8', ...Object.entries(defines).map(([name, value]) => `-D${name}=${value}`),
    ...[...define, ...(edition ? ['EDITION'] : [])].map((name) => `-D${name}`), 'faber.nsi'], { cwd: path.join(root, 'installer/windows') });
  return { app, installer, megabytes: statSync(installer).size / 1e6, installedMegabytes };
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const { values } = parseArgs({
    options: {
      'set-version': { type: 'string' }, product: { type: 'string' }, edition: { type: 'boolean' }, define: { type: 'string', multiple: true }, out: { type: 'string' }, electron: { type: 'string' },
    },
  });
  const version = values['set-version'] ?? JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const began = performance.now();
  const made = await dist({ ...values, version });
  console.log(`${made.installer}\n${made.megabytes.toFixed(1)} MB, ${made.installedMegabytes.toFixed(0)} MB installed, in ${Math.round((performance.now() - began) / 1000)} s`);
}
