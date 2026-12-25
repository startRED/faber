// `docs/product-map.md` is what agents read before they build: it names every setting, screen file, command and key the
// screen keeps in the browser. Ported from `engine/tests/product_map.rs`.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { COMMANDS } from '../../../src/contract/commands.ts';

const repo = join(import.meta.dirname, '../../..');
const read = (path: string): string => readFileSync(join(repo, path), 'utf8').replaceAll('\r\n', '\n');

/** The fields of `settings.json`, as the codec writes them. */
const settingsKeys = (): string[] => {
  const body = read('src/shared/codec/model.ts').split('struct<Settings>({\n')[1]?.split('\n}, {')[0] ?? '';
  return [...body.matchAll(/^ {2}(\w+):/gm)].map((found) => found[1]!);
};
/** Every `ui/*.tsx` file, and every `faber.*` browser storage key (or key prefix) written in `ui/`. */
const screen = (): { files: string[]; keys: string[] } => {
  const names = readdirSync(join(repo, 'ui'));
  const keys = names.filter((name) => /\.tsx?$/.test(name)).flatMap((name) => [...read(`ui/${name}`).matchAll(/(?<=['"`])faber\.[\w.-]*/g)].map(String));
  return { files: names.filter((name) => name.endsWith('.tsx')).map((name) => `ui/${name}`), keys: [...new Set(keys)] };
};
/** The names in backticks of one `## ` section: in the first cell of its table rows, in all their cells, or anywhere. */
const listed = (map: string, section: string, cells: 'first' | 'rows' | 'anywhere'): string[] => {
  const body = map.split(`\n## ${section}\n`)[1]?.split('\n## ')[0] ?? '';
  return body.split('\n').filter((line) => cells === 'anywhere' || line.startsWith('| '))
    .flatMap((line) => (cells === 'first' ? (line.split('|')[1] ?? '') : line).split('`').filter((_, at) => at % 2 === 1));
};

test('the product map names every setting, screen file, command and stored key, and no setting or command that is gone', () => {
  const map = read('docs/product-map.md');
  const { files, keys } = screen();
  const settings = settingsKeys();
  const commands = Object.entries(COMMANDS).filter(([, spec]) => !('testOnly' in spec && spec.testOnly)).map(([name]) => name);
  // The desktop shell answers a few of its own.
  const desktop = read('src/desktop/main.ts');
  assert.ok(settings.length > 30 && commands.includes('open'), 'the lists were not read');
  assert.ok(!keys.includes('faber.'), 'write the whole prefix of a storage key');
  const problems: string[] = [];
  for (const [names, section, cells] of [[settings, 'Every setting', 'first'], [files, 'Screens and surfaces', 'anywhere'], [commands, 'Shell commands', 'rows'], [keys, 'Other stored state', 'anywhere']] as const) {
    const entries = listed(map, section, cells);
    for (const name of names) {
      if (!entries.some((entry) => entry === name || (name.endsWith('.') && entry.startsWith(name)))) problems.push(`\`${name}\` is not under "${section}"`);
    }
    if (cells !== 'anywhere') for (const gone of entries.filter((entry) => !(names as readonly string[]).includes(entry) && !(cells === 'rows' && desktop.includes(`'${entry}'`)))) problems.push(`\`${gone}\` is under "${section}" and no longer exists`);
  }
  assert.deepEqual(problems, [], 'docs/product-map.md is out of date');
});
