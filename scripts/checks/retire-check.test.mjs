import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { named } from './retire-check.mjs';

test('what left is found wherever a merge puts it back, and what stays is not', () => {
  const root = mkdtempSync(join(tmpdir(), 'faber-retire-check-'));
  try {
    const put = (file, text) => {
      mkdirSync(join(root, dirname(file)), { recursive: true });
      writeFileSync(join(root, file), text);
    };
    put('package.json', '{"scripts":{"tauri": "tauri","old":"cargo t"},"devDependencies":{"@tauri-apps/cli":"1"}}\n');
    put('scripts/a.mjs', "const program = '../ts-refbin/reference.exe';\n");
    put('.github/workflows/ci.yml', '      - run: cargo test -p faber-winproc\n      - run: cargo test -p faber-host\n');
    put('src/a.ts', '// the rules of engine-core/src/a.rs\n// src/engine/src/a.ts is another place\n');
    put('scripts/a.test.mjs', '// src-tauri is refused here\n');
    execFileSync('git', ['init', '--quiet'], { cwd: root });
    execFileSync('git', ['add', '-A'], { cwd: root });
    assert.deepEqual(named(root).map((line) => line.split(':').slice(0, 2).join(':')).sort(), ['.github/workflows/ci.yml:2', 'package.json:1', 'package.json:1', 'scripts/a.mjs:1', 'src/a.ts:1']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
