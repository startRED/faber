// The screenshots a visual critique looks at (R172, `.claude/skills/visual-critique/SKILL.md`). Runs the composition
// scenario of the UX sentinel, which photographs the main screens at 1920x1080 and 1280x800 in Dark Room, plus any
// scenario named with `--filter`, and copies the photos of the screens the diff touches into one folder with an index:
//
//   node scripts/screens/shots.mjs before            (on the base commit, or before the first edit)
//   node scripts/screens/shots.mjs after             (when the change is done)
//   node scripts/screens/shots.mjs after --filter homes:
//
// The folder is `.faber/verify/critique/<label>/`. It runs hidden like every screen test (C006): the window lives on
// a desktop no monitor shows. Nothing here calls an AI: the critique is a separate session that reads the folder.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { build, launch, resize } from '../app.mjs';
import { CRITIQUE } from './council.mjs';

/** The screens the composition scenario photographs, by the name its photos start with. */
export const SCREENS = ['chat-home', 'project-home', 'conversation', 'project-conversation', 'settings'];

const ALL = 'all';
/** Which main screens a changed file can change. A file of the screen not named here may change any of them. */
const TOUCHES = [
  [/^ui\/(Welcome|Hole|Ambient|Ghost|Mark)\.tsx$/, ['chat-home', 'project-home']],
  [/^ui\/(Projects|ProjectSettings)\.tsx$/, ['project-home', 'settings']],
  [/^ui\/Composer\.tsx$/, ['chat-home', 'project-home', 'conversation', 'project-conversation']],
  [/^ui\/(Thread|Markdown|Steps|FaberAct|Run|Team|Details)\.tsx$|^ui\/(worklog|foot)\.ts$/, ['conversation', 'project-conversation']],
  [/^ui\/Settings[A-Za-z]*\.tsx$/, ['settings']],
  [/^ui\/|^assets\/themes\.json$|^index\.html$/, [ALL]],
];

/** The main screens a list of changed files can change, in the scenario's order. */
export function affected(files) {
  const hit = new Set();
  for (const file of files.map((f) => f.replaceAll('\\', '/'))) {
    const rule = TOUCHES.find(([pattern]) => pattern.test(file));
    if (rule) for (const screen of rule[1]) hit.add(screen);
  }
  return hit.has(ALL) ? [...SCREENS] : SCREENS.filter((s) => hit.has(s));
}

/** The screens to keep: those the diff touches, or all four when it touches none (a `before` on a clean checkout). */
export function keep(files) {
  const touched = affected(files);
  return touched.length ? touched : [...SCREENS];
}

/** Width and height of a PNG, from its header. */
export function pngSize(bytes) {
  const signature = [0x89, 0x50, 0x4e, 0x47];
  if (bytes.length < 24 || signature.some((b, i) => bytes[i] !== b)) return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** The photos to keep: those taken since `since` (ms), of an affected main screen or of a scenario asked for by name. */
export function pick(photos, since, screens, extra) {
  return photos
    .filter((p) => p.modified >= since && p.name.endsWith('.png'))
    .filter((p) => {
      const main = p.name.match(/^critique-(.+)-\d+x\d+\.png$/);
      return main ? screens.includes(main[1]) : extra;
    })
    .map((p) => p.name)
    .sort();
}

/** The index a critique starts from: what was photographed, at what size, and what the diff touched. */
export function index(label, screens, files) {
  const lines = [`# Screenshots: ${label}`, '', `Screens the diff touches: ${screens.length ? screens.join(', ') : 'none'}.`, ''];
  lines.push('| Photo | Size |', '| :--- | :--- |');
  for (const [name, size] of files) lines.push(`| ${name} | ${size ? `${size.width}x${size.height}` : '?'} |`);
  lines.push('', 'Critique them with `.claude/skills/visual-critique/SKILL.md`, in a fresh session that did not write the change.');
  return `${lines.join('\n')}\n`;
}

/** The paths of `git status --porcelain`: two status letters, a space, the path (the new one of a rename). */
export function statusPaths(text) {
  return text
    .split('\n')
    .filter((line) => line.length > 3)
    .map((line) => line.slice(3).split(' -> ').pop());
}

/** A label names one folder inside the critique folder, nothing else. */
export const LABEL = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
export { CRITIQUE };

function git(root, args) {
  const out = spawnSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: root, encoding: 'utf8', windowsHide: true });
  return out.status === 0 ? out.stdout : '';
}

function changed(root) {
  const base = git(root, ['merge-base', 'HEAD', 'origin/dev']).trim();
  const committed = base ? git(root, ['diff', '--name-only', base, 'HEAD']).split('\n').filter(Boolean) : [];
  return [...new Set([...committed, ...statusPaths(git(root, ['status', '--porcelain', '-uall']))])];
}

const SIZES = [{ w: 1920, h: 1080 }, { w: 1280, h: 800 }];

/** How a person gets to each main screen of the sandbox's `work` seed, from any other. */
const clickText = (selector, text) => `(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((n) => n.textContent.includes(${JSON.stringify(text)}));
  el?.click(); return !!el; })()`;
const GO = {
  'chat-home': async (cdp) => { await cdp.press('Control+1'); await cdp.press('Control+n'); },
  conversation: async (cdp) => { await cdp.press('Control+1'); await cdp.waitFor('the chat', clickText('.conversation-title', 'Ideias')); },
  'project-conversation': async (cdp) => { await cdp.press('Control+2'); await cdp.waitFor('the project conversation', clickText('.conversation-title', 'Login com Google')); },
  'project-home': async (cdp) => { await cdp.press('Control+2'); await cdp.press('Control+n'); },
  settings: async (cdp) => { await cdp.press('Control+,'); await cdp.waitFor('Settings', "!!document.querySelector('.settings')"); },
};

/** Photographs the main screens, hidden and sandboxed, as `critique-<screen>-<w>x<h>.png` in `folder`. */
async function photograph(screens, folder) {
  build();
  const app = await launch({ seed: 'work', lang: 'pt-BR' });
  try {
    for (const size of SIZES) {
      await resize(app.cdp, size);
      for (const screen of screens) {
        await app.cdp.press('Escape');
        await GO[screen](app.cdp);
        // Long enough for the screen's own motion to end.
        await sleep(800);
        await app.cdp.screenshot(join(folder, `critique-${screen}-${size.w}x${size.h}.png`));
      }
    }
  } finally {
    for (const problem of await app.stop()) console.error(problem);
  }
}

async function main(argv) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const label = argv[0];
  if (!label || !LABEL.test(label)) {
    console.error('usage: node scripts/screens/shots.mjs <label> [--filter <scenario text>] [--every-screen]');
    return 2;
  }
  const extra = argv.includes('--filter') ? argv[argv.indexOf('--filter') + 1] : undefined;
  const screens = argv.includes('--every-screen') ? [...SCREENS] : keep(changed(root));
  const folder = join(CRITIQUE, label);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  await photograph(screens, folder);
  let status = 0;
  if (extra) {
    // A screen scenario asked for by name drives the test build and leaves its own photos; a failed one is what most needs a look.
    const since = Date.now();
    const node = (args) => spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', windowsHide: true }).status ?? 1;
    status = node(['node_modules/vite/bin/vite.js', 'build', '--mode', 'test', '--outDir', '../dist-test', '--logLevel', 'warn']) || node(['tests/screen/run.ts', extra]);
    const shots = join(root, '.faber', 'verify', 'screen', 'shots');
    const taken = existsSync(shots) ? readdirSync(shots).map((name) => ({ name, modified: statSync(join(shots, name)).mtimeMs })) : [];
    for (const name of pick(taken, since, [], true)) copyFileSync(join(shots, name), join(folder, name));
  }
  const sizes = readdirSync(folder).filter((name) => name.endsWith('.png')).sort().map((name) => [name, pngSize(readFileSync(join(folder, name)))]);
  writeFileSync(join(folder, 'index.md'), index(label, screens, sizes));
  console.log(`${sizes.length} photos in ${folder}`);
  return status;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(await main(process.argv.slice(2)));
