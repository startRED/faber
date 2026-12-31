// node --test scripts: the pages say what an uninstall leaves on the computer, by the names the code gives those folders.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const named = (file, pattern) => {
  const found = read(file).match(pattern);
  assert.ok(found, `${file} no longer names it the way this test reads it: ${pattern}`);
  return found[1];
};

const data = named('src/desktop/rules.ts', /env\.FABER_DATA_DIR \|\| path\.join\(config, '([^']+)'\)/);
const chat = data + named('src/host/world.ts', /chatDirOf = [^\n]*\$\{basename\(dataDir\)\}([^`]+)`/);
const choice = named('src/store/permissions/ports.ts', /const CHOICE_FILE = '([^']+)'/);
const places = named('src/shared/codec/host.ts', /storageChoiceSaved[^\n]*\n[^\n]*\n\s*(\w+): req\(pathSet\)/);
/** The window's own profile, with the text and files of messages never sent. */
const profile = named('src/desktop/legacy_drafts.ts', /const BUNDLE = '([^']+)'/);

/** The README's own section, up to the next heading. */
const section = () => {
  const found = read('README.md').match(/\n### Uninstall[^\n]*\n([\s\S]*?)\n##+ /);
  assert.ok(found, 'README.md has no Uninstall section');
  return found[1];
};
/** The rule of docs/product/distribution.md, one bullet. */
const rule = () => {
  const found = read('docs/product/distribution.md').match(/\n- Uninstalling[\s\S]*?(?=\n- |\n#|$)/);
  assert.ok(found, 'docs/product/distribution.md does not say what uninstalling leaves');
  return found[0];
};

test('the README and the distribution page name everything an uninstall leaves behind', () => {
  for (const [page, text] of [['README.md', section()], ['docs/product/distribution.md', rule()]]) {
    for (const name of [data, chat, choice]) {
      assert.ok(text.includes(`\`%APPDATA%\\${name}\``), `${page} does not name %APPDATA%\\${name}`);
    }
    assert.ok(text.includes(`\`%LOCALAPPDATA%\\${profile}\``), `${page} does not name the window's own folder, %LOCALAPPDATA%\\${profile}`);
    assert.ok(text.includes('`Faber-storage`'), `${page} does not name the folder on another drive`);
  }
});

// The file is the only record of the places the person chose, so the steps read it and go to those places before it is deleted.
test('the README reads the list of chosen places, then clears them, before it deletes the list', () => {
  const steps = section().split(/\n(?=\d\. )/).slice(1).map((text) => text.replace(/\s+/g, ' '));
  const step = (what, pattern) => {
    const at = steps.findIndex((text) => pattern.test(text));
    assert.notEqual(at, -1, `no step ${what}`);
    return at;
  };
  const list = choice.replace('.', '\\.');
  const reads = step(`opens ${choice} and says where in it the places are`, new RegExp(`${list}\`.*open it.*\`${places}\``));
  const clears = step('deletes each Faber-storage folder', /delete each `Faber-storage`/);
  const removes = step(`deletes ${choice}`, new RegExp(`\\| \`%APPDATA%\\\\${list}\``));
  assert.ok(reads < clears && clears < removes, `the steps go ${reads + 1}, ${clears + 1}, ${removes + 1}`);
});

// The uninstaller only clears folders named after the bundle identifier. Whoever teaches it to remove the data folder
// changes these pages in the same commit.
test('the pages say the box in the uninstaller keeps the conversations while it never removes them', () => {
  assert.notEqual(profile, data);
  const removed = [...read('installer/windows/faber.nsi').matchAll(/Push "\$(?:LOCAL)?APPDATA\\([^"]+)"\s+Call un\.RemoveTree/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(removed)], ['${BUNDLEID}']);
  assert.match(section(), /\*\*Delete the application data\*\*[^.]*does not remove/);
});
