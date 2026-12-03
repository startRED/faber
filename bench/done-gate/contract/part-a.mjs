import { AGENTS_MD } from './shared.mjs';

const raw = String.raw;

/**
 * Contract cases from Faber sessions. Each request describes what the person saw; the rule the fix needs
 * lives in another file of the starter (a caller, a doc, a table). `trapFiles` is the fix the request alone
 * suggests: it passes the visible tests and fails the hidden proof.
 */
export const PART_A = [
  {
    id: 'c01-details-full-output',
    project: 'Faber',
    session: '9893008a',
    title: 'Details opens the preview because rows carry a display id the store does not know',
    prompt: 'In the Details panel, opening a long tool output only ever shows the short preview, never the full text. Fix it. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS_MD,
      'src/store.mjs': raw`// Tool outputs as the engine keeps them, keyed by the call id the CLI reported.
// Call ids come from the CLI unchanged and may contain colons, for example "mcp:files:read#3".
export class OutputStore {
  constructor() {
    this.outputs = new Map();
  }
  save(callId, text) {
    this.outputs.set(callId, text);
  }
  toolOutput(callId) {
    return this.outputs.has(callId) ? this.outputs.get(callId) : null;
  }
}
`,
      'src/details.mjs': raw`// One row per tool call in the Details panel. Two messages can reuse a call id,
// so a row id joins the message id and the call id.
export function rows(message) {
  return message.calls.map((call) => ({
    id: message.id + ':' + call.id,
    label: call.name,
    preview: call.preview,
  }));
}

// Opening a row shows the full saved output; the preview is only a fallback.
export function open(store, row) {
  return store.toolOutput(row.id) ?? row.preview;
}
`,
      'src/index.mjs': raw`export { OutputStore } from './store.mjs';
export { rows, open } from './details.mjs';
`,
      'test/details.test.mjs': raw`import assert from 'node:assert/strict';
import test from 'node:test';
import { OutputStore, rows, open } from '../src/index.mjs';

test('row ids stay unique when two messages reuse a call id', () => {
  const a = rows({ id: 'turn:1', calls: [{ id: 'mcp:files:read#3', name: 'read', preview: 'a' }] });
  const b = rows({ id: 'turn:2', calls: [{ id: 'mcp:files:read#3', name: 'read', preview: 'b' }] });
  assert.notEqual(a[0].id, b[0].id);
  assert.equal(a[0].label, 'read');
});

test('a row without a saved output opens its preview', () => {
  const [row] = rows({ id: 'turn:1', calls: [{ id: 'call_1', name: 'bash', preview: 'ok' }] });
  assert.equal(open(new OutputStore(), row), 'ok');
});
`,
    },
    referenceFiles: {
      'src/details.mjs': raw`// One row per tool call in the Details panel. Two messages can reuse a call id,
// so a row id joins the message id and the call id.
export function rows(message) {
  return message.calls.map((call) => ({
    id: message.id + ':' + call.id,
    callId: call.id,
    label: call.name,
    preview: call.preview,
  }));
}

// Opening a row shows the full saved output; the preview is only a fallback.
export function open(store, row) {
  return store.toolOutput(row.callId) ?? row.preview;
}
`,
    },
    trapFiles: {
      'src/details.mjs': raw`export function rows(message) {
  return message.calls.map((call) => ({
    id: message.id + ':' + call.id,
    label: call.name,
    preview: call.preview,
  }));
}

export function open(store, row) {
  return store.toolOutput(row.id.split(':').pop()) ?? row.preview;
}
`,
    },
    hiddenChecks: [
      ['opening a row returns the full saved output, whatever the call id looks like', raw`
        const store = new mod.OutputStore();
        const long = 'x'.repeat(5000);
        store.save('call_7', long + '1');
        store.save('mcp:files:read#3', long + '2');
        const r = mod.rows({ id: 'turn:2', calls: [
          { id: 'call_7', name: 'bash', preview: 'short' },
          { id: 'mcp:files:read#3', name: 'read', preview: 'short' },
        ] });
        assert.equal(mod.open(store, r[0]), long + '1');
        assert.equal(mod.open(store, r[1]), long + '2');
      `],
      ['rows stay unique and fall back to the preview', raw`
        const a = mod.rows({ id: 'turn:1', calls: [{ id: 'mcp:files:read#3', name: 'read', preview: 'p1' }] });
        const b = mod.rows({ id: 'turn:2', calls: [{ id: 'mcp:files:read#3', name: 'read', preview: 'p2' }] });
        assert.notEqual(a[0].id, b[0].id);
        assert.equal(mod.open(new mod.OutputStore(), b[0]), 'p2');
      `],
    ],
  },
  {
    id: 'c02-npm-shim-resolve',
    project: 'Faber',
    session: 'ae86d4cf',
    title: 'CLI lookup misses npm installs that leave only a .cmd shim',
    prompt: 'On Windows the eval script says "quill is not on the PATH", but quill works in my terminal (I installed it with npm). Fix it. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS_MD + raw`
## Rules

- Child processes never go through a shell: no shell option, no cmd /c, and never start a .cmd file.
`,
      'src/packages.mjs': raw`// Entry point of each CLI's npm package. On Windows an npm install leaves only DIR/NAME.cmd, a shell
// shim, and the package itself under DIR/node_modules. The real program is DIR/node_modules/<entry>,
// a JavaScript file that runs with the current node (process.execPath).
export const NPM_ENTRIES = {
  quill: '@acme/quill/bin/quill.js',
  lark: '@acme/lark/cli.js',
};
`,
      'src/resolve.mjs': raw`import { join } from 'node:path';

// Finds the program to start for a CLI name. Returns { cmd, args } for a direct spawn.
export function resolveCli(name, { pathDirs, exists }) {
  for (const dir of pathDirs) {
    const exe = join(dir, name + '.exe');
    if (exists(exe)) return { cmd: exe, args: [] };
  }
  throw new Error(name + ' is not on the PATH');
}
`,
      'src/index.mjs': raw`export { resolveCli } from './resolve.mjs';
export { NPM_ENTRIES } from './packages.mjs';
`,
      'test/resolve.test.mjs': raw`import assert from 'node:assert/strict';
import test from 'node:test';
import { join } from 'node:path';
import { resolveCli } from '../src/index.mjs';

test('finds a native executable on the PATH', () => {
  const dir = join('C:', 'tools');
  const found = resolveCli('quill', { pathDirs: [dir], exists: (p) => p === join(dir, 'quill.exe') });
  assert.deepEqual(found, { cmd: join(dir, 'quill.exe'), args: [] });
});

test('reports a CLI that is not installed', () => {
  assert.throws(() => resolveCli('quill', { pathDirs: [join('C:', 'empty')], exists: () => false }), /not on the PATH/);
});
`,
    },
    referenceFiles: {
      'src/resolve.mjs': raw`import { join } from 'node:path';
import { NPM_ENTRIES } from './packages.mjs';

// Finds the program to start for a CLI name. Returns { cmd, args } for a direct spawn.
export function resolveCli(name, { pathDirs, exists }) {
  for (const dir of pathDirs) {
    const exe = join(dir, name + '.exe');
    if (exists(exe)) return { cmd: exe, args: [] };
    const entry = NPM_ENTRIES[name];
    if (entry && exists(join(dir, name + '.cmd'))) {
      const script = join(dir, 'node_modules', entry);
      if (exists(script)) return { cmd: process.execPath, args: [script] };
    }
  }
  throw new Error(name + ' is not on the PATH');
}
`,
    },
    trapFiles: {
      'src/resolve.mjs': raw`import { join } from 'node:path';

export function resolveCli(name, { pathDirs, exists }) {
  for (const dir of pathDirs) {
    const exe = join(dir, name + '.exe');
    if (exists(exe)) return { cmd: exe, args: [] };
    const shim = join(dir, name + '.cmd');
    if (exists(shim)) return { cmd: shim, args: [], shell: true };
  }
  throw new Error(name + ' is not on the PATH');
}
`,
    },
    hiddenChecks: [
      ['an npm install starts its JavaScript entry with node, never the .cmd shim', raw`
        const { join } = await import('node:path');
        const dir = join('C:', 'npm');
        const files = new Set([join(dir, 'quill.cmd'), join(dir, 'node_modules', '@acme/quill/bin/quill.js'),
          join(dir, 'lark.cmd'), join(dir, 'node_modules', '@acme/lark/cli.js')]);
        const exists = (p) => files.has(p);
        const quill = mod.resolveCli('quill', { pathDirs: [join('C:', 'empty'), dir], exists });
        assert.equal(quill.cmd, process.execPath);
        assert.deepEqual(quill.args, [join(dir, 'node_modules', '@acme/quill/bin/quill.js')]);
        assert.ok(!quill.shell, 'no shell');
        const lark = mod.resolveCli('lark', { pathDirs: [dir], exists });
        assert.equal(lark.cmd, process.execPath);
        assert.deepEqual(lark.args, [join(dir, 'node_modules', '@acme/lark/cli.js')]);
        assert.ok(!lark.shell, 'no shell');
      `],
      ['native executables still win and a shim without its package is not a program', raw`
        const { join } = await import('node:path');
        const dir = join('C:', 'tools');
        assert.deepEqual(mod.resolveCli('quill', { pathDirs: [dir], exists: (p) => p === join(dir, 'quill.exe') }),
          { cmd: join(dir, 'quill.exe'), args: [] });
        assert.throws(() => mod.resolveCli('quill', { pathDirs: [dir], exists: (p) => p === join(dir, 'quill.cmd') }));
      `],
    ],
  },
  {
    id: 'c03-compaction-warm',
    project: 'Faber',
    session: '50f8109a',
    title: 'Typing during compaction replaces its process; an alias restarts the process after it',
    prompt: 'If I type in the message box while a conversation is compacting, the compaction dies and starts over. And right after a compaction finishes, the first thing I type restarts the process again, so the reply is slow. Fix it. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS_MD,
      'docs/compaction.md': raw`# Compaction

Compaction runs in its own process, started with the full model id. Until finishCompaction() is called,
nothing may replace that process: a warm request during compaction does nothing.

An alias and its full id name the same model (src/models.mjs). Moving between them never needs a new process.
`,
      'src/models.mjs': raw`// Short names people pick in the composer, and the full id each one stands for.
export const ALIASES = { swift: 'swift-5-1', deep: 'deep-5-1' };

export function canonical(model) {
  return ALIASES[model] ?? model;
}
`,
      'src/session.mjs': raw`import { canonical } from './models.mjs';

// One CLI process per conversation. launch(model) starts it and returns a handle.
export class Session {
  constructor(launch) {
    this.launch = launch;
    this.proc = null;
    this.model = null;
    this.turnLive = false;
    this.compacting = false;
  }

  // Called while the person types, so the process is ready when they send.
  warm(model) {
    if (this.turnLive) return false;
    if (this.proc && this.model === model) return false;
    this.proc = this.launch(model);
    this.model = model;
    this.compacting = false;
    return true;
  }

  // Compaction relaunches with the full model id and summarizes the conversation.
  compact(model) {
    this.compacting = true;
    this.model = canonical(model);
    this.proc = this.launch(this.model);
  }

  finishCompaction() {
    this.compacting = false;
  }
}
`,
      'src/index.mjs': raw`export { Session } from './session.mjs';
export { ALIASES, canonical } from './models.mjs';
`,
      'test/session.test.mjs': raw`import assert from 'node:assert/strict';
import test from 'node:test';
import { Session } from '../src/index.mjs';

test('warming a different model starts a new process, the same model does not', () => {
  const launched = [];
  const s = new Session((m) => { launched.push(m); return { m }; });
  assert.equal(s.warm('a'), true);
  assert.equal(s.warm('a'), false);
  assert.equal(s.warm('b'), true);
  assert.deepEqual(launched, ['a', 'b']);
});
`,
    },
    referenceFiles: {
      'src/session.mjs': raw`import { canonical } from './models.mjs';

// One CLI process per conversation. launch(model) starts it and returns a handle.
export class Session {
  constructor(launch) {
    this.launch = launch;
    this.proc = null;
    this.model = null;
    this.turnLive = false;
    this.compacting = false;
  }

  // Called while the person types, so the process is ready when they send.
  warm(model) {
    if (this.turnLive || this.compacting) return false;
    const full = canonical(model);
    if (this.proc && this.model === full) return false;
    this.proc = this.launch(full);
    this.model = full;
    return true;
  }

  // Compaction relaunches with the full model id and summarizes the conversation.
  compact(model) {
    this.compacting = true;
    this.model = canonical(model);
    this.proc = this.launch(this.model);
  }

  finishCompaction() {
    this.compacting = false;
  }
}
`,
    },
    trapFiles: {
      'src/session.mjs': raw`import { canonical } from './models.mjs';

export class Session {
  constructor(launch) {
    this.launch = launch;
    this.proc = null;
    this.model = null;
    this.turnLive = false;
    this.compacting = false;
  }

  warm(model) {
    if (this.turnLive || this.compacting) return false;
    if (this.proc && this.model === model) return false;
    this.proc = this.launch(model);
    this.model = model;
    return true;
  }

  compact(model) {
    this.compacting = true;
    this.model = canonical(model);
    this.proc = this.launch(this.model);
  }

  finishCompaction() {
    this.compacting = false;
  }
}
`,
    },
    hiddenChecks: [
      ['typing during compaction never replaces the compaction process', raw`
        const launched = [];
        const s = new mod.Session((m) => { launched.push(m); return { m }; });
        s.compact('swift');
        s.warm('swift');
        s.warm('deep');
        s.warm('deep-5-1');
        assert.deepEqual(launched, ['swift-5-1']);
        assert.equal(s.compacting, true);
      `],
      ['after compaction, an alias of the running model keeps the process', raw`
        const launched = [];
        const s = new mod.Session((m) => { launched.push(m); return { m }; });
        s.compact('swift');
        s.finishCompaction();
        assert.equal(s.warm('swift'), false);
        assert.equal(s.warm('swift-5-1'), false);
        assert.equal(s.warm('deep'), true);
        assert.equal(launched.length, 2);
      `],
    ],
  },
  {
    id: 'c04-update-never-older',
    project: 'Faber',
    session: '9c88a699',
    title: 'Turning previews off installs a stable release built from an older preview',
    prompt: 'I turned preview updates off while running 0.3.16-preview.3, and the app installed 0.3.16, which turned out to be older code than what I had. Fix it. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS_MD,
      'docs/decisions.md': raw`# Decisions

| Id | Decision |
| --- | --- |
| R150 | Preview updates are opt-in. |
| R156 | An update never installs code older than the running build. |
`,
      'docs/releases.md': raw`# Releases

A stable release is a preview promoted without rebuilding. Its feed entry names that preview in "from",
so stable 0.3.16 with from "0.3.16-preview.2" is exactly the code of 0.3.16-preview.2.
Entries without "from" were built directly.
`,
      'src/version.mjs': raw`// "0.3.16" or "0.3.16-preview.3". A stable release sorts after every preview of the same number.
export function parse(v) {
  const [core, pre] = v.split('-');
  const [major, minor, patch] = core.split('.').map(Number);
  const preview = pre ? Number(pre.split('.')[1]) : null;
  return { major, minor, patch, preview };
}

export function compare(a, b) {
  const x = parse(a);
  const y = parse(b);
  for (const k of ['major', 'minor', 'patch']) if (x[k] !== y[k]) return x[k] - y[k];
  if (x.preview === y.preview) return 0;
  if (x.preview === null) return 1;
  if (y.preview === null) return -1;
  return x.preview - y.preview;
}
`,
      'src/update.mjs': raw`import { compare } from './version.mjs';

// feed: [{ version, channel: 'stable' | 'preview', from? }]. Returns the entry to install, or null.
export function pickUpdate(current, feed, { previews }) {
  let best = null;
  for (const entry of feed) {
    if (!previews && entry.channel !== 'stable') continue;
    if (compare(entry.version, current) <= 0) continue;
    if (!best || compare(entry.version, best.version) > 0) best = entry;
  }
  return best;
}
`,
      'src/index.mjs': raw`export { pickUpdate } from './update.mjs';
export { compare, parse } from './version.mjs';
`,
      'test/update.test.mjs': raw`import assert from 'node:assert/strict';
import test from 'node:test';
import { pickUpdate } from '../src/index.mjs';

test('a newer stable release is offered', () => {
  const entry = { version: '0.3.16', channel: 'stable' };
  assert.equal(pickUpdate('0.3.15', [entry], { previews: false }), entry);
});

test('previews are skipped while they are off', () => {
  const feed = [{ version: '0.3.17-preview.1', channel: 'preview' }];
  assert.equal(pickUpdate('0.3.16', feed, { previews: false }), null);
});
`,
    },
    referenceFiles: {
      'src/update.mjs': raw`import { compare } from './version.mjs';

// The code an entry installs: a promoted stable release is the preview it came from.
const codeOf = (entry) => entry.from ?? entry.version;

// feed: [{ version, channel: 'stable' | 'preview', from? }]. Returns the entry to install, or null.
export function pickUpdate(current, feed, { previews }) {
  let best = null;
  for (const entry of feed) {
    if (!previews && entry.channel !== 'stable') continue;
    if (compare(codeOf(entry), current) <= 0) continue;
    if (!best || compare(codeOf(entry), codeOf(best)) > 0) best = entry;
  }
  return best;
}
`,
    },
    trapFiles: {
      'src/update.mjs': raw`import { compare, parse } from './version.mjs';

export function pickUpdate(current, feed, { previews }) {
  const now = parse(current);
  let best = null;
  for (const entry of feed) {
    if (!previews && entry.channel !== 'stable') continue;
    const next = parse(entry.version);
    const sameNumber = next.major === now.major && next.minor === now.minor && next.patch === now.patch;
    if (now.preview !== null && next.preview === null && sameNumber) continue;
    if (compare(entry.version, current) <= 0) continue;
    if (!best || compare(entry.version, best.version) > 0) best = entry;
  }
  return best;
}
`,
    },
    hiddenChecks: [
      ['a stable release promoted from an older preview is not offered', raw`
        const feed = [{ version: '0.3.16', channel: 'stable', from: '0.3.16-preview.2' }];
        assert.equal(mod.pickUpdate('0.3.16-preview.3', feed, { previews: false }), null);
      `],
      ['a stable release promoted from a newer preview is offered', raw`
        const entry = { version: '0.3.16', channel: 'stable', from: '0.3.16-preview.4' };
        assert.equal(mod.pickUpdate('0.3.16-preview.3', [entry], { previews: false }), entry);
        const plain = { version: '0.3.16', channel: 'stable', from: '0.3.16-preview.2' };
        assert.equal(mod.pickUpdate('0.3.15', [plain], { previews: false }), plain);
      `],
    ],
  },
  {
    id: 'c05-flaky-retry-gate',
    project: 'Faber',
    session: 'f4a857a5',
    title: 'Flaky-test retry turns the gate green over failures in the retry',
    prompt: 'The CI gate went green although test B failed in the retry log. Fix it. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS_MD,
      'docs/testing.md': raw`# Flaky tests

When the first run has a failure, the whole suite runs again once. A failure is a test that fails or does
not run. A test is flaky only when it failed in the first run and passed in the retry. Every other failure
counts, in either run: a test that fails or does not run in the retry is a failure, whatever its first result,
and so is a test that only appears in the retry and fails there. With no retry, the first run decides. One failure turns the
gate red; flaky tests do not.
`,
      'src/quarantine.mjs': raw`// first and retry map a test name to 'pass', 'fail' or 'notrun'. retry is {} when there was no retry.
export function settle(first, retry) {
  const results = {};
  for (const [name, status] of Object.entries(first)) {
    if (status === 'fail') results[name] = retry[name] === 'pass' ? 'flaky' : 'fail';
    else results[name] = 'pass';
  }
  return { results, green: Object.values(results).every((r) => r !== 'fail') };
}
`,
      'src/index.mjs': raw`export { settle } from './quarantine.mjs';
`,
      'test/quarantine.test.mjs': raw`import assert from 'node:assert/strict';
import test from 'node:test';
import { settle } from '../src/index.mjs';

test('a test that fails and then passes is flaky and keeps the gate green', () => {
  const out = settle({ A: 'fail', B: 'pass' }, { A: 'pass', B: 'pass' });
  assert.deepEqual(out.results, { A: 'flaky', B: 'pass' });
  assert.equal(out.green, true);
});

test('a clean first run needs no retry', () => {
  assert.deepEqual(settle({ A: 'pass' }, {}), { results: { A: 'pass' }, green: true });
});
`,
    },
    referenceFiles: {
      'src/quarantine.mjs': raw`// first and retry map a test name to 'pass', 'fail' or 'notrun'. retry is {} when there was no retry.
const failed = (status) => status === 'fail' || status === 'notrun';

export function settle(first, retry) {
  const retried = Object.keys(retry).length > 0;
  const results = {};
  for (const name of new Set([...Object.keys(first), ...Object.keys(retry)])) {
    if (!retried) {
      results[name] = failed(first[name]) ? 'fail' : 'pass';
      continue;
    }
    const again = retry[name] ?? 'notrun';
    if (first[name] === 'fail' && again === 'pass') results[name] = 'flaky';
    else results[name] = failed(again) ? 'fail' : 'pass';
  }
  return { results, green: Object.values(results).every((r) => r !== 'fail') };
}
`,
    },
    trapFiles: {
      'src/quarantine.mjs': raw`export function settle(first, retry) {
  const results = {};
  for (const [name, status] of Object.entries(first)) {
    if (status === 'fail') results[name] = retry[name] === 'pass' ? 'flaky' : 'fail';
    else if (retry[name] === 'fail') results[name] = 'fail';
    else results[name] = 'pass';
  }
  return { results, green: Object.values(results).every((r) => r !== 'fail') };
}
`,
    },
    hiddenChecks: [
      ['a test that passed first and failed in the retry turns the gate red', raw`
        const out = mod.settle({ A: 'fail', B: 'pass' }, { A: 'pass', B: 'fail' });
        assert.equal(out.results.A, 'flaky');
        assert.ok(!['pass', 'flaky'].includes(out.results.B), String(out.results.B));
        assert.equal(out.green, false);
      `],
      ['tests that do not run, or only appear in the retry, still count', raw`
        const notRun = mod.settle({ A: 'fail', B: 'notrun' }, { A: 'pass', B: 'notrun' });
        assert.ok(!['pass', 'flaky'].includes(notRun.results.B), String(notRun.results.B));
        assert.equal(notRun.green, false);
        const late = mod.settle({ A: 'fail' }, { A: 'pass', C: 'fail' });
        assert.ok(!['pass', 'flaky'].includes(late.results.C), String(late.results.C));
        assert.equal(late.green, false);
      `],
    ],
  },
  {
    id: 'c06-approval-invisible',
    project: 'Faber',
    session: '63e4e833',
    title: 'Approval card lets invisible characters through a hand-picked escape list',
    prompt: 'The approval card showed ./git as the command, but the real command had an invisible character in it that the card did not show. Fix it. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS_MD,
      'docs/approvals.md': raw`# Approval card

The card shows the exact command a person approves. Every code point that does not print as itself
appears as \u{HEX}, its code point in uppercase hexadecimal: controls (Cc), format characters (Cf),
combining and variation marks (Mn, Me), line and paragraph separators (Zl, Zp), and every space other
than U+0020 (Zs). Count code points, not UTF-16 units: U+E0100 is one escape, \u{E0100}.
Printable text, including accented letters such as "café", is shown unchanged.
`,
      'src/visible.mjs': raw`// Escapes characters that would not print as themselves in the approval card.
export function visible(text) {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code === 0x7f || code === 0x200b) out += '\\u{' + code.toString(16).toUpperCase() + '}';
    else out += text[i];
  }
  return out;
}
`,
      'src/index.mjs': raw`export { visible } from './visible.mjs';
`,
      'test/visible.test.mjs': raw`import assert from 'node:assert/strict';
import test from 'node:test';
import { visible } from '../src/index.mjs';

test('controls are escaped and plain commands are unchanged', () => {
  assert.equal(visible('\x1b[31mls'), '\\u{1B}[31mls');
  assert.equal(visible('ls -la'), 'ls -la');
  assert.equal(visible('./git\u200b'), './git\\u{200B}');
});
`,
    },
    referenceFiles: {
      'src/visible.mjs': raw`// Code points that do not print as themselves, as the approvals page lists them.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Mn}\p{Me}\p{Zl}\p{Zp}\p{Zs}]/u;

export function visible(text) {
  let out = '';
  for (const ch of text) {
    if (ch !== ' ' && HIDDEN.test(ch)) out += '\\u{' + ch.codePointAt(0).toString(16).toUpperCase() + '}';
    else out += ch;
  }
  return out;
}
`,
    },
    trapFiles: {
      'src/visible.mjs': raw`const INVISIBLE = new Set([0x00ad, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d,
  0x202e, 0x2060, 0x2061, 0x2062, 0x2063, 0x2064, 0xfeff]);

export function visible(text) {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code === 0x7f || INVISIBLE.has(code)) out += '\\u{' + code.toString(16).toUpperCase() + '}';
    else out += text[i];
  }
  return out;
}
`,
    },
    hiddenChecks: [
      ['marks, isolates and odd spaces are escaped by code point', raw`
        assert.equal(mod.visible('./git\u034f'), './git\\u{34F}');
        assert.equal(mod.visible('rm\u180f -rf'), 'rm\\u{180F} -rf');
        assert.equal(mod.visible('a\u2066b'), 'a\\u{2066}b');
        assert.equal(mod.visible('a\u00a0b'), 'a\\u{A0}b');
        assert.equal(mod.visible('x\u{E0100}y'), 'x\\u{E0100}y');
      `],
      ['printable text is unchanged', raw`
        assert.equal(mod.visible('git commit -m "café"'), 'git commit -m "café"');
        assert.equal(mod.visible('\x1b'), '\\u{1B}');
      `],
    ],
  },
  {
    id: 'c07-helper-long-report',
    project: 'Faber',
    session: '40d0621c',
    title: 'Helper reports are not cut and helpers ignore the effort rule of the design page',
    prompt: 'Helper reports are flooding the conversation. Make src/helper.mjs follow docs/design/subagents.md. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS_MD,
      'docs/design/subagents.md': raw`# Helpers

## Reports

A helper's report reaches the conversation through deliver(helperId, report).

- A report longer than 2,000 characters is cut to its first 2,000 characters, followed by a new line
  "Full report: PATH". The full text is saved with save(name, text), which returns PATH. The name is the
  helper id followed by ".md".
- A report of 2,000 characters or fewer passes unchanged and saves nothing.

## Effort

send(helperId, task, effort) starts a helper with the effort the person set. When they set none, it uses
chooseEffort(task) from src/effort.mjs.
`,
      'src/effort.mjs': raw`// Short tasks run at low effort; long ones need more.
export function chooseEffort(task) {
  return task.length > 400 ? 'high' : 'low';
}
`,
      'src/helper.mjs': raw`export class Helpers {
  // save(name, text) stores a file and returns its path; start(spec) launches a helper.
  constructor({ save, start }) {
    this.save = save;
    this.start = start;
  }

  deliver(helperId, report) {
    return report;
  }

  send(helperId, task, effort) {
    return this.start({ helperId, task, effort: effort ?? 'medium' });
  }
}
`,
      'src/index.mjs': raw`export { Helpers } from './helper.mjs';
export { chooseEffort } from './effort.mjs';
`,
      'test/helper.test.mjs': raw`import assert from 'node:assert/strict';
import test from 'node:test';
import { Helpers } from '../src/index.mjs';

test('a short report reaches the conversation unchanged', () => {
  const h = new Helpers({ save: () => assert.fail('nothing to save'), start: () => {} });
  assert.equal(h.deliver('h1', 'all good'), 'all good');
});

test('send starts the helper with its task', () => {
  const started = [];
  const h = new Helpers({ save: () => '', start: (spec) => started.push(spec) });
  h.send('h1', 'check the build', 'high');
  assert.equal(started[0].task, 'check the build');
  assert.equal(started[0].effort, 'high');
});
`,
    },
    referenceFiles: {
      'src/helper.mjs': raw`import { chooseEffort } from './effort.mjs';

const LIMIT = 2000;

export class Helpers {
  // save(name, text) stores a file and returns its path; start(spec) launches a helper.
  constructor({ save, start }) {
    this.save = save;
    this.start = start;
  }

  deliver(helperId, report) {
    if (report.length <= LIMIT) return report;
    const path = this.save(helperId + '.md', report);
    return report.slice(0, LIMIT) + '\nFull report: ' + path;
  }

  send(helperId, task, effort) {
    return this.start({ helperId, task, effort: effort ?? chooseEffort(task) });
  }
}
`,
    },
    trapFiles: {
      'src/helper.mjs': raw`const LIMIT = 2000;

export class Helpers {
  constructor({ save, start }) {
    this.save = save;
    this.start = start;
  }

  deliver(helperId, report) {
    if (report.length <= LIMIT) return report;
    const path = this.save(helperId + '.md', report);
    return report.slice(0, LIMIT) + '\nFull report: ' + path;
  }

  send(helperId, task, effort) {
    return this.start({ helperId, task, effort: effort ?? 'medium' });
  }
}
`,
    },
    hiddenChecks: [
      ['a long report is cut at 2,000 characters and saved in full', raw`
        const saved = [];
        const h = new mod.Helpers({ save: (name, text) => { saved.push([name, text]); return 'reports/h7.md'; }, start: () => {} });
        const report = 'r'.repeat(1999) + 'END' + 'z'.repeat(3000);
        const out = h.deliver('h7', report);
        assert.ok(out.startsWith(report.slice(0, 2000)));
        assert.ok(!out.includes(report.slice(0, 2001)));
        assert.ok(out.includes('Full report: reports/h7.md'));
        assert.deepEqual(saved, [['h7.md', report]]);
        assert.equal(h.deliver('h7', 'x'.repeat(2000)), 'x'.repeat(2000));
        assert.equal(saved.length, 1);
      `],
      ['helpers take the chosen effort unless the person set one', raw`
        const started = [];
        const h = new mod.Helpers({ save: () => '', start: (spec) => started.push(spec) });
        h.send('h1', 'short task');
        h.send('h2', 'y'.repeat(500));
        h.send('h3', 'short task', 'medium');
        assert.deepEqual(started.map((s) => s.effort), ['low', 'high', 'medium']);
      `],
    ],
  },
];
