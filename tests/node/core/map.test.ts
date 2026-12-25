import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import * as m from '../../../src/core/map.ts';

const base = join(import.meta.dirname, '../../../node_modules/.cache/faber-tests');
const made: string[] = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
function tree(files: [string, string | Buffer][]): string {
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, 'map-'));
  made.push(dir);
  for (const [path, text] of files) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}
const names = (items: m.Item[], kind: m.Kind) => items.filter((i) => i.kind === kind).map((i) => i.name);

test('rust gives its exports, its commands but test-only ones and its stored settings names', async () => {
  const main = 'pub fn run() {}\npub async fn serve() {}\nimpl A {\n    pub fn method() {}\n}\nfn main() {\n    tauri::generate_handler![\n        a::open,\n        #[cfg(feature = "test-hooks")]\n        probe,\n        #[cfg(not(feature = "test-hooks"))]\n        close, quit\n    ];\n}\n';
  const model = '#[derive(Serialize)]\n#[serde(rename_all = "camelCase")]\npub struct Settings {\n    /// A comment.\n    #[serde(default)]\n    pub user_hooks: Option<bool>,\n    pub keep_awake: bool,\n    #[serde(rename = "theme")]\n    pub appearance: String,\n    #[serde(skip)]\n    pub cache: u8,\n}\n';
  const items = await m.scan(tree([['src/main.rs', main.replaceAll('\n', '\r\n')], ['src/model.rs', model], ['target/debug/gen.rs', 'pub fn generated() {}'], ['tests/example.rs', 'pub fn test_helper() {}\n'], ['src/bad.rs', Buffer.from([0x70, 0xff])]]));
  assert.deepEqual(names(items, 'command'), ['open', 'close', 'quit']);
  assert.deepEqual(names(items, 'setting'), ['userHooks', 'keepAwake', 'theme']);
  assert.deepEqual(names(items, 'export'), ['run', 'serve', 'Settings']);
  const open = items.find((i) => i.name === 'open');
  assert.deepEqual([open?.file, open?.line], ['src/main.rs', 8]);
  assert.deepEqual(names(m.extract([['lib.rs', 'x(generate_handler![a, b::c]);\n']]), 'command'), ['a', 'c']);
  const host = 'table! {\n    /// Opens one.\n    Read fn open(h, id: String) -> X {\n        a()\n    }\n    #[cfg(feature = "test-hooks")]\n    Write fn probe(h) -> () {}\n    StartsTurn fn send(h, text: String) -> () {}\n}\nfn after() {}\n';
  assert.deepEqual(names(m.extract([['lib.rs', host]]), 'command'), ['open', 'send']);
});

test("scripts give screens, exports, storage keys and the English locale's texts", async () => {
  const app = "import x from 'y';\nexport function App() {}\nexport default async function main() {}\nexport const KEY = 'app.layout';\nlocalStorage.removeItem('app.choice.' + id);\nlocalStorage.getItem(`app.kept.${id}`);\nsessionStorage.setItem(\"plain\", '1');\nlocalStorage.getItem('app.user:theme');\nconst a = 'app.layout';\nconst b = 'apps.other';\n";
  const en = "export const en = {\n  'composer.send': 'Send',\n  \"notes.1.new\": 'It: new',\n} as const;\n";
  const items = await m.scan(tree([
    ['ui/App.tsx', app], ['ui/locales/en.ts', en], ['ui/locales/pt-BR.ts', "export const pt = {\n  'composer.send': 'Enviar',\n};\n"],
    ['tests/ui/a.check.ts', "localStorage.setItem('app.only.in.a.check', '1');\n"], ['ui/Panel.test.tsx', 'export function T() {}\n'],
    ['node_modules/x/index.js', 'export function dep() {}\n'], ['types.d.ts', 'export type T = 1;\n'],
  ]));
  assert.deepEqual(names(items, 'screen'), ['ui/App.tsx']);
  assert.deepEqual(names(items, 'stored'), ['app.layout', 'app.choice.', 'app.kept.', 'plain', 'app.user:theme']);
  assert.deepEqual(names(items, 'text'), ['composer.send', 'notes.1.new']);
  assert.deepEqual(names(items, 'export'), ['App', 'main', 'KEY', 'en', 'pt']);
  assert.equal(items.find((i) => i.name === 'app.layout')?.line, 4);
});

test('package.json gives its scripts in name order and a hidden folder is never read', async () => {
  const pack = '{\n  "name": "x",\n  "lint": "metadata",\n  "scripts": {\n    "lint" : "oxlint",\n    "build": "vite build",\n    "10": "a",\n    "9": "b"\n  }\n}\n';
  const items = await m.scan(tree([['package.json', pack], ['.git/hooks/a.js', 'export function hook() {}\n'], ['web/package.json', 'not json']]));
  assert.deepEqual(names(items, 'script').toSorted(), ['npm run 10', 'npm run 9', 'npm run build', 'npm run lint']);
  assert.deepEqual(items.map((i) => i.line), [5, 6, 7, 8]);
  assert.deepEqual(names(items, 'export'), []);
  const deep = `${Array(m.MOST_DEPTH + 2).fill('d').join('/')}/a.ts`;
  assert.deepEqual(names(await m.scan(tree([[deep, 'export function lost() {}\n'], ['x/a.ts', 'export function kept() {}\n']])), 'export'), ['kept']);
});

test('the index counts each kind and a lookup lists entries with their place', () => {
  const items = m.extract([
    ['src/main.rs', 'fn main() {\n    generate_handler![open_file, close_file];\n}\npub fn helper() {}\n'],
    ['ui/locales/en.ts', "export const en = {\n  'file.open': 'Open',\n};\n"],
  ]);
  const [ok, index] = m.answer(items, {});
  assert.ok(ok);
  assert.ok(index.includes('- command (2): commands the screen may call, in src/main.rs'), index);
  assert.ok(index.includes('- text (1)') && index.includes('- export (2)') && !index.includes('setting'), index);
  assert.equal(m.answer(items, { kind: 'command', query: 'OPEN' })[1], 'command open_file — src/main.rs:2');
  assert.equal(m.answer(items, { query: 'open' })[1].split('\n').length, 2);
  const [bad, wrong] = m.answer(items, { kind: 'route' });
  assert.ok(!bad && wrong.includes('command, setting'), wrong);
  assert.ok(m.answer(items, { query: 'zzz' })[1].startsWith('Nothing in the map matches'));
  assert.ok(m.answer([], {})[1].startsWith('Faber found nothing'));
});
