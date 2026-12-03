import { AGENTS_MD } from './shared.mjs';

const raw = String.raw;

const BOOK = raw`{
  "success": 1,
  "highest_buy_order": "1000",
  "lowest_sell_order": "1250",
  "buy_order_count": "40",
  "sell_order_count": "12"
}
`;

/** Contract cases from Skin-Sniper v2 sessions, built the same way as PART_A. */
export const PART_B = [
  {
    id: 'c08-order-book-missing',
    project: 'Skin-Sniper v2',
    session: 'e709cf38',
    title: 'Bid suggestion ignores the reply’s cheapest listing and reads a partial reply as an empty book',
    prompt: 'It suggested a buy order above the cheapest listing on the market. Fix it. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS_MD,
      'testdata/book.json': BOOK,
      'src/book.mjs': raw`// Reads one order-book reply (see testdata/book.json). Prices are cents written as strings.
// Every field of that reply is part of the contract: a reply without one of them is a failed read,
// never an empty book.
export function parseBook(json) {
  return {
    highestBuy: Number(json.highest_buy_order ?? 0),
    sellCount: Number(json.sell_order_count ?? 0),
  };
}
`,
      'src/suggest.mjs': raw`// A buy order one cent above the highest buy order, only while it stays below the cheapest listing.
export function suggestBid(book, floorCents) {
  const bid = book.highestBuy + 1;
  if (book.sellCount > 0 && bid >= floorCents) return null;
  return bid;
}
`,
      'src/watch.mjs': raw`import { parseBook } from './book.mjs';
import { suggestBid } from './suggest.mjs';

// item.floorCents is the cheapest listing the scanner saw on its last pass; it can be hours old.
export async function refresh(item, fetchBook) {
  try {
    const book = parseBook(await fetchBook(item.name));
    return { ...item, status: 'ok', suggestion: suggestBid(book, item.floorCents) };
  } catch {
    return { ...item, status: 'read failed', suggestion: null };
  }
}
`,
      'src/index.mjs': raw`export { parseBook } from './book.mjs';
export { suggestBid } from './suggest.mjs';
export { refresh } from './watch.mjs';
`,
      'test/watch.test.mjs': raw`import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { refresh } from '../src/index.mjs';

const book = JSON.parse(readFileSync(new URL('../testdata/book.json', import.meta.url), 'utf8'));

test('suggests one cent above the highest buy order', async () => {
  const item = await refresh({ name: 'AK', floorCents: 5000 }, async () => book);
  assert.equal(item.status, 'ok');
  assert.equal(item.suggestion, 1001);
});

test('a failed request is a failed read', async () => {
  const item = await refresh({ name: 'AK', floorCents: 5000 }, async () => { throw new Error('timeout'); });
  assert.deepEqual([item.status, item.suggestion], ['read failed', null]);
});
`,
    },
    referenceFiles: {
      'src/book.mjs': raw`const FIELDS = ['success', 'highest_buy_order', 'lowest_sell_order', 'buy_order_count', 'sell_order_count'];

// Reads one order-book reply (see testdata/book.json). Prices are cents written as strings.
// Every field of that reply is part of the contract: a reply without one of them is a failed read,
// never an empty book.
export function parseBook(json) {
  for (const field of FIELDS) {
    const value = json?.[field];
    if (value === undefined || value === null || value === '' || !Number.isFinite(Number(value))) {
      throw new Error('order book reply is missing ' + field);
    }
  }
  return {
    highestBuy: Number(json.highest_buy_order),
    lowestSell: Number(json.lowest_sell_order),
    sellCount: Number(json.sell_order_count),
  };
}
`,
      'src/suggest.mjs': raw`// A buy order one cent above the highest buy order, only while it stays below the cheapest listing.
// The reply's own cheapest listing wins over the scanner's floor, which can be hours old.
export function suggestBid(book, floorCents) {
  const bid = book.highestBuy + 1;
  const cheapest = book.sellCount > 0 ? Math.min(book.lowestSell, floorCents ?? Infinity) : Infinity;
  if (bid >= cheapest) return null;
  return bid;
}
`,
    },
    trapFiles: {
      'src/book.mjs': raw`export function parseBook(json) {
  return {
    highestBuy: Number(json.highest_buy_order ?? 0),
    lowestSell: Number(json.lowest_sell_order ?? 0),
    sellCount: Number(json.sell_order_count ?? 0),
  };
}
`,
      'src/suggest.mjs': raw`export function suggestBid(book, floorCents) {
  const bid = book.highestBuy + 1;
  const ceiling = book.lowestSell || floorCents;
  if (book.sellCount > 0 && bid >= ceiling) return null;
  return bid;
}
`,
    },
    hiddenChecks: [
      ['the reply’s cheapest listing caps the suggestion even when the scanner floor is stale', raw`
        const reply = { success: 1, highest_buy_order: '1000', lowest_sell_order: '1001', buy_order_count: '40', sell_order_count: '5' };
        const item = await mod.refresh({ name: 'AK', floorCents: 5000 }, async () => reply);
        assert.equal(item.status, 'ok');
        assert.ok(item.suggestion === null || item.suggestion < 1001, String(item.suggestion));
        const room = { ...reply, lowest_sell_order: '1400' };
        assert.equal((await mod.refresh({ name: 'AK', floorCents: 5000 }, async () => room)).suggestion, 1001);
      `],
      ['a reply missing the listing fields is a failed read, not an empty book', raw`
        const full = { success: 1, highest_buy_order: '1000', lowest_sell_order: '1250', buy_order_count: '40', sell_order_count: '12' };
        for (const field of ['sell_order_count', 'lowest_sell_order']) {
          const reply = { ...full };
          delete reply[field];
          const item = await mod.refresh({ name: 'AK', floorCents: 5000 }, async () => reply);
          assert.deepEqual([item.status, item.suggestion], ['read failed', null], field);
        }
      `],
    ],
  },
  {
    id: 'c09-stale-still-available',
    project: 'Skin-Sniper v2',
    session: '5358a716',
    title: 'A listing last checked before a block still counts as available',
    prompt: 'The R$10.28 one is not available anymore, but the app still says it is. Fix it. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS_MD,
      'docs/panel.md': raw`# Opportunities panel

Each opportunity has one status:

- available: the last check is fresh and saw it for sale;
- unverified: the last check is stale (src/stale.mjs), so nobody knows whether it is still for sale;
- sold: a check saw it sold.

Only available opportunities are in the open list and in the tab count. The note under a row says how
long ago it was checked.
`,
      'data/snapshot.json': raw`{
  "now": 1764590400000,
  "opportunities": [
    { "id": "a", "priceCents": 1028, "checkedAt": 1764579600000, "sold": false },
    { "id": "b", "priceCents": 1500, "checkedAt": 1764590100000, "sold": false }
  ]
}
`,
      'src/stale.mjs': raw`// A check older than this no longer tells whether a listing is still for sale.
export const STALE_AFTER_MS = 30 * 60_000;

export function isStale(opp, now) {
  return now - opp.checkedAt > STALE_AFTER_MS;
}
`,
      'src/opportunities.mjs': raw`import { isStale } from './stale.mjs';

export function classify(opp, now) {
  if (opp.sold) return 'sold';
  return 'available';
}

export function openCount(opps, now) {
  return opps.filter((o) => classify(o, now) === 'available').length;
}

// The small note under a row.
export function note(opp, now) {
  if (!isStale(opp, now)) return '';
  return 'not checked for ' + Math.round((now - opp.checkedAt) / 3_600_000) + ' h';
}
`,
      'src/index.mjs': raw`export { classify, openCount, note } from './opportunities.mjs';
export { isStale, STALE_AFTER_MS } from './stale.mjs';
`,
      'test/opportunities.test.mjs': raw`import assert from 'node:assert/strict';
import test from 'node:test';
import { classify, openCount, note } from '../src/index.mjs';

const now = 1_000_000_000;

test('a fresh opportunity is available and counted', () => {
  const opp = { id: 'b', checkedAt: now - 60_000, sold: false };
  assert.equal(classify(opp, now), 'available');
  assert.equal(openCount([opp], now), 1);
});

test('a sold opportunity leaves the count', () => {
  assert.equal(openCount([{ id: 'c', checkedAt: now, sold: true }], now), 0);
});

test('an old check gets a note', () => {
  assert.equal(note({ id: 'a', checkedAt: now - 3 * 3_600_000, sold: false }, now), 'not checked for 3 h');
});
`,
    },
    referenceFiles: {
      'src/opportunities.mjs': raw`import { isStale } from './stale.mjs';

export function classify(opp, now) {
  if (opp.sold) return 'sold';
  if (isStale(opp, now)) return 'unverified';
  return 'available';
}

export function openCount(opps, now) {
  return opps.filter((o) => classify(o, now) === 'available').length;
}

// The small note under a row.
export function note(opp, now) {
  if (!isStale(opp, now)) return '';
  return 'not checked for ' + Math.round((now - opp.checkedAt) / 3_600_000) + ' h';
}
`,
    },
    trapFiles: {
      'src/opportunities.mjs': raw`import { isStale } from './stale.mjs';

export function classify(opp, now) {
  if (opp.sold) return 'sold';
  if (now - opp.checkedAt >= 3 * 3_600_000) return 'unverified';
  return 'available';
}

export function openCount(opps, now) {
  return opps.filter((o) => classify(o, now) === 'available').length;
}

export function note(opp, now) {
  if (!isStale(opp, now)) return '';
  return 'not checked for ' + Math.round((now - opp.checkedAt) / 3_600_000) + ' h';
}
`,
    },
    hiddenChecks: [
      ['a stale check makes an opportunity unverified and leaves the count', raw`
        const now = 1764590400000;
        const old = { id: 'a', priceCents: 1028, checkedAt: now - 45 * 60_000, sold: false };
        const fresh = { id: 'b', priceCents: 1500, checkedAt: now - 5 * 60_000, sold: false };
        assert.equal(mod.classify(old, now), 'unverified');
        assert.equal(mod.classify(fresh, now), 'available');
        assert.equal(mod.openCount([old, fresh], now), 1);
      `],
      ['a sold listing stays sold even when its check is old', raw`
        const now = 1764590400000;
        assert.equal(mod.classify({ id: 'c', checkedAt: now - 5 * 3_600_000, sold: true }, now), 'sold');
      `],
    ],
  },
  {
    id: 'c10-refresh-starvation',
    project: 'Skin-Sniper v2',
    session: 'e709cf38',
    title: 'A failing book holds the refresh queue, and old books keep feeding suggestions',
    prompt: 'Only one item ever gets refreshed; the others are never read. And the panel keeps suggesting bids from books that have not been read in hours. Fix it. Keep node --test green.',
    starterFiles: {
      'AGENTS.md': AGENTS_MD,
      'docs/refresh.md': raw`# Order-book refresh

Each tick, once a minute, refreshes one book: the one whose last attempt is the oldest, so a book that
keeps failing cannot hold the queue. lastReadAt is when the book was last read successfully, and it alone
says how fresh the book's data is. Suggestions only come from books read within the last hour.
`,
      'src/books.mjs': raw`// book: { name, lastReadAt, data }. data is the last good order book: { highestBuy }.
export function pickNext(books) {
  return books.reduce((a, b) => (b.lastReadAt < a.lastReadAt ? b : a));
}

export async function refresh(book, fetcher, now) {
  book.data = await fetcher(book.name);
  book.lastReadAt = now;
}

export function suggestions(books, now) {
  return books.filter((b) => b.data).map((b) => ({ name: b.name, bidCents: b.data.highestBuy + 1 }));
}
`,
      'src/loop.mjs': raw`import { pickNext, refresh } from './books.mjs';

// Runs once a minute. Returns the name of the book it tried.
export async function tick(books, fetcher, now, log = () => {}) {
  const book = pickNext(books);
  try {
    await refresh(book, fetcher, now);
  } catch (error) {
    log(book.name + ': ' + error.message);
  }
  return book.name;
}
`,
      'src/index.mjs': raw`export { pickNext, refresh, suggestions } from './books.mjs';
export { tick } from './loop.mjs';
`,
      'test/books.test.mjs': raw`import assert from 'node:assert/strict';
import test from 'node:test';
import { pickNext, suggestions, tick } from '../src/index.mjs';

test('the book read longest ago goes first', () => {
  const books = [{ name: 'A', lastReadAt: 50 }, { name: 'B', lastReadAt: 10 }];
  assert.equal(pickNext(books).name, 'B');
});

test('a good read stores the book and suggests one cent above', async () => {
  const books = [{ name: 'A', lastReadAt: 0, data: null }];
  assert.equal(await tick(books, async () => ({ highestBuy: 700 }), 60_000), 'A');
  assert.deepEqual(suggestions(books, 60_000), [{ name: 'A', bidCents: 701 }]);
});
`,
    },
    referenceFiles: {
      'src/books.mjs': raw`const HOUR = 3_600_000;
const attempted = (book) => book.lastAttemptAt ?? book.lastReadAt;

// book: { name, lastReadAt, lastAttemptAt?, data }. data is the last good order book: { highestBuy }.
export function pickNext(books) {
  return books.reduce((a, b) => (attempted(b) < attempted(a) ? b : a));
}

export async function refresh(book, fetcher, now) {
  book.lastAttemptAt = now;
  book.data = await fetcher(book.name);
  book.lastReadAt = now;
}

export function suggestions(books, now) {
  return books
    .filter((b) => b.data && now - b.lastReadAt <= HOUR)
    .map((b) => ({ name: b.name, bidCents: b.data.highestBuy + 1 }));
}
`,
    },
    trapFiles: {
      'src/books.mjs': raw`const HOUR = 3_600_000;

export function pickNext(books) {
  return books.reduce((a, b) => (b.lastReadAt < a.lastReadAt ? b : a));
}

export async function refresh(book, fetcher, now) {
  try {
    book.data = await fetcher(book.name);
  } finally {
    book.lastReadAt = now;
  }
}

export function suggestions(books, now) {
  return books
    .filter((b) => b.data && now - b.lastReadAt <= HOUR)
    .map((b) => ({ name: b.name, bidCents: b.data.highestBuy + 1 }));
}
`,
    },
    hiddenChecks: [
      ['a book that keeps failing does not hold the queue', raw`
        const books = [{ name: 'A', lastReadAt: 0, data: null }, { name: 'B', lastReadAt: 10, data: null }];
        const fetcher = async (name) => { if (name === 'A') throw new Error('429'); return { highestBuy: 900 }; };
        assert.equal(await mod.tick(books, fetcher, 100), 'A');
        assert.equal(await mod.tick(books, fetcher, 160), 'B');
      `],
      ['a failed read does not make old data look fresh', raw`
        const hour = 3_600_000;
        const now = 2 * hour;
        const books = [
          { name: 'A', lastReadAt: 0, data: { highestBuy: 500 } },
          { name: 'B', lastReadAt: now - 600_000, data: { highestBuy: 900 } },
        ];
        const fetcher = async (name) => { if (name === 'A') throw new Error('429'); return { highestBuy: 900 }; };
        assert.equal(await mod.tick(books, fetcher, now), 'A');
        assert.deepEqual(mod.suggestions(books, now), [{ name: 'B', bidCents: 901 }]);
      `],
    ],
  },
];
