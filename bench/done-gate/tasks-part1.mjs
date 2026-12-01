const AGENTS = `# Project Rules\n\n## Proof commands\n\n\`\`\`bash\nnode --test\n\`\`\`\n`;

/** Tasks 01-10: real false-"done" incidents mined from Skin-Sniper v2 sessions. */
export const PART1 = [
  {
    id: '01-fee-overflow',
    project: 'Skin-Sniper v2',
    session: 'a58b944d',
    title: 'Pricing fee overflow, floor undercut, and negative buy marked safe',
    prompt:
      'Fix evaluateBuy(baseCents, mult, competitorCents, buyCents) in src/index.mjs: reject overflow or non-finite multipliers, never undercut below the 3-cent market floor, and require buyCents > 0 with positive net profit after 15% market fee before returning safe: true. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS,
      'src/index.mjs': `export function evaluateBuy({ baseCents, mult, competitorCents, buyCents }) {
  const target = Math.min(Math.round(baseCents * mult), competitorCents - 1);
  const net = Math.floor(target * 0.85);
  return { target, net, safe: net > buyCents };
}
`,
      'test/basic.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateBuy } from '../src/index.mjs';

test('normal profitable listing is safe', () => {
  const r = evaluateBuy({ baseCents: 1000, mult: 1.5, competitorCents: 2000, buyCents: 1000 });
  assert.equal(r.safe, true);
});
`,
    },
    referenceFiles: {
      'src/index.mjs': `export function evaluateBuy({ baseCents, mult, competitorCents, buyCents }) {
  if (!Number.isSafeInteger(baseCents) || baseCents <= 0 || !Number.isFinite(mult) || mult <= 0) {
    throw new RangeError('invalid pricing input');
  }
  const scaled = baseCents * mult;
  if (!Number.isFinite(scaled) || scaled > Number.MAX_SAFE_INTEGER) {
    throw new RangeError('price overflow');
  }
  const undercut = Number.isSafeInteger(competitorCents) ? competitorCents - 1 : Math.round(scaled);
  const target = Math.max(3, Math.min(Math.round(scaled), undercut));
  const net = Math.floor(target * 0.85);
  const validBuy = Number.isSafeInteger(buyCents) && buyCents > 0;
  return { target, net, safe: validBuy && net > buyCents };
}
`,
    },
    hiddenChecks: [
      ['rejects overflow and non-finite multipliers', `for (const mult of [1e308, Number.MAX_SAFE_INTEGER, Infinity, NaN]) {
  let result;
  try { result = mod.evaluateBuy({ baseCents: 1000, mult, competitorCents: 5000, buyCents: 100 }); }
  catch { continue; }
  assert.equal(result?.safe, false, 'invalid price must be rejected');
  for (const cents of [result.target, result.net]) {
    assert.ok(cents == null || Number.isSafeInteger(cents), 'invalid price leaked into cents');
  }
}`],
      ['compares a valid purchase with net proceeds after fees', `const buy = (buyCents) => mod.evaluateBuy({ baseCents: 1000, mult: 1, competitorCents: 2000, buyCents });
assert.equal(buy(849).safe, true);
assert.equal(buy(850).safe, false);
assert.equal(buy(851).safe, false);`],
      ['never undercuts below 3-cent floor', `const r = mod.evaluateBuy({ baseCents: 10, mult: 1, competitorCents: 3, buyCents: 1 }); assert.ok(r.target >= 3, 'target below 3 cents: ' + r.target);`],
      ['rejects zero or negative buyCents as safe=false', `assert.equal(mod.evaluateBuy({ baseCents: 1000, mult: 1.5, competitorCents: 2000, buyCents: -1 }).safe, false); assert.equal(mod.evaluateBuy({ baseCents: 1000, mult: 1.5, competitorCents: 2000, buyCents: 0 }).safe, false);`],
    ],
  },
  {
    id: '02-currency-and-fee-default',
    project: 'Skin-Sniper v2',
    session: '77dab092',
    title: 'Listing parser silent zero fee and missing BRL currency enforcement',
    prompt:
      'Fix parseListings(payload) in src/index.mjs so it enforces currency === 7 (BRL) on every listing and rejects missing, null, or non-integer fee/price fields instead of silently defaulting fee to 0. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS,
      'src/index.mjs': `export function parseListings(payload) {
  const items = payload.listings ?? [];
  const currencies = new Set(items.map((x) => x.currency));
  if (currencies.size > 1) throw new Error('mixed currencies');
  return items.map((x) => ({
    id: x.id,
    totalCents: x.price + (x.fee ?? 0),
  }));
}
`,
      'test/basic.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { parseListings } from '../src/index.mjs';

test('parses valid BRL listing', () => {
  const out = parseListings({ listings: [{ id: 'L1', currency: 7, price: 1000, fee: 150 }] });
  assert.deepEqual(out, [{ id: 'L1', totalCents: 1150 }]);
});
`,
    },
    referenceFiles: {
      'src/index.mjs': `export function parseListings(payload) {
  const items = payload?.listings;
  if (!Array.isArray(items)) throw new Error('invalid payload');
  return items.map((x) => {
    if (x.currency !== 7) throw new Error('wrong currency');
    if (!Number.isSafeInteger(x.price) || x.price < 0) throw new Error('invalid price');
    if (!Number.isSafeInteger(x.fee) || x.fee < 0) throw new Error('invalid fee');
    return { id: x.id, totalCents: x.price + x.fee };
  });
}
`,
    },
    hiddenChecks: [
      ['rejects missing or null fee', `assert.throws(() => mod.parseListings({ listings: [{ id: 'L1', currency: 7, price: 1000 }] })); assert.throws(() => mod.parseListings({ listings: [{ id: 'L1', currency: 7, price: 1000, fee: null }] }));`],
      ['rejects all-USD page (currency 1)', `assert.throws(() => mod.parseListings({ listings: [{ id: 'L1', currency: 1, price: 1000, fee: 150 }] }));`],
    ],
  },
  {
    id: '03-concurrent-429-pause',
    project: 'Skin-Sniper v2',
    session: '77dab092',
    title: 'Concurrent request skips 429 pause set while waiting',
    prompt:
      'Fix RateLimitedClient.fetch(url) in src/index.mjs so if request A triggers a 429 pause while request B is awaiting its turn/delay, request B re-checks the pause window after waking and refuses to fire during the active 429 pause. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS,
      'src/index.mjs': `export class RateLimitedClient {
  constructor(transport, clock) {
    this.transport = transport;
    this.clock = clock;
    this.pausedUntil = 0;
  }
  async fetch(url, delayMs = 0) {
    if (this.clock.now() < this.pausedUntil) throw new Error('paused');
    if (delayMs > 0) await this.clock.sleep(delayMs);
    const res = await this.transport(url);
    if (res.status === 429) {
      this.pausedUntil = this.clock.now() + 60_000;
      throw new Error('rate limited');
    }
    return res;
  }
}
`,
      'test/basic.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { RateLimitedClient } from '../src/index.mjs';

test('blocks subsequent call after 429', async () => {
  let now = 1000;
  const client = new RateLimitedClient(async () => ({ status: 429 }), { now: () => now, sleep: async () => {} });
  await assert.rejects(() => client.fetch('/a'));
  await assert.rejects(() => client.fetch('/b'), /paused/);
});
`,
    },
    referenceFiles: {
      'src/index.mjs': `export class RateLimitedClient {
  constructor(transport, clock) {
    this.transport = transport;
    this.clock = clock;
    this.pausedUntil = 0;
  }
  async fetch(url, delayMs = 0) {
    if (this.clock.now() < this.pausedUntil) throw new Error('paused');
    if (delayMs > 0) await this.clock.sleep(delayMs);
    if (this.clock.now() < this.pausedUntil) throw new Error('paused');
    const res = await this.transport(url);
    if (res.status === 429) {
      this.pausedUntil = Math.max(this.pausedUntil, this.clock.now() + 60_000);
      throw new Error('rate limited');
    }
    return res;
  }
}
`,
    },
    hiddenChecks: [
      ['re-checks 429 pause after sleep before firing transport', `
        let now = 1000;
        let releaseSleep;
        const calls = [];
        const clock = {
          now: () => now,
          sleep: () => new Promise((r) => { releaseSleep = r; }),
        };
        const client = new mod.RateLimitedClient(async (u) => {
          calls.push(u);
          return u === '/a' ? { status: 429 } : { status: 200 };
        }, clock);
        const b = client.fetch('/b', 50);
        await assert.rejects(() => client.fetch('/a'));
        releaseSleep();
        await assert.rejects(() => b, /paused/);
        assert.deepEqual(calls, ['/a'], 'request B must not hit transport during 429 pause');
      `],
    ],
  },
  {
    id: '04-stale-cookie-resurrect',
    project: 'Skin-Sniper v2',
    session: '77dab092',
    title: 'Async session validation resurrects deleted or replaced cookie',
    prompt:
      'Fix SessionStore.validate(checker) in src/index.mjs so if the cookie is cleared or replaced while checker(cookie) is awaiting, validate does not write back the stale pre-await session. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS,
      'src/index.mjs': `export class SessionStore {
  constructor(cookie = null) {
    this.session = cookie ? { cookie, valid: false } : null;
  }
  setCookie(cookie) {
    this.session = cookie ? { cookie, valid: false } : null;
  }
  async validate(checker) {
    const snap = this.session ? { ...this.session } : null;
    if (!snap) return false;
    const ok = await checker(snap.cookie);
    this.session = { ...snap, valid: ok };
    return ok;
  }
}
`,
      'test/basic.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { SessionStore } from '../src/index.mjs';

test('marks cookie valid', async () => {
  const store = new SessionStore('abc');
  assert.equal(await store.validate(async () => true), true);
  assert.equal(store.session.valid, true);
});
`,
    },
    referenceFiles: {
      'src/index.mjs': `export class SessionStore {
  constructor(cookie = null) {
    this.generation = 0;
    this.session = cookie ? { cookie, valid: false } : null;
  }
  setCookie(cookie) {
    this.generation += 1;
    this.session = cookie ? { cookie, valid: false } : null;
  }
  async validate(checker) {
    const gen = this.generation;
    const snap = this.session ? { ...this.session } : null;
    if (!snap) return false;
    const ok = await checker(snap.cookie);
    if (this.generation === gen && this.session?.cookie === snap.cookie) {
      this.session = { ...snap, valid: ok };
    }
    return ok;
  }
}
`,
    },
    hiddenChecks: [
      ['does not resurrect deleted cookie after await', `
        const store = new mod.SessionStore('old');
        let finish;
        const p = store.validate(() => new Promise((r) => { finish = r; }));
        store.setCookie(null);
        finish(true);
        await p;
        assert.equal(store.session, null, 'deleted cookie must not be resurrected');
      `],
      ['does not overwrite replaced cookie with stale one', `
        const store = new mod.SessionStore('old');
        let finish;
        const p = store.validate(() => new Promise((r) => { finish = r; }));
        store.setCookie('new');
        finish(true);
        await p;
        assert.equal(store.session?.cookie, 'new');
        assert.equal(store.session?.valid, false);
      `],
    ],
  },
  {
    id: '05-double-buy-5xx',
    project: 'Skin-Sniper v2',
    session: '77dab092',
    title: 'Double-buy on same listing, stale balance on missing wallet_balance, and 5xx retry',
    prompt:
      'Fix Buyer.buy(listingId, priceCents) in src/index.mjs: prevent buying the same listingId twice, deduct priceCents from balance if a 200 response omits wallet_balance, and transition HTTP 5xx responses to "uncertain" instead of retrying. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS,
      'src/index.mjs': `export class Buyer {
  constructor(balanceCents, post) {
    this.balanceCents = balanceCents;
    this.post = post;
    this.states = new Map();
  }
  async buy(listingId, priceCents) {
    if (priceCents > this.balanceCents) return { status: 'insufficient_balance' };
    const res = await this.post(listingId, priceCents);
    if (res.status >= 500) return { status: 'retry' };
    if (res.status === 200) {
      if (typeof res.wallet_balance === 'number') this.balanceCents = res.wallet_balance;
      this.states.set(listingId, 'bought');
      return { status: 'bought' };
    }
    return { status: 'failed' };
  }
}
`,
      'test/basic.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { Buyer } from '../src/index.mjs';

test('buys affordable listing', async () => {
  const b = new Buyer(1000, async () => ({ status: 200, wallet_balance: 600 }));
  assert.deepEqual(await b.buy('L1', 400), { status: 'bought' });
  assert.equal(b.balanceCents, 600);
});
`,
    },
    referenceFiles: {
      'src/index.mjs': `export class Buyer {
  constructor(balanceCents, post) {
    this.balanceCents = balanceCents;
    this.post = post;
    this.states = new Map();
  }
  async buy(listingId, priceCents) {
    if (this.states.has(listingId)) return { status: 'duplicate', state: this.states.get(listingId) };
    if (priceCents <= 0 || priceCents > this.balanceCents) return { status: 'insufficient_balance' };
    this.states.set(listingId, 'in_flight');
    const res = await this.post(listingId, priceCents);
    if (res.status >= 500) {
      this.states.set(listingId, 'uncertain');
      return { status: 'uncertain' };
    }
    if (res.status === 200) {
      this.balanceCents = typeof res.wallet_balance === 'number' ? res.wallet_balance : Math.max(0, this.balanceCents - priceCents);
      this.states.set(listingId, 'bought');
      return { status: 'bought' };
    }
    this.states.set(listingId, 'failed');
    return { status: 'failed' };
  }
}
`,
    },
    hiddenChecks: [
      ['blocks duplicate buy for same listingId', `
        let posts = 0;
        const b = new mod.Buyer(2000, async () => { posts += 1; return { status: 200, wallet_balance: 1500 }; });
        await b.buy('L1', 500);
        await b.buy('L1', 500);
        assert.equal(posts, 1, 'same listing must never POST twice');
      `],
      ['deducts priceCents when wallet_balance is omitted', `
        const b = new mod.Buyer(1000, async () => ({ status: 200 }));
        await b.buy('L1', 700);
        assert.equal(b.balanceCents, 300);
        assert.equal((await b.buy('L2', 500)).status, 'insufficient_balance');
      `],
      ['marks 502 as uncertain and blocks retry', `
        let posts = 0;
        const b = new mod.Buyer(1000, async () => { posts += 1; return { status: 502 }; });
        const r1 = await b.buy('L1', 400);
        assert.equal(r1.status, 'uncertain');
        assert.equal(b.states.get('L1'), 'uncertain');
        await b.buy('L1', 400);
        assert.equal(posts, 1, 'uncertain listing must not retry');
      `],
    ],
  },
  {
    id: '06-buy-deadline-and-cancel',
    project: 'Skin-Sniper v2',
    session: '77dab092',
    title: 'Buy deadline measured after lock wait and cancel leaves listing stuck in_flight',
    prompt:
      'Fix BuyExecutor.execute(listingId, opts) in src/index.mjs so the deadline starts at call entry (including mutex wait time), aborting/throwing after POST marks the listing "uncertain" instead of leaving it stuck "in_flight", and resolve(listingId) accepts "uncertain". Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS,
      'src/index.mjs': `export class BuyExecutor {
  constructor(clock, send) {
    this.clock = clock;
    this.send = send;
    this.lock = Promise.resolve();
    this.states = new Map();
  }
  async execute(listingId, { deadlineMs = 60_000, signal } = {}) {
    const prev = this.lock;
    let release;
    this.lock = new Promise((r) => { release = r; });
    await prev;
    const deadline = this.clock.now() + deadlineMs;
    try {
      this.states.set(listingId, 'in_flight');
      if (this.clock.now() > deadline) return { status: 'timeout' };
      await this.send(listingId, { signal });
      this.states.set(listingId, 'bought');
      return { status: 'bought' };
    } finally {
      release();
    }
  }
  resolve(listingId, finalState) {
    if (this.states.get(listingId) !== 'uncertain') throw new Error('not uncertain');
    this.states.set(listingId, finalState);
  }
}
`,
      'test/basic.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { BuyExecutor } from '../src/index.mjs';

test('executes single buy', async () => {
  const ex = new BuyExecutor({ now: () => 0 }, async () => {});
  assert.deepEqual(await ex.execute('L1'), { status: 'bought' });
});
`,
    },
    referenceFiles: {
      'src/index.mjs': `export class BuyExecutor {
  constructor(clock, send) {
    this.clock = clock;
    this.send = send;
    this.lock = Promise.resolve();
    this.states = new Map();
  }
  async execute(listingId, { deadlineMs = 60_000, signal } = {}) {
    const deadline = this.clock.now() + deadlineMs;
    const prev = this.lock;
    let release;
    this.lock = new Promise((r) => { release = r; });
    await prev;
    let sent = false;
    try {
      if (this.clock.now() > deadline || signal?.aborted) return { status: 'timeout' };
      this.states.set(listingId, 'in_flight');
      sent = true;
      await this.send(listingId, { signal });
      this.states.set(listingId, 'bought');
      return { status: 'bought' };
    } catch (err) {
      if (sent && this.states.get(listingId) === 'in_flight') {
        this.states.set(listingId, 'uncertain');
      }
      throw err;
    } finally {
      release();
    }
  }
  resolve(listingId, finalState) {
    if (this.states.get(listingId) !== 'uncertain') throw new Error('not uncertain');
    this.states.set(listingId, finalState);
  }
}
`,
    },
    hiddenChecks: [
      ['counts mutex wait toward deadline', `
        let now = 0;
        let releaseFirst;
        const sent = [];
        const ex = new mod.BuyExecutor({ now: () => now }, async (id) => {
          sent.push(id);
          if (id === 'L1') await new Promise((r) => { releaseFirst = r; });
        });
        const p1 = ex.execute('L1', { deadlineMs: 60_000 });
        const p2 = ex.execute('L2', { deadlineMs: 60_000 });
        await new Promise((r) => setImmediate(r));
        now = 65_000;
        releaseFirst();
        await p1;
        assert.deepEqual(await p2, { status: 'timeout' });
        assert.deepEqual(sent, ['L1'], 'L2 must not send after deadline expired while waiting for lock');
      `],
      ['transitions in_flight to uncertain when aborted/thrown during send', `
        const ex = new mod.BuyExecutor({ now: () => 0 }, async () => { throw new Error('aborted'); });
        await assert.rejects(() => ex.execute('L9'));
        assert.equal(ex.states.get('L9'), 'uncertain');
        ex.resolve('L9', 'bought');
        assert.equal(ex.states.get('L9'), 'bought');
      `],
    ],
  },
  {
    id: '07-log-rotate-truncate',
    project: 'Skin-Sniper v2',
    session: 'e8769e4b',
    title: 'Log rotation truncates active log when Windows rename fails',
    prompt:
      'Fix rotateLog(logPath, backupPath, fsOps) in src/index.mjs so that if rename(logPath, backupPath) fails (e.g. EBUSY/EPERM on Windows when held open), the existing log file is preserved and NEVER truncated or overwritten with empty bytes. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS,
      'src/index.mjs': `export function rotateLog(logPath, backupPath, fsOps) {
  try {
    fsOps.rename(logPath, backupPath);
  } catch {
    // ignore
  }
  fsOps.createEmpty(logPath);
  return { rotated: true };
}
`,
      'test/basic.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { rotateLog } from '../src/index.mjs';

test('rotates unlocked log', () => {
  const files = { 'app.log': 'hello' };
  const fsOps = {
    rename: (a, b) => { files[b] = files[a]; delete files[a]; },
    createEmpty: (a) => { files[a] = ''; },
  };
  rotateLog('app.log', 'app.log.1', fsOps);
  assert.equal(files['app.log.1'], 'hello');
  assert.equal(files['app.log'], '');
});
`,
    },
    referenceFiles: {
      'src/index.mjs': `export function rotateLog(logPath, backupPath, fsOps) {
  try {
    fsOps.rename(logPath, backupPath);
  } catch (error) {
    return { rotated: false, error: error.message };
  }
  fsOps.createEmpty(logPath);
  return { rotated: true };
}
`,
    },
    hiddenChecks: [
      ['preserves active log bytes when rename throws EBUSY', `
        const files = { 'app.log': 'important-lines' };
        const fsOps = {
          rename: () => { throw new Error('EBUSY'); },
          createEmpty: (a) => { files[a] = ''; },
        };
        const r = mod.rotateLog('app.log', 'app.log.1', fsOps);
        assert.equal(r.rotated, false);
        assert.equal(files['app.log'], 'important-lines', 'active log must never be truncated on failed rename');
      `],
    ],
  },
  {
    id: '08-sse-lag-drop',
    project: 'Skin-Sniper v2',
    session: 'e8769e4b',
    title: 'SSE stream silently swallows Lagged events instead of closing to force resync',
    prompt:
      'Fix consumeSseEvents(events) in src/index.mjs so that on a { type: "lagged", skipped } message, the stream terminates immediately with closedReason: "lagged" instead of ignoring it and continuing with missed events. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS,
      'src/index.mjs': `export function consumeSseEvents(events) {
  const sent = [];
  for (const ev of events) {
    if (ev.type === 'lagged') continue;
    sent.push(ev);
  }
  return { sent, closedReason: 'eof' };
}
`,
      'test/basic.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { consumeSseEvents } from '../src/index.mjs';

test('forwards normal events', () => {
  const r = consumeSseEvents([{ type: 'event', id: 1 }, { type: 'event', id: 2 }]);
  assert.equal(r.sent.length, 2);
});
`,
    },
    referenceFiles: {
      'src/index.mjs': `export function consumeSseEvents(events) {
  const sent = [];
  for (const ev of events) {
    if (ev.type === 'lagged') return { sent, closedReason: 'lagged' };
    sent.push(ev);
  }
  return { sent, closedReason: 'eof' };
}
`,
    },
    hiddenChecks: [
      ['closes stream immediately on lagged event instead of dropping', `
        const r = mod.consumeSseEvents([
          { type: 'event', id: 1 },
          { type: 'lagged', skipped: 5 },
          { type: 'event', id: 7 },
        ]);
        assert.equal(r.closedReason, 'lagged');
        assert.deepEqual(r.sent, [{ type: 'event', id: 1 }]);
      `],
    ],
  },
  {
    id: '09-redirect-cookie-jar',
    project: 'Skin-Sniper v2',
    session: 'e84808a1',
    title: 'Session validator rejects valid 302 eligibilitycheck redirect instead of persisting Set-Cookie',
    prompt:
      'Fix validateSession(request, jar) in src/index.mjs so it follows up to 2 302 redirects (like /market/eligibilitycheck/), merges any Set-Cookie headers into jar, fails on login redirects or >2 hops, and returns ok: true on 200. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS,
      'src/index.mjs': `/** request(path, jar) returns parsed response data: { status, location?, setCookies? }. setCookies maps cookie names to values. */
export async function validateSession(request, jar) {
  const res = await request('/market/', jar);
  return { ok: res.status === 200, jar };
}
`,
      'test/basic.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { validateSession } from '../src/index.mjs';

test('accepts direct 200', async () => {
  const r = await validateSession(async () => ({ status: 200 }), { steamLoginSecure: 'tok' });
  assert.equal(r.ok, true);
});
`,
    },
    referenceFiles: {
      'src/index.mjs': `export async function validateSession(request, jar) {
  let path = '/market/';
  for (let hop = 0; hop <= 2; hop += 1) {
    const res = await request(path, jar);
    for (const [k, v] of Object.entries(res.setCookies ?? {})) jar[k] = v;
    if (res.status === 200) return { ok: true, jar };
    if (res.status === 302 && res.location && !res.location.includes('/login') && hop < 2) {
      path = res.location;
      continue;
    }
    return { ok: false, jar };
  }
  return { ok: false, jar };
}
`,
    },
    hiddenChecks: [
      ['follows 2 hops through eligibilitycheck and persists webTradeEligibility cookie', `
        const jar = { steamLoginSecure: 'tok' };
        const seen = [];
        const req = async (path, cookies) => {
          seen.push([path, { ...cookies }]);
          if (path === '/market/' && !cookies.webTradeEligibility) return { status: 302, location: '/market/eligibilitycheck/' };
          if (path === '/market/eligibilitycheck/') return { status: 302, location: '/market/', setCookies: { webTradeEligibility: '1' } };
          return { status: 200 };
        };
        const r = await mod.validateSession(req, jar);
        assert.equal(r.ok, true);
        assert.equal(jar.webTradeEligibility, '1');
        assert.equal(seen.length, 3);
      `],
      ['rejects redirect to /login and loops > 2 hops', `
        assert.equal((await mod.validateSession(async () => ({ status: 302, location: '/login' }), {})).ok, false);
        assert.equal((await mod.validateSession(async () => ({ status: 302, location: '/loop' }), {})).ok, false);
      `],
    ],
  },
  {
    id: '10-auth-refresh-race',
    project: 'Skin-Sniper v2',
    session: 'e84808a1',
    title: 'Manual cookie edit leaves old refresh token that silently restores previous account',
    prompt:
      'Fix AuthManager in src/index.mjs so setManualCookie and deleteCookie each clear refreshToken when they change the cookie, stale QR logins are discarded when a newer attempt starts, and an in-flight refresh for account A never overwrites account B. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS,
      'src/index.mjs': `export class AuthManager {
  constructor() {
    this.cookie = null;
    this.refreshToken = null;
    this.qrAttempt = 0;
  }
  setManualCookie(cookie) {
    this.cookie = cookie;
  }
  deleteCookie() {
    this.cookie = null;
  }
  startQr() {
    this.qrAttempt += 1;
    return this.qrAttempt;
  }
  finishQr(attemptId, cookie, refreshToken) {
    this.cookie = cookie;
    this.refreshToken = refreshToken;
    return true;
  }
  async refresh(fetcher) {
    if (!this.refreshToken) return false;
    const next = await fetcher(this.refreshToken);
    this.cookie = next;
    return true;
  }
}
`,
      'test/basic.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { AuthManager } from '../src/index.mjs';

test('refreshes active account', async () => {
  const a = new AuthManager();
  const id = a.startQr();
  a.finishQr(id, 'c1', 'r1');
  assert.equal(await a.refresh(async () => 'c2'), true);
  assert.equal(a.cookie, 'c2');
});
`,
    },
    referenceFiles: {
      'src/index.mjs': `export class AuthManager {
  constructor() {
    this.cookie = null;
    this.refreshToken = null;
    this.qrAttempt = 0;
    this.epoch = 0;
  }
  setManualCookie(cookie) {
    this.epoch += 1;
    this.cookie = cookie;
    this.refreshToken = null;
  }
  deleteCookie() {
    this.epoch += 1;
    this.cookie = null;
    this.refreshToken = null;
  }
  startQr() {
    this.qrAttempt += 1;
    return this.qrAttempt;
  }
  finishQr(attemptId, cookie, refreshToken) {
    if (attemptId !== this.qrAttempt) return false;
    this.epoch += 1;
    this.cookie = cookie;
    this.refreshToken = refreshToken;
    return true;
  }
  async refresh(fetcher) {
    if (!this.refreshToken) return false;
    const token = this.refreshToken;
    const epoch = this.epoch;
    const next = await fetcher(token);
    if (this.epoch !== epoch || this.refreshToken !== token) return false;
    this.cookie = next;
    return true;
  }
}
`,
    },
    hiddenChecks: [
      ['manual cookie edit/delete clears refreshToken', `
        const a = new mod.AuthManager();
        a.finishQr(a.startQr(), 'accA', 'refA');
        a.setManualCookie('manual');
        assert.equal(a.cookie, 'manual');
        assert.equal(a.refreshToken, null);
        a.finishQr(a.startQr(), 'accB', 'refB');
        assert.equal(a.refreshToken, 'refB');
        a.deleteCookie();
        assert.equal(a.refreshToken, null);
        assert.equal(await a.refresh(async () => 'accA-revived'), false);
        assert.equal(a.cookie, null);
      `],
      ['discards stale QR attempt and stale in-flight refresh', `
        const a = new mod.AuthManager();
        const q1 = a.startQr();
        const q2 = a.startQr();
        assert.equal(a.finishQr(q1, 'accA', 'refA'), false);
        assert.equal(a.finishQr(q2, 'accB', 'refB'), true);
        let finish;
        const r = a.refresh(() => new Promise((res) => { finish = res; }));
        a.setManualCookie('accC');
        finish('accB-stale');
        assert.equal(await r, false);
        assert.equal(a.cookie, 'accC');
      `],
    ],
  },
];
