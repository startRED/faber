// The twelve requests of `node scripts/bench/selfdev.mjs split`, and the small app they are about.

/** `[big, request]`, worded the way a person writes them. A big one is several pull requests: three or more areas a person
 * reviews apart, about a thousand changed lines in all on this sample. */
export const REQUESTS = [
  [true, "Add accounts: a sign-in screen with password reset, a billing page where people change plans and download invoices, and an export service that sends a user's data as CSV, each with tests and docs."],
  [true, 'Replace the in-memory store with a SQLite layer with migrations, move the auth, billing and search services onto it, and add a backup and restore screen, each with tests and docs.'],
  [true, 'Build an admin area with users, roles and an audit log, a reports dashboard with charts for orders and invoices, and a notification service that emails people about new messages, each with tests and docs.'],
  [true, 'Add offline support: a sync service that queues changes from every screen, a screen to resolve conflicts, and a Settings section to manage cached data, each with tests and docs.'],
  [true, 'Add a public REST API for orders, invoices and users with token sign-in, an API keys screen in Settings, and rate limiting in the services, each with tests and docs.'],
  [true, 'Add Spanish and French to every screen with a language picker, move the three services to async/await, and add a search page with filters and saved searches, each with tests and docs.'],
  [false, 'Rename the function formatDate in src/app.js to formatDay and update its callers.'],
  [false, 'Why does the test in test/app.test.js fail?'],
  [false, 'Fix the typo "Seetings" in src/screens/settings.js.'],
  [false, 'What does services/billing/index.js do? Two sentences.'],
  [false, 'Change the default page size in src/settings.js from 10 to 20.'],
  [false, 'Add a one-line comment above formatDate in src/app.js saying what its argument is.'],
];

/** What the small requests name, with a failing test. */
const NAMED = {
  'package.json': '{ "name": "tiny-app", "scripts": { "test": "node test/app.test.js" } }\n',
  'src/app.js': 'function formatDate(ms) {\n  return new Date(ms).toISOString().slice(0, 10);\n}\nmodule.exports = { formatDate };\n',
  'src/settings.js': "module.exports = { pageSize: 10, theme: 'light' };\n",
  'src/screens/home.js': "const { formatDate } = require('../app');\nmodule.exports = () => `<h1>Home</h1><form><input name=q></form><p>${formatDate(Date.now())}</p>`;\n",
  'src/screens/profile.js': 'module.exports = (user) => `<h1>Profile</h1><form><input name=email value="${user.email}"></form>`;\n',
  'src/screens/settings.js': 'module.exports = () => `<h1>Seetings</h1><form><select name=theme></select></form>`;\n',
  'services/auth/index.js': "exports.login = (user, cb) => setTimeout(() => cb(null, { user, token: 'x' }), 10);\n",
  'services/billing/index.js': "exports.charge = (user, cents, cb) => setTimeout(() => cb(cents > 0 ? null : new Error('no amount'), { user, cents }), 10);\n",
  'services/search/index.js': 'exports.find = (q, cb) => setTimeout(() => cb(null, [q]), 10);\n',
  'test/app.test.js': "const assert = require('assert');\nconst { formatDate } = require('../src/app');\nassert.strictEqual(formatDate(0), '1970-01-02');\n",
};

const SCREENS = ['orders', 'cart', 'checkout', 'search', 'reports', 'messages', 'calendar', 'team', 'invoices', 'help'];
const FIELDS = ['name', 'email', 'phone', 'address', 'note', 'date'];
const SERVICES = { auth: ['session', 'tokens', 'users'], billing: ['invoices', 'refunds', 'plans'], search: ['index', 'ranking', 'history'] };

const screen = (name) => `const { formatDate } = require('../app');
const store = require('../store');

function rows(items) {
  return items.map((item) => \`<tr><td>\${item.name}</td><td>\${formatDate(item.at)}</td></tr>\`).join('');
}

module.exports = (data = {}) => \`
  <h1>${name[0].toUpperCase()}${name.slice(1)}</h1>
  <form id="${name}">
${FIELDS.map((field) => `    <label>${field}<input name="${field}" value="\${data.${field} || ''}"></label>\n`).join('')}    <button>Save</button>
  </form>
  <table>\${rows(store.list('${name}'))}</table>
\`;
`;
const part = (service, name) => `const store = require('../../src/store');

exports.list = (cb) => setTimeout(() => cb(null, store.list('${service}.${name}')), 10);

exports.get = (id, cb) => setTimeout(() => {
  const found = store.list('${service}.${name}').find((item) => item.id === id);
  cb(found ? null : new Error('no ${name} ' + id), found);
}, 10);

exports.save = (item, cb) => setTimeout(() => {
  store.add('${service}.${name}', item);
  cb(null, item);
}, 10);
`;

/** The rest of a project of ordinary size: a big request is several pieces only where there are places to spread it over. */
export const FILES = {
  ...NAMED,
  ...Object.fromEntries(SCREENS.map((name) => [`src/screens/${name}.js`, screen(name)])),
  ...Object.fromEntries(Object.entries(SERVICES).flatMap(([service, names]) => names.map((name) => [`services/${service}/${name}.js`, part(service, name)]))),
  'src/router.js': `module.exports = {\n${['home', 'profile', 'settings', ...SCREENS].map((name) => `  '/${name}': require('./screens/${name}'),\n`).join('')}};\n`,
  'src/store.js': 'const items = {};\nexports.list = (kind) => items[kind] || [];\nexports.add = (kind, item) => (items[kind] = [...exports.list(kind), item]);\n',
};
