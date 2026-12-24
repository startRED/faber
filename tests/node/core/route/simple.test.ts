import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { simple } from '../../../../src/core/route/simple.ts';
import type { Asked } from '../../../../src/core/route/words.ts';
import { BENCH, HELD_OUT, ROUTED, TUNED, type Labelled } from '../../../../src/core/route/labelled.ts';
import { candidates, chooseScoped, lighterRead, usual } from '../../../../src/core/route.ts';
import type { Vendor } from '../../../../src/core/pending_a.ts';

test('each request is read as what it plainly is', () => {
  const small: [string, string][] = [
    ["Fix the typo in the footer: it says 'Contcat'", 'code'],
    ["Muda o título da página pra 'Padaria da Lu'", 'code'],
    ['Ändere die Farbe der Überschrift in Blau', 'code'],
    ['Aumenta a fonte do menu', 'code'],
    ['Organiza as fotos dessa pasta por ano', 'other'],
    ['Range les photos de ce dossier par année', 'other'],
    ['Traduce el archivo menu.md al inglés', 'writing'],
    ['Arruma os erros de português do arquivo sobre.md', 'writing'],
    ["Change the title to 'Lu's secure payments and login'", 'code'],
    ['Sort the files in this folder by year, do not delete anything', 'other'],
    ['Put the photos and invoices of this folder into folders by month', 'other'],
    ['Translate docs/notes-2.txt into German', 'writing'],
    ['Übersetze die Datei speisekarte.docx ins Englische', 'writing'],
  ];
  for (const [text, kind] of small) assert.equal(simple(text, 0)?.kind, kind, text);
  const unsure = [
    "Change the title to 'Lu's bakery' and add a search", 'Sort the files in this folder by year and delete the old ones',
    'Change the title', 'Change the text of the page', "Fix the title: it says 'undefined'", 'Make a blue page with a title, a text',
    'Reduce the text on the page', 'Rename the files in this folder', 'Organiza os recibos dessa pasta em uma planilha',
    'Put the invoices of this folder into one spreadsheet by month', 'Put the invoices of this folder into spreadsheets by month',
    'Regroupe les factures de ce dossier dans un document par mois', 'Regroupe les factures de ce dossier dans des documents par mois',
    'Agrupa los recibos de esta carpeta en documentos por mes', 'Gruppiere die Rechnungen in diesem Ordner in Tabellen nach Monat',
    'Organize the documents in this folder with short notes that say what is in each', 'Organize the scripts and files in this folder',
    'Organize the photos in this folder and keep one of each', 'Sort the files by year', 'Move the files from this folder to the data folder',
    'Translate this', 'Fix the typos', 'Translate the file contract.md to English', 'Translate docs/contract.txt into German',
    'Translate legal/notes.md into German', 'Übersetze die Datei kaufvertrag.docx ins Englische', 'Translate report.docx to French',
    'Translate 2024.docx to French', 'Change the title when the shop is closed', 'Change the title and add a search',
    'Corrige o texto que some quando a internet cai', 'Replace the text editor with a new one',
    'Change the title color to blue, use Opus', 'Make it better', 'Can you change the title color to blue?',
    'Измени цвет title на blue', '',
  ];
  for (const text of unsure) assert.equal(simple(text, 0), null, text);
  const request = 'Troca a cor do título pra azul';
  assert.ok(simple(request, 0) && !simple(request, 1), 'nobody here can see an attachment');
  assert.equal(simple(`${request} ${'azul '.repeat(30)}`, 0), null);
  assert.deepEqual(lighterRead(request, 0), simple(request, 0));
});

test('one unknown word ends the reading of every small request', () => {
  const small = [...ROUTED, ...TUNED, ...HELD_OUT].map((l) => l[0]).filter((text) => simple(text, 0));
  assert.ok(small.length > 20);
  for (const text of small) {
    for (const more of ['editor', 'synchronisieren', 'según visitante', 'quando offline']) {
      assert.ok(!simple(`${text} ${more}`, 0) && !simple(`${more} ${text}`, 0), `${text} + ${more}`);
    }
  }
});

const label = ([text, kind, difficulty, check, scope]: Labelled): [string, Asked] => [text, { kind, difficulty, check, scope, confidence: 0.95 }];

const row = (a: Asked, vendors: Vendor[]) =>
  chooseScoped(a.kind, a.difficulty, a.check, a.scope, a.confidence, true,
    candidates(vendors, ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna', 'gpt-6.3-astra']))!.profile;

test('no heavy request is read as simple and unread ones cost less', () => {
  const bench = BENCH.map(([file, ...rest]): [string, Asked] => {
    const text = readFileSync(new URL(`../../../../bench/requests/${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    const parts = text.split('---\n');
    return [parts.slice(2).join('---\n').trim(), label([file, ...rest])[1]];
  });
  const sets: [string, [string, Asked][]][] = [['router', ROUTED.map(label)], ['tuned', TUNED.map(label)], ['held out', HELD_OUT.map(label)], ['benchmark', bench]];
  for (const [name, set] of sets) {
    for (const vendors of [['claude'], ['codex'], ['claude', 'codex']] as Vendor[][]) {
      const tally = (read: (text: string) => Asked | null) => {
        const t = { read: 0, same: 0, cost: 0, lighter: [] as string[] };
        for (const [text, right] of set) {
          const reading = read(text);
          const pick = row(reading ?? usual(true), vendors);
          const wanted = row(right, vendors);
          t.read += reading ? 1 : 0;
          t.cost += pick.cost;
          if (pick.model === wanted.model && pick.effort === wanted.effort) t.same++;
          else if (pick.iq < wanted.iq && reading) t.lighter.push(text);
        }
        return t;
      };
      const before = tally(() => null);
      const after = tally((text) => simple(text, 0));
      assert.deepEqual(after.lighter, [], `${name}: heavy work read as simple`);
      assert.ok(after.same >= before.same && after.cost <= before.cost, name);
      if (name === 'tuned' || name === 'held out') assert.ok(after.read > 0 && after.cost < before.cost, name);
    }
  }
});

test('the generated sets and word lists carry every row', () => {
  assert.deepEqual([ROUTED.length, TUNED.length, HELD_OUT.length, BENCH.length], [48, 170, 50, 8]);
});
