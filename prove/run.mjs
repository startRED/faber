// node run.mjs <changes.mjs> <repo> [--only n] [--full]  : applies each change, proves it as an agent would, takes it back.
import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [list, root, ...rest] = process.argv.slice(2);
const changes = (await import(pathToFileURL(list).href)).default;
const only = rest.includes('--only') ? rest[rest.indexOf('--only') + 1].split(',').map(Number) : null;
const full = rest.includes('--full');
const sh = (line, timeout = 900_000) => {
  const began = Date.now();
  const r = spawnSync(line, { cwd: root, shell: true, encoding: 'utf8', maxBuffer: 64 << 20, timeout, env: { ...process.env } });
  return { ok: r.status === 0, s: Math.round((Date.now() - began) / 100) / 10, out: `${r.stdout}${r.stderr}` };
};
for (const [at, change] of changes.entries()) {
  if (only && !only.includes(at + 1)) continue;
  const saved = new Map();
  const made = [];
  const keep = (file) => { if (!saved.has(file)) saved.set(file, readFileSync(join(root, file), 'utf8')); };
  try {
    for (const [file, from, to] of change.edits) {
      keep(file);
      const text = readFileSync(join(root, file), 'utf8');
      const crlf = text.includes('\r\n');
      const find = crlf ? from.replaceAll('\n', '\r\n') : from;
      if (!text.includes(find)) throw new Error(`${change.name}: ${file} has no ${from}`);
      writeFileSync(join(root, file), text.replace(find, () => (crlf ? to.replaceAll('\n', '\r\n') : to)));
    }
    for (const [file, text] of Object.entries(change.files ?? {})) { writeFileSync(join(root, file), text); made.push(file); }
    for (const [file, text] of Object.entries(change.append ?? {})) { keep(file); appendFileSync(join(root, file), text); }
    const touched = [...saved.keys(), ...made].filter((f) => /\.(ts|tsx)$/.test(f));
    const types = sh('npm run typecheck');
    const lint = sh(`npx oxlint ${touched.join(' ')}`);
    const tests = sh('npm test -- --base HEAD');
    const chosen = /Chosen: .*/.exec(tests.out)?.[0] ?? '';
    console.log(`RESULT ${JSON.stringify({ name: change.name, types: [types.ok, types.s], lint: [lint.ok, lint.s], tests: [tests.ok, tests.s], total: Math.round((types.s + lint.s + tests.s) * 10) / 10, chosen, partial: tests.out.includes('NOT ALL TESTS RAN') })}`);
    for (const one of [types, lint, tests]) if (!one.ok) console.log(one.out.split('\n').filter((l) => /error|FAILED|✖|not ok/i.test(l)).slice(0, 25).join('\n'));
    if (full) {
      const picked = new Set(sh('npm test -- --base HEAD --list').out.split(/\r?\n/));
      const all = sh('node --test --test-timeout=180000 --test-reporter=spec "tests/node/**/*.test.ts"', 1_800_000);
      const failing = [...new Set([...all.out.matchAll(/test at (tests[\\/]node[\\/][^:]+):/g)].map((m) => m[1].replaceAll('\\', '/')))];
      console.log(`FULL ${JSON.stringify({ name: change.name, ok: all.ok, s: all.s, failing, missed: failing.filter((f) => !picked.has(f)) })}`);
    }
  } finally {
    for (const [file, text] of saved) writeFileSync(join(root, file), text);
    for (const file of made) rmSync(join(root, file), { force: true });
  }
}
