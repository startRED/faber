// Faber's own guide answers "how do I..." about Faber, so it may not drift from the screen: every screen word it names is
// checked against the five languages, every setting and shortcut of the product map is in it, and it holds nothing private.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  askedLanguages, DESCRIPTION, guideText, type Language, note, ORIGINAL_SKILLS, originalSkill, plugin, resolveLanguage, skillBody, skillFile, systemLanguages, textFor, withoutNote, withoutPlugin, WORK_SKILLS,
} from '../../../src/projects/guide.ts';
import { frontValue, standaloneSkill } from '../../../src/projects/project_skills/front.ts';
import { FABER_GUIDES_TARGET, listingCost } from '../../../src/projects/project_skills.ts';
import { temporaryFolder } from '../temp.ts';

const ROOT = join(import.meta.dirname, '../../..');
const LANGUAGES = ['en', 'pt-BR', 'es', 'fr', 'de'] as const;
const TABLE = '## Words in each language\n';
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8').replaceAll('\r\n', '\n');
type Texts = Readonly<Record<string, unknown>>;
const locales: Texts[] = [];
for (const language of LANGUAGES) {
  const module = (await import(`../../../ui/locales/${language}.ts`)) as Record<string, unknown>;
  locales.push(Object.values(module).find((value): value is Texts => typeof value === 'object' && value !== null && 'area.chat' in value) ?? {});
}
const [en] = locales as [Texts];
const [prose, table] = (await guideText()).split(TABLE) as [string, string];
const [heads, ...rows] = table.split('\n').filter((line) => line !== '').map((line) => line.split(' | '));
const names = (key: string): void => assert.ok(prose.includes(`"${String(en[key])}"`), `the guide does not name "${String(en[key])}" (${key})`);

test('every row of the words table is one text written in each language', () => {
  assert.equal(heads?.length, 5);
  assert.ok(rows.length > 40, 'the table has its words');
  for (const row of rows) {
    assert.equal(row.length, 5, row.join(' | '));
    assert.ok(Object.keys(en).some((key) => locales.every((texts, i) => texts[key] === row[i])), `${row.join(' | ')}: no text of the screen is written so in all five languages`);
  }
});

test('every word the guide quotes is a screen word, in the table unless all languages write it alike', () => {
  for (const word of prose.split('"').filter((_, i) => i % 2 === 1)) {
    const keys = Object.keys(en).filter((key) => en[key] === word);
    assert.ok(keys.length > 0, `"${word}" is no text of the screen`);
    const alike = keys.some((key) => locales.every((texts) => texts[key] === word));
    assert.ok(alike || rows.some((row) => row[0] === word), `"${word}" has no row in the table`);
  }
  for (const [word] of rows) assert.ok(prose.includes(`"${word}"`), `the table has "${word}" but the guide never names it`);
});

/** The settings a person changes in Settings, with the key of the label each shows. A new one stops here: name it in the guide. */
const SETTINGS: Readonly<Record<string, string>> = {
  appearance: 'set.appearance', language: 'set.language', userName: 'set.name', permissions: 'set.permissions', defaultModel: 'set.defaultModel', webSearch: 'set.webSearch',
  reasoningSummary: 'set.summary', replyStyle: 'set.replyStyle', userHooks: 'set.hooksBody', faberTrust: 'set.faberTrust', strongerWhenStuck: 'set.strongerWhenStuck',
  notifications: 'set.notifyMe', notificationSound: 'set.playSound', previews: 'set.previews', keepAwake: 'set.keepAwake', resumeInterrupted: 'set.resumeInterrupted',
  autostart: 'set.autostart', experience: 'first.xp.title', blockedHosts: 'set.blockedHosts', extensionDevMode: 'set.extensionDevMode', extensionReload: 'set.extensionReload',
  seeOtherWindows: 'set.otherWindows', programsOutOfReach: 'set.outOfReach', dictation: 'set.voice', terminalShell: 'terminal.set.shell', terminalFontSize: 'terminal.set.fontSize',
  terminalScrollback: 'terminal.set.scrollback', profile: 'set.profile', automationsOff: 'set.nav.automatic',
};
const section = (text: string, title: string): string => text.split(`\n## ${title}\n`)[1]?.split('\n## ')[0] ?? '';

test('every setting and section of the product map is in the guide', () => {
  const map = read('docs/product-map.md');
  const seen = new Set<string>();
  for (const line of section(map, 'Every setting').split('\n').filter((one) => one.startsWith('| `'))) {
    const cells = line.split('|').map((cell) => cell.trim());
    const key = cells[1]!.replaceAll('`', '');
    if (!cells[3]!.includes('Settings >') || key === 'tutorialDone') continue;
    assert.ok(SETTINGS[key], `the map's setting ${key} lives in Settings: say it in the guide and add it here`);
    names(SETTINGS[key]!);
    seen.add(key);
  }
  assert.deepEqual([...seen].sort(), Object.keys(SETTINGS).sort());
  for (const key of ['set.tourAgain', 'area.chat', 'area.projects', 'area.catalog', 'set.label', 'set.projects.checks', 'set.projects.copies', 'keys.title', 'set.nav.shortcuts']) names(key);
  const sections = section(map, 'Settings screen').split('\n').flatMap((line) => /^- \*\*(.*?)\*\*/.exec(line)?.[1] ?? []);
  assert.deepEqual(sections, ['General', 'About', 'Access and security', 'What Faber does by itself', 'Notifications', 'Projects and Git', 'Appearance', 'AI and models', 'Local models', 'Instructions', 'Browser', 'Voice', 'Terminal']);
  for (const key of ['set.general', 'set.nav.access', 'set.nav.automatic', 'set.nav.notifications', 'set.projects', 'set.appearance', 'set.subscriptions', 'set.nav.local', 'set.nav.instructions', 'set.nav.browser', 'set.nav.terminal', 'set.privacy']) names(key);
});

test('every shortcut of the screen is in the guide', () => {
  const named: Readonly<Record<string, string>> = { ctrl: 'Ctrl', shift: 'Shift', f10: 'F10', tab: 'Tab' };
  let chords = 0;
  for (const line of read('ui/keys.ts').split('\n').filter((one) => one.includes('caps: ['))) {
    const caps = line.split('caps: [')[1]!.split(']')[0]!.split("'").filter((_, i) => i % 2 === 1);
    if (!caps.includes('ctrl') && caps.join() !== 'shift,f10') continue;
    const chord = caps.map((cap) => named[cap] ?? cap).join('+');
    assert.ok(prose.includes(chord), `${chord} works in the screen and the guide does not say it`);
    chords += 1;
  }
  assert.ok(chords >= 11, 'the shortcut list was read');
});

test('the guide is short enough to load and holds nothing private', async () => {
  const text = await guideText();
  assert.ok(Buffer.byteLength(text.replaceAll('\n', '\r\n')) < 16 * 1024);
  for (const secret of [':\\', '/Users/', '/home/', '~/', '.claude', '.codex', 'auth.json', 'sk-', 'password', '@gmail', 'C:/']) assert.ok(!text.includes(secret), secret);
  assert.ok(text.startsWith('Faber guide.'), 'the AI is told what the text is before anything else');
});

test("Faber's own guides stay inside their share of the listing, in the form the catalog admits", async () => {
  const entries: [string, string][] = [['guide', DESCRIPTION]];
  for (const name of ORIGINAL_SKILLS) {
    const text = await originalSkill(name);
    standaloneSkill(text);
    assert.equal(frontValue(text, 'name'), name);
    entries.push([name, frontValue(text, 'description') ?? '']);
  }
  assert.ok(entries.every(([, description]) => description !== '' && !description.includes('\n')));
  const cost = listingCost(entries);
  assert.ok(cost <= FABER_GUIDES_TARGET, `Faber's guides cost ${cost} characters of ${FABER_GUIDES_TARGET}: shorten a description`);
});

test('the screen\'s language is the chosen one, else the first of the system that Faber has', () => {
  const cases: [string | undefined, string[], Language][] = [
    ['de', ['fr'], 'de'], [undefined, ['ja-JP', 'pt_PT', 'fr'], 'pt-BR'], ['system', ['es-AR'], 'es'], [undefined, ['ja'], 'en'], [undefined, [], 'en'],
  ];
  for (const [chosen, system, language] of cases) assert.equal(resolveLanguage(chosen, system), language);
});

test('the guide of one language holds the English words and its own', async () => {
  const text = await textFor('pt-BR');
  assert.ok(text.endsWith('The screen is shown in Portuguese (Brazil): name its words, the right column, when you say where to click. Answer in the language the person writes in.\n'));
  assert.ok(text.includes(`\n${rows[0]![0]} | ${rows[0]![1]}\n`));
  assert.ok((await textFor('en')).includes(`\n${rows[0]![0]}\n`));
});

test('the guide is a folder of its own, written again when it differs and refused when it holds anything else', async () => {
  const data = temporaryFolder('guide');
  const root = join(data, 'guide-plugin');
  assert.equal(await plugin(data, 'es'), root);
  const at = join(root, 'skills/guide/SKILL.md');
  assert.equal(readFileSync(at, 'utf8'), await skillFile('es'));
  assert.deepEqual(JSON.parse(readFileSync(join(root, '.claude-plugin/plugin.json'), 'utf8')), { name: 'faber-guide', description: "Faber's own guide to itself.", version: '1.0.0' });
  writeFileSync(at, 'tampered');
  assert.equal(await plugin(data, 'de'), root);
  assert.equal(readFileSync(at, 'utf8'), await skillFile('de'));
  writeFileSync(join(root, '.mcp.json'), '{}');
  assert.equal(await plugin(data, 'de'), undefined);
  const linked = temporaryFolder('guide');
  mkdirSync(join(linked, 'elsewhere'));
  symlinkSync(join(linked, 'elsewhere'), join(linked, 'guide-plugin'), 'junction');
  assert.equal(await plugin(linked, 'de'), undefined);
});

test('a session is told of the guide once, by a list, by the text or by the plugin itself', async () => {
  const at = { dir: 'C:\\data\\guide-plugin', language: 'fr' } as const;
  const line = (await note({ kind: 'index', ...at }))!;
  assert.ok(line.startsWith("Faber's own guide: ") && line.endsWith('The screen is shown in French.') && !line.includes('\n\n'));
  assert.ok(Buffer.byteLength(line) < 2_400, `the list has ${Buffer.byteLength(line)} bytes`);
  for (const name of ORIGINAL_SKILLS) assert.ok(line.includes(`\n- ${name}/SKILL.md: ${frontValue(await originalSkill(name), 'description')}\n`), name);
  assert.equal(withoutNote(`${line}\n\nhello\n\nyou`), 'hello\n\nyou');
  assert.equal(withoutNote('hello\n\nyou'), 'hello\n\nyou');
  const text = (await note({ kind: 'text', language: 'fr' }))!;
  for (const name of WORK_SKILLS) assert.ok(line.includes(`${name}/SKILL.md`) && text.includes((await skillBody(name)).replaceAll('\n', ' ')), name);
  assert.ok(text.startsWith('Faber guide.') && text.includes('Roblox fallback'));
  assert.equal(await note({ kind: 'plugin', ...at }), undefined);
  assert.equal(await note({ kind: 'off' }), undefined);
  assert.deepEqual(withoutPlugin({ kind: 'plugin', ...at }), { kind: 'index', ...at });
});

test('the list the desktop was told wins over the regional format', () => {
  try {
    askedLanguages(['en-US', 'pt-BR']);
    assert.equal(resolveLanguage(undefined, systemLanguages()), 'en');
    askedLanguages(['ja-JP', 'pt-BR']);
    assert.equal(resolveLanguage(undefined, systemLanguages()), 'pt-BR');
  } finally {
    askedLanguages([]);
  }
  assert.ok(systemLanguages().length > 0);
});
