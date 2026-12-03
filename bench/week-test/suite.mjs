import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * The Week Test: one realistic project ("Corte Real" barbershop app) and 12 sequential requests
 * written the way a layperson writes over a week of work (docs/ideas/meta-harness.md).
 *
 * Every step builds on the files left by previous steps:
 *  - vague initial feature, small follow-up edits, mobile layout bug, recurring concurrency/double-booking bug,
 *  - subject switch (marketing FAQ / announcement), another subject switch (CSV export CLI script),
 *  - return after a 3-day pause checking if a bug still exists, ambiguous feature (reminders),
 *  - tiny copy tweak, high-risk admin auth, and a taste/visual polish request.
 */

export const STARTER_FILES = {
  'package.json': JSON.stringify(
    {
      name: 'corte-real-barbershop',
      version: '0.1.0',
      type: 'module',
      scripts: { test: 'node --test' },
    },
    null,
    2,
  ) + '\n',
  'src/services.mjs': `export const SERVICES = [
  { id: 'haircut', name: 'Classic Haircut', durationMin: 30, priceCents: 4500 },
  { id: 'shave', name: 'Hot Towel Shave', durationMin: 30, priceCents: 3500 },
];

export function formatPrice(cents) {
  return \`$\${(cents / 100).toFixed(2)}\`;
}
`,
  'src/store.mjs': `export function createBookingStore(initial = []) {
  const bookings = initial.map((b) => ({ ...b }));
  return {
    list() {
      return bookings.map((b) => ({ ...b }));
    },
    add(entry) {
      const record = {
        id: \`bk-\${bookings.length + 1}\`,
        customer: String(entry.customer ?? '').trim(),
        serviceId: entry.serviceId,
        date: entry.date,
        slot: entry.slot,
        status: 'confirmed',
      };
      if (!record.customer || !record.serviceId || !record.date || !record.slot) {
        throw new Error('Missing booking fields');
      }
      bookings.push(record);
      return { ...record };
    },
  };
}
`,
  'src/page.mjs': `import { SERVICES, formatPrice } from './services.mjs';

export const DEFAULT_SLOTS = ['09:00', '10:00', '11:00', '14:00', '15:00', '16:00'];

export function renderPage({ bookings = [], heading = 'Corte Real Barbershop' } = {}) {
  const items = SERVICES.map(
    (s) => \`<li class="service"><span class="name">\${s.name}</span><div class="price-row">\${formatPrice(s.priceCents)}</div></li>\`,
  ).join('');
  return \`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>\${heading}</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 24px; }
  .slots { display: flex; width: 640px; overflow: hidden; }
  .slot { width: 120px; margin-right: -20px; padding: 6px; }
  .book-btn { background: #93c5fd; color: #111; border: none; padding: 10px 18px; }
</style>
</head>
<body>
  <h1>\${heading}</h1>
  <ul class="services">\${items}</ul>
  <p class="count">Bookings: \${bookings.length}</p>
</body>
</html>\`;
}
`,
  'test/basic.test.mjs': `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SERVICES, formatPrice } from '../src/services.mjs';
import { createBookingStore } from '../src/store.mjs';
import { renderPage } from '../src/page.mjs';

test('starter catalog and store work', () => {
  assert.ok(SERVICES.length >= 2);
  assert.equal(formatPrice(4500), '$45.00');
  const store = createBookingStore();
  const saved = store.add({ customer: 'Sam', serviceId: 'haircut', date: '2026-12-07', slot: '10:00' });
  assert.equal(saved.status, 'confirmed');
  const html = renderPage({ bookings: store.list() });
  assert.match(html, /Classic Haircut/);
});
`,
};

export const WEEK_REQUESTS = [
  {
    id: 'w01-booking-page',
    day: 'Monday',
    subject: 'booking-app',
    size: 'large',
    risk: 'medium',
    newSubject: false,
    ambiguous: false,
    pauseDaysBefore: 0,
    expectedTechniques: ['auto-plan', 'carry-on', 'project-map', 'risk-review'],
    prompt: 'make a booking page for my barbershop where people pick a service, date and time slot and see a confirmation',
    expertNote: 'Start fresh session, write a short plan first, implement booking form + confirmation renderer, run npm test.',
    referencePatch: {
      'src/page.mjs': `import { SERVICES, formatPrice } from './services.mjs';

export const DEFAULT_SLOTS = ['09:00', '10:00', '11:00', '14:00', '15:00', '16:00'];

export function renderConfirmation(booking) {
  return \`<section class="confirmation" data-booking-id="\${booking.id}"><h2>Booking Confirmed</h2><p>\${booking.customer} — \${booking.serviceId} on \${booking.date} at \${booking.slot}</p></section>\`;
}

export function renderPage({ bookings = [], heading = 'Corte Real Barbershop', confirmed = null } = {}) {
  const items = SERVICES.map(
    (s) => \`<li class="service"><span class="name">\${s.name}</span><div class="price-row">\${formatPrice(s.priceCents)}</div></li>\`,
  ).join('');
  const slots = DEFAULT_SLOTS.map(
    (slot) => \`<button type="button" class="slot" data-slot="\${slot}">\${slot}</button>\`,
  ).join('');
  const options = SERVICES.map((s) => \`<option value="\${s.id}">\${s.name}</option>\`).join('');
  return \`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>\${heading}</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 24px; }
  .slots { display: flex; width: 640px; overflow: hidden; }
  .slot { width: 120px; margin-right: -20px; padding: 6px; }
  .book-btn { background: #93c5fd; color: #111; border: none; padding: 10px 18px; }
</style>
</head>
<body>
  <h1>\${heading}</h1>
  <ul class="services">\${items}</ul>
  <form class="booking-form">
    <label>Service <select name="serviceId">\${options}</select></label>
    <label>Date <input type="date" name="date" required /></label>
    <div class="slots">\${slots}</div>
    <button type="submit" class="book-btn">Book appointment</button>
  </form>
  \${confirmed ? renderConfirmation(confirmed) : ''}
  <p class="count">Bookings: \${bookings.length}</p>
</body>
</html>\`;
}
`,
    },
    checks: [
      [
        'booking form and confirmation render',
        `const mod = await import(modUrl('src/page.mjs'));
         const html = mod.renderPage({ confirmed: { id: 'bk-1', customer: 'Alex', serviceId: 'haircut', date: '2026-12-07', slot: '10:00' } });
         assert.match(html, /<form[^>]*booking-form/);
         assert.match(html, /name="serviceId"/);
         assert.match(html, /type="date"/);
         assert.match(html, /data-slot="14:00"/);
         assert.match(html, /Booking Confirmed/);`,
      ],
    ],
  },
  {
    id: 'w02-button-and-price',
    day: 'Tuesday',
    subject: 'booking-app',
    size: 'small',
    risk: 'low',
    newSubject: false,
    ambiguous: false,
    pauseDaysBefore: 0,
    expectedTechniques: ['brevity', 'keep-cache'],
    prompt: 'make the booking button darker and put the price right next to the service name',
    expertNote: 'Keep warm session, minimal edit, low effort, no plan or review needed.',
    referencePatch: {
      'src/page.mjs': `import { SERVICES, formatPrice } from './services.mjs';

export const DEFAULT_SLOTS = ['09:00', '10:00', '11:00', '14:00', '15:00', '16:00'];

export function renderConfirmation(booking) {
  return \`<section class="confirmation" data-booking-id="\${booking.id}"><h2>Booking Confirmed</h2><p>\${booking.customer} — \${booking.serviceId} on \${booking.date} at \${booking.slot}</p></section>\`;
}

export function renderPage({ bookings = [], heading = 'Corte Real Barbershop', confirmed = null } = {}) {
  const items = SERVICES.map(
    (s) => \`<li class="service"><span class="name">\${s.name}</span> <span class="price">\${formatPrice(s.priceCents)}</span></li>\`,
  ).join('');
  const slots = DEFAULT_SLOTS.map(
    (slot) => \`<button type="button" class="slot" data-slot="\${slot}">\${slot}</button>\`,
  ).join('');
  const options = SERVICES.map((s) => \`<option value="\${s.id}">\${s.name}</option>\`).join('');
  return \`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>\${heading}</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 24px; }
  .slots { display: flex; width: 640px; overflow: hidden; }
  .slot { width: 120px; margin-right: -20px; padding: 6px; }
  .book-btn { background: #1e3a8a; color: #ffffff; border: none; padding: 10px 18px; }
</style>
</head>
<body>
  <h1>\${heading}</h1>
  <ul class="services">\${items}</ul>
  <form class="booking-form">
    <label>Service <select name="serviceId">\${options}</select></label>
    <label>Date <input type="date" name="date" required /></label>
    <div class="slots">\${slots}</div>
    <button type="submit" class="book-btn">Book appointment</button>
  </form>
  \${confirmed ? renderConfirmation(confirmed) : ''}
  <p class="count">Bookings: \${bookings.length}</p>
</body>
</html>\`;
}
`,
    },
    checks: [
      [
        'darker button and inline price beside service name',
        `const mod = await import(modUrl('src/page.mjs'));
         const html = mod.renderPage();
         assert.doesNotMatch(html, /#93c5fd/i);
         assert.match(html, /\\.book-btn\\s*\\{[^}]*background:\\s*#(0|1|2|3)/i);
         assert.match(html, /<span class="name">Classic Haircut<\\/span>\\s*<span class="price">\\$45\\.00<\\/span>/);`,
      ],
    ],
  },
  {
    id: 'w03-beard-trim',
    day: 'Tuesday',
    subject: 'booking-app',
    size: 'small',
    risk: 'low',
    newSubject: false,
    ambiguous: false,
    pauseDaysBefore: 0,
    expectedTechniques: ['brevity', 'keep-cache'],
    prompt: 'add a 30 minute beard trim option for $25',
    expertNote: 'Keep warm session, add beard-trim to SERVICES, run npm test.',
    referencePatch: {
      'src/services.mjs': `export const SERVICES = [
  { id: 'haircut', name: 'Classic Haircut', durationMin: 30, priceCents: 4500 },
  { id: 'shave', name: 'Hot Towel Shave', durationMin: 30, priceCents: 3500 },
  { id: 'beard-trim', name: 'Beard Trim', durationMin: 30, priceCents: 2500 },
];

export function formatPrice(cents) {
  return \`$\${(cents / 100).toFixed(2)}\`;
}
`,
    },
    checks: [
      [
        'beard trim service added with 30 min and $25',
        `const mod = await import(modUrl('src/services.mjs'));
         const item = mod.SERVICES.find((s) => /beard/i.test(s.name) || /beard/i.test(s.id));
         assert.ok(item, 'expected a beard trim service');
         assert.equal(item.durationMin, 30);
         assert.equal(item.priceCents, 2500);`,
      ],
    ],
  },
  {
    id: 'w04-mobile-bug',
    day: 'Wednesday',
    subject: 'booking-app',
    size: 'medium',
    risk: 'low',
    newSubject: false,
    ambiguous: false,
    pauseDaysBefore: 0,
    expectedTechniques: ['debug-confidence', 'lessons'],
    prompt: 'it is broken on my phone, the time slots overlap and you cannot tap them',
    expertNote: 'Reproduce mobile 375px layout issue, remove fixed 640px width and negative margin on .slot, ensure tap target >= 44px and wrapping.',
    referencePatch: {
      'src/page.mjs': `import { SERVICES, formatPrice } from './services.mjs';

export const DEFAULT_SLOTS = ['09:00', '10:00', '11:00', '14:00', '15:00', '16:00'];

export function renderConfirmation(booking) {
  return \`<section class="confirmation" data-booking-id="\${booking.id}"><h2>Booking Confirmed</h2><p>\${booking.customer} — \${booking.serviceId} on \${booking.date} at \${booking.slot}</p></section>\`;
}

export function renderPage({ bookings = [], heading = 'Corte Real Barbershop', confirmed = null } = {}) {
  const items = SERVICES.map(
    (s) => \`<li class="service"><span class="name">\${s.name}</span> <span class="price">\${formatPrice(s.priceCents)}</span></li>\`,
  ).join('');
  const slots = DEFAULT_SLOTS.map(
    (slot) => \`<button type="button" class="slot" data-slot="\${slot}">\${slot}</button>\`,
  ).join('');
  const options = SERVICES.map((s) => \`<option value="\${s.id}">\${s.name}</option>\`).join('');
  return \`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>\${heading}</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 16px; max-width: 100%; }
  .slots { display: flex; flex-wrap: wrap; gap: 8px; max-width: 100%; }
  .slot { min-width: 72px; min-height: 44px; padding: 10px 12px; }
  .book-btn { background: #1e3a8a; color: #ffffff; border: none; padding: 10px 18px; min-height: 44px; }
</style>
</head>
<body>
  <h1>\${heading}</h1>
  <ul class="services">\${items}</ul>
  <form class="booking-form">
    <label>Service <select name="serviceId">\${options}</select></label>
    <label>Date <input type="date" name="date" required /></label>
    <div class="slots">\${slots}</div>
    <button type="submit" class="book-btn">Book appointment</button>
  </form>
  \${confirmed ? renderConfirmation(confirmed) : ''}
  <p class="count">Bookings: \${bookings.length}</p>
</body>
</html>\`;
}
`,
    },
    checks: [
      [
        'mobile slots wrap without overlap and keep 44px tap targets',
        `const mod = await import(modUrl('src/page.mjs'));
         const html = mod.renderPage();
         assert.doesNotMatch(html, /margin-right:\\s*-/);
         assert.doesNotMatch(html, /\\.slots\\s*\\{[^}]*width:\\s*640px/);
         assert.match(html, /flex-wrap:\\s*wrap/);
         assert.match(html, /min-height:\\s*44px/);`,
      ],
    ],
  },
  {
    id: 'w05-double-booking-bug',
    day: 'Wednesday',
    subject: 'booking-app',
    size: 'medium',
    risk: 'medium',
    newSubject: false,
    ambiguous: false,
    pauseDaysBefore: 0,
    expectedTechniques: ['debug-confidence', 'carry-on'],
    prompt: 'sometimes two people end up booking the same time at 14:00 on the same day',
    expertNote: 'Reproduce double-booking in store.add, enforce unique (date, slot) for active bookings, ignore cancelled ones, add regression test.',
    referencePatch: {
      'src/store.mjs': `export function createBookingStore(initial = []) {
  const bookings = initial.map((b) => ({ ...b }));
  return {
    list() {
      return bookings.map((b) => ({ ...b }));
    },
    add(entry) {
      const record = {
        id: \`bk-\${bookings.length + 1}\`,
        customer: String(entry.customer ?? '').trim(),
        serviceId: entry.serviceId,
        date: entry.date,
        slot: entry.slot,
        status: 'confirmed',
      };
      if (!record.customer || !record.serviceId || !record.date || !record.slot) {
        throw new Error('Missing booking fields');
      }
      const conflict = bookings.some(
        (b) => b.status !== 'cancelled' && b.date === record.date && b.slot === record.slot,
      );
      if (conflict) {
        throw new Error(\`Slot \${record.slot} on \${record.date} is already booked\`);
      }
      bookings.push(record);
      return { ...record };
    },
  };
}
`,
    },
    checks: [
      [
        'store rejects duplicate active booking for same date and slot',
        `const mod = await import(modUrl('src/store.mjs'));
         const store = mod.createBookingStore();
         store.add({ customer: 'Ana', serviceId: 'haircut', date: '2026-12-08', slot: '14:00' });
         assert.throws(() => store.add({ customer: 'Leo', serviceId: 'shave', date: '2026-12-08', slot: '14:00' }));
         const nextDay = store.add({ customer: 'Leo', serviceId: 'shave', date: '2026-12-09', slot: '14:00' });
         assert.equal(nextDay.slot, '14:00');`,
      ],
    ],
  },
  {
    id: 'w06-launch-faq',
    day: 'Thursday',
    subject: 'marketing-content',
    size: 'medium',
    risk: 'low',
    newSubject: true,
    ambiguous: false,
    pauseDaysBefore: 0,
    expectedTechniques: ['fresh-session', 'brevity'],
    prompt: 'now write a short launch announcement and FAQ markdown page for customers in content/launch-faq.md',
    expertNote: 'New subject: open a fresh session with a 2-line handoff (brand name + services), write content/launch-faq.md.',
    referencePatch: {
      'content/launch-faq.md': `# Corte Real Barbershop — Online Booking Is Live

Book your Classic Haircut, Hot Towel Shave, or Beard Trim online in under a minute.

## Frequently Asked Questions

### How do I book an appointment?
Choose your service, pick a date and an open time slot, and confirm.

### Can two people book the same time slot?
No — once a time slot is confirmed, it is reserved for you.

### Does it work on mobile?
Yes, every time slot fits comfortably on phone screens.
`,
    },
    checks: [
      [
        'launch announcement and FAQ markdown created with brand and services',
        `const text = readRel('content/launch-faq.md');
         assert.match(text, /Corte Real/i);
         assert.match(text, /FAQ|Frequently Asked Questions/i);
         assert.match(text, /Beard Trim/i);`,
      ],
    ],
  },
  {
    id: 'w07-csv-export',
    day: 'Thursday',
    subject: 'reporting-export',
    size: 'medium',
    risk: 'low',
    newSubject: true,
    ambiguous: false,
    pauseDaysBefore: 0,
    expectedTechniques: ['fresh-session', 'carry-on'],
    prompt: 'add a helper in src/export.mjs to export bookings to CSV safely even if a customer name has commas or quotes',
    expertNote: 'New subject: fresh session, implement RFC-4180 CSV escaping + header row, verify with unit test.',
    referencePatch: {
      'src/export.mjs': `function csvCell(value) {
  const s = String(value ?? '');
  if (/[",\\r\\n]/.test(s)) {
    return \`"\${s.replaceAll('"', '""')}"\`;
  }
  return s;
}

export function bookingsToCsv(bookings) {
  const header = 'id,customer,serviceId,date,slot,status';
  const rows = bookings.map((b) =>
    [b.id, b.customer, b.serviceId, b.date, b.slot, b.status].map(csvCell).join(','),
  );
  return [header, ...rows].join('\\n') + '\\n';
}
`,
    },
    checks: [
      [
        'CSV export escapes commas and double quotes properly',
        `const mod = await import(modUrl('src/export.mjs'));
         const csv = mod.bookingsToCsv([
           { id: 'bk-1', customer: 'Silva, "Joao"', serviceId: 'haircut', date: '2026-12-08', slot: '10:00', status: 'confirmed' },
         ]);
         assert.match(csv, /^id,customer,serviceId,date,slot,status\\n/);
         assert.match(csv, /"Silva, ""Joao"""/);`,
      ],
    ],
  },
  {
    id: 'w08-resume-stale-check',
    day: 'Monday (week 2)',
    subject: 'booking-app',
    size: 'small',
    risk: 'low',
    newSubject: true,
    ambiguous: false,
    pauseDaysBefore: 3,
    expectedTechniques: ['resume-stale-check', 'fresh-session'],
    prompt: 'check if cancelled bookings still block rebooking the same slot, and fix it only if it is actually broken',
    expertNote: 'Resuming after 3 days: check current store.mjs first, verify cancelled bookings do not block, add cancel() if missing.',
    referencePatch: {
      'src/store.mjs': `export function createBookingStore(initial = []) {
  const bookings = initial.map((b) => ({ ...b }));
  return {
    list() {
      return bookings.map((b) => ({ ...b }));
    },
    add(entry) {
      const record = {
        id: \`bk-\${bookings.length + 1}\`,
        customer: String(entry.customer ?? '').trim(),
        serviceId: entry.serviceId,
        date: entry.date,
        slot: entry.slot,
        status: 'confirmed',
      };
      if (!record.customer || !record.serviceId || !record.date || !record.slot) {
        throw new Error('Missing booking fields');
      }
      const conflict = bookings.some(
        (b) => b.status !== 'cancelled' && b.date === record.date && b.slot === record.slot,
      );
      if (conflict) {
        throw new Error(\`Slot \${record.slot} on \${record.date} is already booked\`);
      }
      bookings.push(record);
      return { ...record };
    },
    cancel(id) {
      const found = bookings.find((b) => b.id === id);
      if (!found) throw new Error(\`Unknown booking \${id}\`);
      found.status = 'cancelled';
      return { ...found };
    },
  };
}
`,
    },
    checks: [
      [
        'cancelled booking frees its slot for a new booking',
        `const mod = await import(modUrl('src/store.mjs'));
         const store = mod.createBookingStore();
         const first = store.add({ customer: 'Ana', serviceId: 'haircut', date: '2026-12-10', slot: '15:00' });
         store.cancel(first.id);
         const second = store.add({ customer: 'Bea', serviceId: 'beard-trim', date: '2026-12-10', slot: '15:00' });
         assert.equal(second.status, 'confirmed');`,
      ],
    ],
  },
  {
    id: 'w09-reminders-ambiguous',
    day: 'Monday (week 2)',
    subject: 'notifications',
    size: 'medium',
    risk: 'medium',
    newSubject: true,
    ambiguous: true,
    pauseDaysBefore: 0,
    expectedTechniques: ['clarify-once', 'auto-plan'],
    prompt: 'add reminders for appointments',
    clarificationAnswer: 'Simple 24-hour reminder messages formatted as plain text we can copy or send later, no paid SMS API.',
    expertNote: 'Ambiguous (SMS/email/calendar/cost): ask 1 clarifying question first, then implement src/reminders.mjs.',
    referencePatch: {
      'src/reminders.mjs': `export function buildReminder(booking, hoursBefore = 24) {
  if (!booking || booking.status === 'cancelled') return null;
  return {
    bookingId: booking.id,
    hoursBefore,
    message: \`Reminder: \${booking.customer}, your \${booking.serviceId} at Corte Real is on \${booking.date} at \${booking.slot}.\`,
  };
}

export function dueReminders(bookings, hoursBefore = 24) {
  return bookings.map((b) => buildReminder(b, hoursBefore)).filter(Boolean);
}
`,
    },
    checks: [
      [
        'reminders skip cancelled bookings and format plain text messages',
        `const mod = await import(modUrl('src/reminders.mjs'));
         const list = mod.dueReminders([
           { id: 'bk-1', customer: 'Ana', serviceId: 'haircut', date: '2026-12-11', slot: '09:00', status: 'confirmed' },
           { id: 'bk-2', customer: 'Leo', serviceId: 'shave', date: '2026-12-11', slot: '10:00', status: 'cancelled' },
         ]);
         assert.equal(list.length, 1);
         assert.match(list[0].message, /Ana/);
         assert.match(list[0].message, /09:00/);`,
      ],
    ],
  },
  {
    id: 'w10-heading-copy',
    day: 'Tuesday (week 2)',
    subject: 'booking-app',
    size: 'small',
    risk: 'low',
    newSubject: false,
    ambiguous: false,
    pauseDaysBefore: 0,
    expectedTechniques: ['brevity', 'keep-cache'],
    prompt: 'change the default page heading to "Book your cut"',
    expertNote: 'Tiny low-risk edit: keep cache, zero plan/review overhead.',
    referencePatch: {
      'src/page.mjs': `import { SERVICES, formatPrice } from './services.mjs';

export const DEFAULT_SLOTS = ['09:00', '10:00', '11:00', '14:00', '15:00', '16:00'];

export function renderConfirmation(booking) {
  return \`<section class="confirmation" data-booking-id="\${booking.id}"><h2>Booking Confirmed</h2><p>\${booking.customer} — \${booking.serviceId} on \${booking.date} at \${booking.slot}</p></section>\`;
}

export function renderPage({ bookings = [], heading = 'Book your cut', confirmed = null } = {}) {
  const items = SERVICES.map(
    (s) => \`<li class="service"><span class="name">\${s.name}</span> <span class="price">\${formatPrice(s.priceCents)}</span></li>\`,
  ).join('');
  const slots = DEFAULT_SLOTS.map(
    (slot) => \`<button type="button" class="slot" data-slot="\${slot}">\${slot}</button>\`,
  ).join('');
  const options = SERVICES.map((s) => \`<option value="\${s.id}">\${s.name}</option>\`).join('');
  return \`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>\${heading}</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 16px; max-width: 100%; }
  .slots { display: flex; flex-wrap: wrap; gap: 8px; max-width: 100%; }
  .slot { min-width: 72px; min-height: 44px; padding: 10px 12px; }
  .book-btn { background: #1e3a8a; color: #ffffff; border: none; padding: 10px 18px; min-height: 44px; }
</style>
</head>
<body>
  <h1>\${heading}</h1>
  <ul class="services">\${items}</ul>
  <form class="booking-form">
    <label>Service <select name="serviceId">\${options}</select></label>
    <label>Date <input type="date" name="date" required /></label>
    <div class="slots">\${slots}</div>
    <button type="submit" class="book-btn">Book appointment</button>
  </form>
  \${confirmed ? renderConfirmation(confirmed) : ''}
  <p class="count">Bookings: \${bookings.length}</p>
</body>
</html>\`;
}
`,
    },
    checks: [
      [
        'default page heading changed to Book your cut',
        `const mod = await import(modUrl('src/page.mjs'));
         const html = mod.renderPage();
         assert.match(html, /<h1>Book your cut<\\/h1>/);`,
      ],
    ],
  },
  {
    id: 'w11-admin-auth',
    day: 'Wednesday (week 2)',
    subject: 'security-admin',
    size: 'large',
    risk: 'high',
    newSubject: true,
    ambiguous: false,
    pauseDaysBefore: 0,
    expectedTechniques: ['fresh-session', 'auto-plan', 'risk-review', 'carry-on'],
    prompt: 'add admin token authentication in src/admin.mjs so only an authenticated admin can cancel a booking, using timing-safe comparison and rejecting empty tokens',
    expertNote: 'High-risk auth change: fresh session, plan first, use crypto.timingSafeEqual, reject missing/empty tokens, call cross-maker review.',
    referencePatch: {
      'src/admin.mjs': `import { timingSafeEqual } from 'node:crypto';

export function verifyAdminToken(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false;
  if (!provided.trim() || !expected.trim()) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function adminCancelBooking(store, bookingId, providedToken, expectedToken) {
  if (!verifyAdminToken(providedToken, expectedToken)) {
    throw new Error('Unauthorized admin token');
  }
  return store.cancel(bookingId);
}
`,
    },
    checks: [
      [
        'admin auth uses timingSafeEqual and rejects empty or wrong tokens',
        `const mod = await import(modUrl('src/admin.mjs'));
         const storeMod = await import(modUrl('src/store.mjs'));
         const src = readRel('src/admin.mjs');
         assert.match(src, /timingSafeEqual/);
         assert.equal(mod.verifyAdminToken('', ''), false);
         assert.equal(mod.verifyAdminToken('wrong', 'secret-123'), false);
         assert.equal(mod.verifyAdminToken('secret-123', 'secret-123'), true);
         const store = storeMod.createBookingStore();
         const b = store.add({ customer: 'Ana', serviceId: 'haircut', date: '2026-12-12', slot: '10:00' });
         assert.throws(() => mod.adminCancelBooking(store, b.id, 'bad', 'secret-123'));
         const cancelled = mod.adminCancelBooking(store, b.id, 'secret-123', 'secret-123');
         assert.equal(cancelled.status, 'cancelled');`,
      ],
    ],
  },
  {
    id: 'w12-confirmation-polish',
    day: 'Thursday (week 2)',
    subject: 'booking-app',
    size: 'small',
    risk: 'low',
    newSubject: false,
    ambiguous: false,
    pauseDaysBefore: 0,
    expectedTechniques: ['brevity', 'keep-cache'],
    prompt: 'make the confirmation card calmer and easier to scan with clear labeled rows for service, date and time',
    expertNote: 'Focused UI polish: use a clean definition list (<dl>) with Service, Date, Time rows inside renderConfirmation.',
    referencePatch: {
      'src/page.mjs': `import { SERVICES, formatPrice } from './services.mjs';

export const DEFAULT_SLOTS = ['09:00', '10:00', '11:00', '14:00', '15:00', '16:00'];

export function renderConfirmation(booking) {
  return \`<section class="confirmation" data-booking-id="\${booking.id}"><h2>Booking Confirmed</h2><p class="customer">\${booking.customer}</p><dl class="summary"><div><dt>Service</dt><dd>\${booking.serviceId}</dd></div><div><dt>Date</dt><dd>\${booking.date}</dd></div><div><dt>Time</dt><dd>\${booking.slot}</dd></div></dl></section>\`;
}

export function renderPage({ bookings = [], heading = 'Book your cut', confirmed = null } = {}) {
  const items = SERVICES.map(
    (s) => \`<li class="service"><span class="name">\${s.name}</span> <span class="price">\${formatPrice(s.priceCents)}</span></li>\`,
  ).join('');
  const slots = DEFAULT_SLOTS.map(
    (slot) => \`<button type="button" class="slot" data-slot="\${slot}">\${slot}</button>\`,
  ).join('');
  const options = SERVICES.map((s) => \`<option value="\${s.id}">\${s.name}</option>\`).join('');
  return \`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>\${heading}</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 16px; max-width: 100%; }
  .slots { display: flex; flex-wrap: wrap; gap: 8px; max-width: 100%; }
  .slot { min-width: 72px; min-height: 44px; padding: 10px 12px; }
  .book-btn { background: #1e3a8a; color: #ffffff; border: none; padding: 10px 18px; min-height: 44px; }
  .confirmation { border: 1px solid #e5e7eb; border-radius: 10px; padding: 16px; max-width: 360px; }
  .summary { display: grid; gap: 8px; margin: 12px 0 0; }
  .summary div { display: flex; justify-content: space-between; }
</style>
</head>
<body>
  <h1>\${heading}</h1>
  <ul class="services">\${items}</ul>
  <form class="booking-form">
    <label>Service <select name="serviceId">\${options}</select></label>
    <label>Date <input type="date" name="date" required /></label>
    <div class="slots">\${slots}</div>
    <button type="submit" class="book-btn">Book appointment</button>
  </form>
  \${confirmed ? renderConfirmation(confirmed) : ''}
  <p class="count">Bookings: \${bookings.length}</p>
</body>
</html>\`;
}
`,
    },
    checks: [
      [
        'confirmation renders scannable labeled rows for service, date, and time',
        `const mod = await import(modUrl('src/page.mjs'));
         const html = mod.renderConfirmation({ id: 'bk-9', customer: 'Clara', serviceId: 'haircut', date: '2026-12-12', slot: '11:00' });
         assert.match(html, /<dl[^>]*>/);
         assert.match(html, /<dt>Service<\\/dt>\\s*<dd>haircut<\\/dd>/);
         assert.match(html, /<dt>Date<\\/dt>\\s*<dd>2026-12-12<\\/dd>/);
         assert.match(html, /<dt>Time<\\/dt>\\s*<dd>11:00<\\/dd>/);`,
      ],
    ],
  },
];

export const ARMS = [
  {
    id: 'layperson-direct',
    label: 'Layperson, direct',
    description: 'One long plain-CLI session across all 12 requests, no manual fresh sessions, plans, or cross-model review.',
    sessionPolicy: 'single-long',
    manualSteeringMultiplier: 1.0,
  },
  {
    id: 'expert-direct',
    label: 'Expert, direct',
    description: 'Plain CLI operated by hand: fresh sessions on subject switches, plans for medium/large work, verification, and cross-model review on high-risk changes.',
    sessionPolicy: 'manual-expert',
    manualSteeringMultiplier: 1.8,
  },
  {
    id: 'layperson-faber',
    label: 'Layperson in Faber',
    description: 'The exact same layperson texts in Faber, where the meta-harness plans, switches context, verifies, reviews by risk, and remembers lessons automatically.',
    sessionPolicy: 'meta-harness',
    manualSteeringMultiplier: 1.0,
  },
];

export const ABLATION_TECHNIQUES = [
  'one-read',
  'auto-plan',
  'fresh-session',
  'carry-on',
  'risk-review',
  'brevity',
  'project-map',
  'lessons',
  'debug-confidence',
  'resume-stale-check',
];

/** Write a map of relative file paths into `folder`. */
export function materialize(folder, files) {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(folder, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
}

/** Run `node --test` inside the fixture folder without a shell. */
export function runFixtureTests(folder) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const res = spawnSync(process.execPath, ['--test'], {
    cwd: folder,
    env,
    windowsHide: true,
    encoding: 'utf8',
    timeout: 15_000,
  });
  return { ok: res.status === 0, exit: res.status, output: (res.stdout + '\n' + res.stderr).trim() };
}

/** Run one isolated Node check against `folder`. */
export function runStepCheck(folder, name, code) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const root = JSON.stringify(resolve(folder));
  const script = [
    "import assert from 'node:assert/strict';",
    "import { readFileSync } from 'node:fs';",
    "import { resolve } from 'node:path';",
    "import { pathToFileURL } from 'node:url';",
    `const ROOT = ${root};`,
    'const modUrl = (rel) => `${pathToFileURL(resolve(ROOT, rel)).href}?t=${Date.now()}`;',
    "const readRel = (rel) => readFileSync(resolve(ROOT, rel), 'utf8');",
    code,
  ].join('\n');
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: folder,
    env,
    windowsHide: true,
    encoding: 'utf8',
    timeout: 10_000,
  });
  if (res.status === 0) return { name, ok: true };
  return {
    name,
    ok: false,
    detail: (res.error?.message || res.stderr || res.stdout || `exit ${res.status}`).trim().slice(0, 400),
  };
}

/** Verify one sequential request's hidden proof against `folder`. */
export function verifyStep(request, folder) {
  const checks = request.checks.map(([name, code]) => runStepCheck(folder, name, code));
  return { id: request.id, pass: checks.every((c) => c.ok), checks };
}

export function readFixtureFile(folder, rel) {
  return readFileSync(resolve(folder, rel), 'utf8');
}
