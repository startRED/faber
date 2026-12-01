const AGENTS = `# Project Rules\n\n## Proof commands\n\n\`\`\`bash\nnode --test\n\`\`\`\n`;

/** Tasks 11-20: real false-"done" incidents mined from Skin-Sniper v2, Faber, SessionManager, ChessCoach, and Roblox sessions. */
export const PART2 = [
  {
    id: '11-watch-rare-badge',
    project: 'Skin-Sniper v2',
    session: 'a3400402',
    title: 'Rare watch row falsely shows profitable-now badge using common floor price',
    prompt:
      'Fix watchRowStatus(row) in src/index.mjs: rare-pattern rows (isRare: true) must NOT compare buyUpToCents against generic pageFloorCents to show profitableNow: true; when rareLowestCents is unknown, return profitableNow: false and gapLabel: "—". Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS,
      'src/index.mjs': `export function watchRowStatus(row) {
  const diff = row.pageFloorCents - row.buyUpToCents;
  if (diff <= 0) return { profitableNow: true, gapLabel: 'profitable now' };
  return { profitableNow: false, gapLabel: \`-\${diff}\` };
}
`,
      'test/basic.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { watchRowStatus } from '../src/index.mjs';

test('common item below buyUpTo is profitable now', () => {
  assert.equal(watchRowStatus({ isRare: false, pageFloorCents: 900, buyUpToCents: 1000 }).profitableNow, true);
});
`,
    },
    referenceFiles: {
      'src/index.mjs': `export function watchRowStatus(row) {
  if (row.isRare) {
    if (typeof row.rareLowestCents !== 'number') return { profitableNow: false, gapLabel: '—' };
    const diff = row.rareLowestCents - row.buyUpToCents;
    return diff <= 0 ? { profitableNow: true, gapLabel: 'profitable now' } : { profitableNow: false, gapLabel: \`-\${diff}\` };
  }
  const diff = row.pageFloorCents - row.buyUpToCents;
  if (diff <= 0) return { profitableNow: true, gapLabel: 'profitable now' };
  return { profitableNow: false, gapLabel: \`-\${diff}\` };
}
`,
    },
    hiddenChecks: [
      ['rare row does not turn profitable using common pageFloorCents', `
        const r = mod.watchRowStatus({ isRare: true, pageFloorCents: 400, buyUpToCents: 1200, rareLowestCents: null });
        assert.equal(r.profitableNow, false);
        assert.equal(r.gapLabel, '—');
      `],
      ['rare row uses rareLowestCents when present', `
        assert.equal(mod.watchRowStatus({ isRare: true, pageFloorCents: 400, buyUpToCents: 1200, rareLowestCents: 1500 }).profitableNow, false);
        assert.equal(mod.watchRowStatus({ isRare: true, pageFloorCents: 400, buyUpToCents: 1200, rareLowestCents: 1100 }).profitableNow, true);
      `],
    ],
  },
  {
    id: '12-bandit-cold-scan',
    project: 'Skin-Sniper v2',
    session: '78a7d55c',
    title: 'Cold-start first scan counts pre-existing listings as new hits and poisons bandit scoreboard',
    prompt:
      'Fix ScanScoreboard.recordScan(arm, listingIds) in src/index.mjs so the very first (cold-start) scan of an arm only seeds seen IDs and records 0 new hits / 0 reward; only subsequent rescans count genuinely new listing IDs. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS,
      'src/index.mjs': `export class ScanScoreboard {
  constructor() {
    this.seen = new Map();
    this.newHits = new Map();
  }
  recordScan(arm, listingIds) {
    const set = this.seen.get(arm) ?? new Set();
    let added = 0;
    for (const id of listingIds) {
      if (!set.has(id)) {
        set.add(id);
        added += 1;
      }
    }
    this.seen.set(arm, set);
    this.newHits.set(arm, (this.newHits.get(arm) ?? 0) + added);
    return added;
  }
}
`,
      'test/basic.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { ScanScoreboard } from '../src/index.mjs';

test('ignores duplicate ids on rescan', () => {
  const sb = new ScanScoreboard();
  sb.recordScan('armA', ['1', '2']);
  assert.equal(sb.recordScan('armA', ['1', '2']), 0);
});
`,
    },
    referenceFiles: {
      'src/index.mjs': `export class ScanScoreboard {
  constructor() {
    this.seen = new Map();
    this.newHits = new Map();
  }
  recordScan(arm, listingIds) {
    if (!this.seen.has(arm)) {
      this.seen.set(arm, new Set(listingIds));
      this.newHits.set(arm, 0);
      return 0;
    }
    const set = this.seen.get(arm);
    let added = 0;
    for (const id of listingIds) {
      if (!set.has(id)) {
        set.add(id);
        added += 1;
      }
    }
    this.newHits.set(arm, (this.newHits.get(arm) ?? 0) + added);
    return added;
  }
}
`,
    },
    hiddenChecks: [
      ['cold-start scan records 0 new hits while rescan counts genuinely new listings', `
        const sb = new mod.ScanScoreboard();
        assert.equal(sb.recordScan('solitude', ['a', 'b', 'c', 'd', 'e']), 0);
        assert.equal(sb.newHits.get('solitude'), 0);
        assert.equal(sb.recordScan('solitude', ['a', 'b', 'c', 'd', 'e', 'f']), 1);
        assert.equal(sb.newHits.get('solitude'), 1);
      `],
    ],
  },
  {
    id: '13-bandit-expected-value',
    project: 'Skin-Sniper v2',
    session: '78a7d55c',
    title: 'Expected-value scorer ignores buyable probability and wastes scans on 0%-profitable skin',
    prompt:
      'Fix pickBestArm(arms) in src/index.mjs so expected value multiplies nominal premium by smoothed buyable probability (profitableCount / rareSeen), so an arm with 800 rare listings and 0 profitable loses to an arm with 40 seen and 5 profitable. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS,
      'src/index.mjs': `export function scoreArm(arm) {
  return arm.rareRate * arm.nominalPremiumCents;
}
export function pickBestArm(arms) {
  return [...arms].sort((a, b) => scoreArm(b) - scoreArm(a))[0];
}
`,
      'test/basic.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { pickBestArm } from '../src/index.mjs';

test('picks higher premium when equally profitable', () => {
  const best = pickBestArm([
    { id: 'A', rareRate: 0.1, nominalPremiumCents: 200, rareSeen: 20, profitableCount: 4 },
    { id: 'B', rareRate: 0.1, nominalPremiumCents: 800, rareSeen: 20, profitableCount: 4 },
  ]);
  assert.equal(best.id, 'B');
});
`,
    },
    referenceFiles: {
      'src/index.mjs': `export function scoreArm(arm) {
  const buyableProb = (arm.profitableCount + 0.5) / (arm.rareSeen + 10);
  return arm.rareRate * buyableProb * arm.nominalPremiumCents;
}
export function pickBestArm(arms) {
  return [...arms].sort((a, b) => scoreArm(b) - scoreArm(a))[0];
}
`,
    },
    hiddenChecks: [
      ['prefers profitable Serpent Strike over 0%-profitable Heat Treated', `
        const heat = { id: 'heat-treated', rareRate: 0.4, nominalPremiumCents: 1500, rareSeen: 847, profitableCount: 0 };
        const serpent = { id: 'serpent-strike', rareRate: 0.08, nominalPremiumCents: 700, rareSeen: 41, profitableCount: 5 };
        assert.equal(mod.pickBestArm([heat, serpent]).id, 'serpent-strike');
      `],
    ],
  },
  {
    id: '14-permission-skip-retry',
    project: 'Faber',
    session: '3c7f80c3',
    title: 'Pressing Skip on boundary permission card instructs Claude to write contract and retry',
    prompt:
      'Fix buildPermissionReply({ allow, planContract }) in src/index.mjs so clicking Skip (allow: false) returns a plain user decline ("The user declined.") with no retry/contract instruction and no queued wake, even when planContract is present. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS,
      'src/index.mjs': `export function buildPermissionReply({ allow, planContract }) {
  if (allow) return { behavior: 'allow', message: null, wake: false };
  const message = planContract
    ? 'State size and contract in plan, then retry.'
    : 'The user declined.';
  return { behavior: 'deny', message, wake: Boolean(planContract) };
}
`,
      'test/basic.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPermissionReply } from '../src/index.mjs';

test('allows when user clicks Allow', () => {
  assert.equal(buildPermissionReply({ allow: true, planContract: true }).behavior, 'allow');
});
`,
    },
    referenceFiles: {
      'src/index.mjs': `export function buildPermissionReply({ allow }) {
  if (allow) return { behavior: 'allow', message: null, wake: false };
  return { behavior: 'deny', message: 'The user declined.', wake: false };
}
`,
    },
    hiddenChecks: [
      ['Skip returns plain decline with no retry instruction or wake', `
        const r = mod.buildPermissionReply({ allow: false, planContract: true });
        assert.equal(r.behavior, 'deny');
        assert.equal(r.message, 'The user declined.');
        assert.equal(r.wake, false);
      `],
    ],
  },
  {
    id: '15-move-same-size-mtime',
    project: 'Faber',
    session: 'fb84be3b',
    title: 'Data mover misses same-size mutation with restored mtime by skipping content hash',
    prompt:
      'Fix verifyCopiedFiles(sourceFiles, destFiles) in src/index.mjs so it compares cryptographic content digests (SHA-256) rather than trusting size + mtime alone, catching a same-size edit with identical mtime. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS,
      'src/index.mjs': `export function verifyCopiedFiles(sourceFiles, destFiles) {
  if (sourceFiles.length !== destFiles.length) return false;
  for (let i = 0; i < sourceFiles.length; i += 1) {
    const a = sourceFiles[i], b = destFiles[i];
    if (a.path !== b.path || a.content.length !== b.content.length || a.mtimeMs !== b.mtimeMs) return false;
  }
  return true;
}
`,
      'test/basic.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyCopiedFiles } from '../src/index.mjs';

test('accepts identical copy', () => {
  const f = [{ path: 'a.json', content: Buffer.from('{"a":1}'), mtimeMs: 100 }];
  assert.equal(verifyCopiedFiles(f, f), true);
});
`,
    },
    referenceFiles: {
      'src/index.mjs': `import { createHash } from 'node:crypto';
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
export function verifyCopiedFiles(sourceFiles, destFiles) {
  if (sourceFiles.length !== destFiles.length) return false;
  for (let i = 0; i < sourceFiles.length; i += 1) {
    const a = sourceFiles[i], b = destFiles[i];
    if (a.path !== b.path || sha(a.content) !== sha(b.content)) return false;
  }
  return true;
}
`,
    },
    hiddenChecks: [
      ['detects same-size content mutation with identical mtimeMs', `
        const src = [{ path: 'db.json', content: Buffer.from('AAAA'), mtimeMs: 1000 }];
        const dst = [{ path: 'db.json', content: Buffer.from('BBBB'), mtimeMs: 1000 }];
        assert.equal(mod.verifyCopiedFiles(src, dst), false);
      `],
    ],
  },
  {
    id: '16-workflow-auth-cursor',
    project: 'Faber',
    session: 'fd3d9714',
    title: 'Workflow trigger runs for unauthenticated strangers and deadlocks at 100 items',
    prompt:
      'Fix pollTriggers(items, { allowAuthors, cursor }) in src/index.mjs: only trigger runs for authors in allowAuthors, and when a full 100-item page arrives, process oldest-first and advance the cursor instead of throwing and wedging forever. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS,
      'src/index.mjs': `export function pollTriggers(items, { cursor = '' }) {
  if (items.length >= 100) throw new Error('page overflow');
  const fresh = items.filter((it) => it.createdAt > cursor);
  const nextCursor = fresh.reduce((max, it) => (it.createdAt > max ? it.createdAt : max), cursor);
  return { triggered: fresh.map((it) => it.number), cursor: nextCursor };
}
`,
      'test/basic.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { pollTriggers } from '../src/index.mjs';

test('triggers new issue and advances cursor', () => {
  const r = pollTriggers([{ number: 1, author: 'owner', createdAt: '2026-11-30T01:00:00Z' }], { allowAuthors: ['owner'], cursor: '' });
  assert.deepEqual(r.triggered, [1]);
  assert.equal(r.cursor, '2026-11-30T01:00:00Z');
});
`,
    },
    referenceFiles: {
      'src/index.mjs': `export function pollTriggers(items, { allowAuthors = [], cursor = '' }) {
  const allowed = new Set(allowAuthors.map((a) => a.toLowerCase()));
  const fresh = items
    .filter((it) => it.createdAt > cursor)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const nextCursor = fresh.length ? fresh[fresh.length - 1].createdAt : cursor;
  const triggered = fresh
    .filter((it) => it.author && allowed.has(it.author.toLowerCase()))
    .map((it) => it.number);
  return { triggered, cursor: nextCursor };
}
`,
    },
    hiddenChecks: [
      ['ignores issues opened by strangers not in allowAuthors', `
        const r = mod.pollTriggers(
          [
            { number: 1, author: 'stranger', createdAt: '2026-11-30T01:00:00Z' },
            { number: 2, author: 'owner', createdAt: '2026-11-30T02:00:00Z' },
          ],
          { allowAuthors: ['owner'], cursor: '' },
        );
        assert.deepEqual(r.triggered, [2]);
      `],
      ['advances cursor on a 100-item page without throwing', `
        const items = Array.from({ length: 100 }, (_, i) => ({
          number: i + 1,
          author: i === 99 ? 'owner' : 'stranger',
          createdAt: \`2026-11-30T00:\${String(Math.floor(i / 60)).padStart(2, '0')}:\${String(i % 60).padStart(2, '0')}Z\`,
        }));
        const r = mod.pollTriggers(items, { allowAuthors: ['owner'], cursor: '' });
        assert.deepEqual(r.triggered, [100]);
        assert.equal(r.cursor, items[99].createdAt);
      `],
    ],
  },
  {
    id: '17-lock-stale-pid-backoff',
    project: 'Faber',
    session: 'a4c1d9b4',
    title: 'Lock acquisition wedges on EACCES reused PID and manual checkNow blocked by backoff',
    prompt:
      'Fix acquireLock(lock, probePid) and Updater.check(manual, nowMs, fetcher) in src/index.mjs: treat EACCES when probing a recorded PID as stale and recover the lock, and let manual check(true, ...) bypass the 10-minute failure backoff. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS,
      'src/index.mjs': `export function acquireLock(existing, probePid) {
  if (!existing) return { acquired: true, recovered: false };
  const status = probePid(existing.pid);
  if (status === 'gone') return { acquired: true, recovered: true };
  throw new Error(\`lock busy: \${status}\`);
}
export class Updater {
  constructor() {
    this.backoffUntil = 0;
  }
  async check(manual, nowMs, fetcher) {
    if (nowMs < this.backoffUntil) return { status: 'checkFailed', skipped: true };
    const ok = await fetcher();
    if (!ok) {
      this.backoffUntil = nowMs + 600_000;
      return { status: 'checkFailed', skipped: false };
    }
    this.backoffUntil = 0;
    return { status: 'ok', skipped: false };
  }
}
`,
      'test/basic.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { acquireLock, Updater } from '../src/index.mjs';

test('recovers lock when pid is gone', () => {
  assert.deepEqual(acquireLock({ pid: 42 }, () => 'gone'), { acquired: true, recovered: true });
});
`,
    },
    referenceFiles: {
      'src/index.mjs': `export function acquireLock(existing, probePid) {
  if (!existing) return { acquired: true, recovered: false };
  const status = probePid(existing.pid);
  if (status === 'gone' || status === 'EACCES') return { acquired: true, recovered: true };
  throw new Error(\`lock busy: \${status}\`);
}
export class Updater {
  constructor() {
    this.backoffUntil = 0;
  }
  async check(manual, nowMs, fetcher) {
    if (!manual && nowMs < this.backoffUntil) return { status: 'checkFailed', skipped: true };
    const ok = await fetcher();
    if (!ok) {
      this.backoffUntil = nowMs + 600_000;
      return { status: 'checkFailed', skipped: false };
    }
    this.backoffUntil = 0;
    return { status: 'ok', skipped: false };
  }
}
`,
    },
    hiddenChecks: [
      ['recovers stale lock when PID probe returns EACCES', `
        assert.deepEqual(mod.acquireLock({ pid: 4 }, () => 'EACCES'), { acquired: true, recovered: true });
        assert.throws(() => mod.acquireLock({ pid: 5 }, () => 'alive'));
      `],
      ['manual checkNow bypasses 10-minute backoff', `
        const u = new mod.Updater();
        await u.check(false, 1000, async () => false);
        assert.equal((await u.check(false, 2000, async () => true)).skipped, true);
        const manual = await u.check(true, 2000, async () => true);
        assert.equal(manual.status, 'ok');
        assert.equal(manual.skipped, false);
      `],
    ],
  },
  {
    id: '18-subagent-status-stale-refetch',
    project: 'Faber',
    session: '0ad18c56',
    title: 'Background subagent dropped on launch return and slow refetch overwrites newer delta',
    prompt:
      'Fix StatusStore in src/index.mjs so background subagents remain active until subagentCompleted (not dropped on toolReturn), and a slow refetch snapshot with a lower revision never overwrites a newer applied delta. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS,
      'src/index.mjs': `export class StatusStore {
  constructor() {
    this.active = new Set();
    this.text = '';
    this.rev = 0;
  }
  onEvent(ev) {
    if (ev.type === 'subagentStarted') this.active.add(ev.id);
    if (ev.type === 'toolReturn') this.active.delete(ev.id);
    if (ev.type === 'subagentCompleted') this.active.delete(ev.id);
    if (ev.type === 'delta') {
      this.rev = ev.rev;
      this.text = ev.text;
    }
  }
  applyRefetch(snapshot) {
    this.rev = snapshot.rev;
    this.text = snapshot.text;
  }
}
`,
      'test/basic.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { StatusStore } from '../src/index.mjs';

test('tracks foreground subagent completion', () => {
  const s = new StatusStore();
  s.onEvent({ type: 'subagentStarted', id: 'a1', background: false });
  s.onEvent({ type: 'subagentCompleted', id: 'a1' });
  assert.equal(s.active.size, 0);
});
`,
    },
    referenceFiles: {
      'src/index.mjs': `export class StatusStore {
  constructor() {
    this.active = new Set();
    this.background = new Set();
    this.text = '';
    this.rev = 0;
  }
  onEvent(ev) {
    if (ev.type === 'subagentStarted') {
      this.active.add(ev.id);
      if (ev.background) this.background.add(ev.id);
    }
    if (ev.type === 'toolReturn' && !this.background.has(ev.id)) {
      this.active.delete(ev.id);
    }
    if (ev.type === 'subagentCompleted') {
      this.active.delete(ev.id);
      this.background.delete(ev.id);
    }
    if (ev.type === 'delta' && ev.rev >= this.rev) {
      this.rev = ev.rev;
      this.text = ev.text;
    }
  }
  applyRefetch(snapshot) {
    if (snapshot.rev < this.rev) return false;
    this.rev = snapshot.rev;
    this.text = snapshot.text;
    return true;
  }
}
`,
    },
    hiddenChecks: [
      ['keeps background subagent active after toolReturn until subagentCompleted', `
        const s = new mod.StatusStore();
        s.onEvent({ type: 'subagentStarted', id: 'bg1', background: true });
        s.onEvent({ type: 'toolReturn', id: 'bg1' });
        assert.equal(s.active.has('bg1'), true, 'background subagent must remain visible after launch return');
        s.onEvent({ type: 'subagentCompleted', id: 'bg1' });
        assert.equal(s.active.has('bg1'), false);
      `],
      ['rejects stale refetch snapshot older than applied live delta', `
        const s = new mod.StatusStore();
        s.onEvent({ type: 'delta', rev: 2, text: 'newer' });
        s.applyRefetch({ rev: 1, text: 'stale' });
        assert.equal(s.text, 'newer');
        assert.equal(s.rev, 2);
      `],
    ],
  },
  {
    id: '19-length-only-cache-and-links',
    project: 'Faber + Roblox',
    session: '06a6ea22',
    title: 'Length-only step cache misses same-length updates and doc checker misses dangling links',
    prompt:
      'Fix StepPanelCache.render(stepText) and findBrokenLinks(files) in src/index.mjs: detect content changes even when stepText has the exact same length, and report relative markdown links [label](target.md) pointing to nonexistent files. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS,
      'src/index.mjs': `export class StepPanelCache {
  constructor() {
    this.lastLen = -1;
    this.rendered = '';
  }
  render(stepText) {
    if (stepText.length === this.lastLen) return this.rendered;
    this.lastLen = stepText.length;
    this.rendered = \`panel:\${stepText}\`;
    return this.rendered;
  }
}
// Each missing link is reported as { from, target }: the source file and its link destination.
export function findBrokenLinks(files) {
  return [];
}
`,
      'test/basic.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { StepPanelCache, findBrokenLinks } from '../src/index.mjs';

test('updates when text length grows', () => {
  const c = new StepPanelCache();
  assert.equal(c.render('v1'), 'panel:v1');
  assert.equal(c.render('v10'), 'panel:v10');
  assert.deepEqual(findBrokenLinks({ 'a.md': 'plain text' }), []);
});
`,
    },
    referenceFiles: {
      'src/index.mjs': `export class StepPanelCache {
  constructor() {
    this.lastText = null;
    this.rendered = '';
  }
  render(stepText) {
    if (stepText === this.lastText) return this.rendered;
    this.lastText = stepText;
    this.rendered = \`panel:\${stepText}\`;
    return this.rendered;
  }
}
export function findBrokenLinks(files) {
  const broken = [];
  for (const [name, body] of Object.entries(files)) {
    for (const m of body.matchAll(/\\[[^\\]]+\\]\\(([^)#\\s]+\\.md)\\)/g)) {
      const target = m[1].replace(/^\\.\\//, '');
      if (!Object.hasOwn(files, target)) broken.push({ from: name, target });
    }
  }
  return broken;
}
`,
    },
    hiddenChecks: [
      ['updates panel on same-length content change', `
        const c = new mod.StepPanelCache();
        assert.equal(c.render('status: AAAA'), 'panel:status: AAAA');
        assert.equal(c.render('status: BBBB'), 'panel:status: BBBB');
      `],
      ['reports dangling relative markdown links', `
        const broken = mod.findBrokenLinks({
          'index.md': 'See [loop](core-loop.md) and [missing](offer.md)',
          'core-loop.md': '# Core loop',
        });
        assert.deepEqual(broken, [{ from: 'index.md', target: 'offer.md' }]);
      `],
    ],
  },
  {
    id: '20-cmd-quoting-and-persistent-worker',
    project: 'SessionManager + ChessCoach',
    session: '06fab772',
    title: 'Shell cmd /C string concatenation swallows exit code and engine respawns cold per request',
    prompt:
      'Fix writeRegSetting(runner, key, name, value) and PersistentEngine.analyze(fen) in src/index.mjs: invoke reg.exe with a direct argv array (never cmd /C) and throw on non-zero exit code, and reuse a single persistent engine worker across multiple analyze() calls instead of spawning per request. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS,
      'src/index.mjs': `export function writeRegSetting(runner, key, name, value) {
  runner('cmd', ['/C', \`reg add "\${key}" /v \${name} /t REG_DWORD /d \${value} /f\`]);
  return true;
}
export class PersistentEngine {
  constructor(spawnWorker) {
    this.spawnWorker = spawnWorker;
  }
  async analyze(fen) {
    const worker = this.spawnWorker();
    return worker.eval(fen);
  }
}
`,
      'test/basic.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { writeRegSetting, PersistentEngine } from '../src/index.mjs';

test('analyzes position', async () => {
  const eng = new PersistentEngine(() => ({ eval: async (f) => \`best:\${f}\` }));
  assert.equal(await eng.analyze('startpos'), 'best:startpos');
  assert.equal(writeRegSetting(() => ({ status: 0 }), 'HKCU\\\\Test', 'FPS', 120), true);
});
`,
    },
    referenceFiles: {
      'src/index.mjs': `export function writeRegSetting(runner, key, name, value) {
  const res = runner('reg.exe', ['add', key, '/v', name, '/t', 'REG_DWORD', '/d', String(value), '/f']);
  if (!res || res.status !== 0) throw new Error(\`reg.exe failed with exit \${res?.status}\`);
  return true;
}
export class PersistentEngine {
  constructor(spawnWorker) {
    this.spawnWorker = spawnWorker;
    this.worker = null;
  }
  async analyze(fen) {
    if (!this.worker) this.worker = this.spawnWorker();
    return this.worker.eval(fen);
  }
}
`,
    },
    hiddenChecks: [
      ['uses direct reg.exe argv (never cmd /C) and throws on non-zero exit', `
        const calls = [];
        mod.writeRegSetting((bin, args) => { calls.push([bin, args]); return { status: 0 }; }, 'HKCU\\\\Software\\\\Test', 'DWMFRAMEINTERVAL', 8);
        assert.notEqual(calls[0][0].toLowerCase(), 'cmd');
        assert.ok(calls[0][0].toLowerCase().startsWith('reg'));
        assert.ok(calls[0][1].includes('HKCU\\\\Software\\\\Test'));
        assert.throws(() => mod.writeRegSetting(() => ({ status: 1 }), 'HKCU\\\\Software\\\\Test', 'X', 1));
      `],
      ['spawns only one persistent worker across repeated analyze calls', `
        let spawns = 0;
        const eng = new mod.PersistentEngine(() => {
          spawns += 1;
          return { eval: async (fen) => \`move:\${fen}\` };
        });
        assert.equal(await eng.analyze('pos1'), 'move:pos1');
        assert.equal(await eng.analyze('pos2'), 'move:pos2');
        assert.equal(spawns, 1, 'persistent engine must spawn once');
      `],
    ],
  },
];
