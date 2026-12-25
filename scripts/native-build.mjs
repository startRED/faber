// Rebuilds the native addon and records what it was built from: `node scripts/native-build.mjs`. The binary is committed, so
// only a change to `native/` or `winproc/` needs Rust. `--check` says whether the committed binary is of these sources.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyLinkPath } from './cargo.mjs';

const repository = path.resolve(import.meta.dirname, '..');
// No Visual C++ runtime to install, and the same bytes from the same sources.
const FLAGS = ['-Ctarget-feature=+crt-static', '-Clink-arg=/Brepro'];
// The lock and the profile are the addon's own.
const SOURCES = ['.cargo/config.toml', 'native/Cargo.toml', 'native/Cargo.lock', 'native/build.rs', 'native/src', 'winproc/Cargo.toml', 'winproc/src'];

function filesOf(root, entry) {
  if (!existsSync(path.join(root, entry))) return [];
  if (path.extname(entry)) return [entry];
  return readdirSync(path.join(root, entry), { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile())
    .map((file) => path.relative(root, path.join(file.parentPath, file.name)).replaceAll('\\', '/'));
}

/** One hash of everything the binary is made of. Line endings do not count: a checkout may change them. */
export function sourceHash(root = repository) {
  const hash = createHash('sha256');
  // All `winproc` takes from the root manifest that reaches the binary; its version may change with every release.
  hash.update(/^edition = .*$/m.exec(readFileSync(path.join(root, 'Cargo.toml'), 'utf8'))?.[0].trim() ?? '');
  hash.update(FLAGS.join('\0'));
  for (const file of SOURCES.flatMap((entry) => filesOf(root, entry)).sort()) {
    const text = readFileSync(path.join(root, file), 'utf8').replaceAll('\r\n', '\n');
    hash.update(`${file}\0${text.length}\0${text}`);
  }
  return hash.digest('hex');
}

export const prebuiltFolder = (target = `${process.platform}-${process.arch}`) => path.join(repository, 'native', 'prebuilt', target);

/** Why the committed binary is not the one of these sources, or null. */
export function staleness(folder = prebuiltFolder()) {
  const manifest = JSON.parse(readFileSync(path.join(folder, 'manifest.json'), 'utf8'));
  if (manifest.sources !== sourceHash()) return 'native/ or winproc/ changed: run node scripts/native-build.mjs and commit native/prebuilt';
  const binary = createHash('sha256').update(readFileSync(path.join(folder, 'faber-native.node'))).digest('hex');
  return manifest.binary === binary ? null : 'the binary is not the one the manifest names';
}

function build() {
  const root = repository;
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8', windowsHide: true });
  const shared = path.dirname(realpathSync.native(common.trim()));
  // Taken before the build, so an edit made while it runs shows as stale.
  const sources = sourceHash();
  const flags = [
    ...(process.platform === 'win32' ? FLAGS : []),
    // No folder names of this PC inside, whichever of its build folders `cargo.mjs` compiles in.
    ...[root, ...[1, 2, 3].map((slot) => copyLinkPath(shared, path.join(shared, 'target', `build-${slot}`)))].map((folder) => `--remap-path-prefix=${folder}=faber`),
    ...(process.env.CARGO_HOME ? [`--remap-path-prefix=${process.env.CARGO_HOME}=cargo`] : []),
  ];
  const args = ['build', '--release', '--manifest-path', 'native/Cargo.toml', '--message-format', 'json-render-diagnostics'];
  const built = spawnSync(process.execPath, [path.join(root, 'scripts', 'cargo.mjs'), ...args], {
    cwd: root,
    env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join('\u{1f}') },
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 64 << 20,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (built.status !== 0) process.exit(built.status ?? 1);
  const made = built.stdout.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line))
    .find((line) => line.reason === 'compiler-artifact' && line.target.name === 'faber_native');
  const library = made?.filenames.find((file) => /\.(dll|so|dylib)$/.test(file));
  if (!library) throw new Error('Cargo built no addon');
  const folder = prebuiltFolder();
  mkdirSync(folder, { recursive: true });
  const target = path.join(folder, 'faber-native.node');
  copyFileSync(library, target);
  const bytes = readFileSync(target);
  const manifest = { sources, binary: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
  writeFileSync(path.join(folder, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`${path.relative(root, target)}: ${(bytes.length / 1024).toFixed(0)} KB`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) {
    const stale = staleness();
    if (stale) { console.error(stale); process.exitCode = 1; }
  } else build();
}
