import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { folder } from './helpers.ts';

const root = path.resolve(import.meta.dirname, '..', '..', '..');

test('only the window program starts programs without the addon', async (t) => {
  const dir = folder(t);
  copyFileSync(path.join(root, '.oxlintrc.json'), path.join(dir, '.oxlintrc.json'));
  const write = (file: string, text: string): void => {
    mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  };
  const refused = ['src/engine/a.ts', 'src/drivers/deep/b.ts', 'src/native/c.ts', 'src/desktop/main.ts'];
  for (const file of [...refused, 'src/desktop/autostart.ts', 'src/desktop/update.ts', 'tests/node/d.ts', 'scripts/e.mjs']) {
    write(file, "import { spawn } from 'node:child_process';\nspawn('x');\n");
  }
  write('src/engine/bare.ts', "import * as all from 'child_process';\nall.spawn('x');\n");
  const lint = path.join(root, 'node_modules', 'oxlint', 'bin', 'oxlint');
  const said = await new Promise<string>((resolve) => {
    execFile(process.execPath, [lint, '--format', 'json', '.'], { cwd: dir, windowsHide: true }, (_, out) => { resolve(out); });
  });
  const { diagnostics } = JSON.parse(said) as { diagnostics: { code: string; filename: string }[] };
  const found = diagnostics.filter((one) => one.code.includes('no-restricted-imports')).map((one) => one.filename.replaceAll('\\', '/'));
  assert.deepEqual(found.sort(), [...refused, 'src/engine/bare.ts'].sort());
});
