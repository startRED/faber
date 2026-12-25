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
    const proof = () => {
      const types = sh('npm run typecheck');
      const lint = sh(`npx oxlint ${touched.join(' ')}`);
      const tests = sh('npm test -- --base HEAD', 300_000);
      const out = tests.out;
      return { types, lint, tests, total: Math.round((types.s + lint.s + tests.s) * 10) / 10, chosen: /Chosen: .*/.exec(out)?.[0] ?? '', partial: out.includes('NOT ALL TESTS RAN'),
        red: [...new Set([...out.matchAll(/^FAILED (\S+)/gm)].map((m) => m[1]).concat([...out.matchAll(/^FAIL  ui +(.{0,90})/gm)].map((m) => 'screen: ' + m[1])))] };
    };
    const clean = proof();
    for (const line of clean.tests.out.split(/\r?\n/)) if (/^(Tests: |Screen checks: |Slowest test|FAILED |HUNG |\S*not ok)|passed, \d+ failed|✖ |AssertionError|Error:/.test(line)) console.log("LOG " + line.slice(0, 600));
    console.log(`RESULT ${JSON.stringify({ name: change.name, types: [clean.types.ok, clean.types.s], lint: [clean.lint.ok, clean.lint.s], tests: [clean.tests.ok, clean.tests.s], total: clean.total, chosen: clean.chosen, partial: clean.partial, red: clean.red })}`);
    for (const [file, from, to] of change.fault) {
      const text = readFileSync(join(root, file), 'utf8');
      const crlf = text.includes('\r\n');
      const find = crlf ? from.replaceAll('\n', '\r\n') : from;
      if (!text.includes(find)) throw new Error(`${change.name}: no fault place ${from}`);
      keep(file);
      writeFileSync(join(root, file), text.replace(find, () => to));
    }
    const bad = proof();
    const by = [!bad.types.ok && 'types', !bad.lint.ok && 'lint', ...bad.red.filter((r) => !clean.red.includes(r))].filter(Boolean);
    console.log(`FAULT ${JSON.stringify({ name: change.name, caught: by.length > 0, by, total: bad.total })}`);
    if (by.length === 0) {
      const all = sh('npm test -- --base HEAD --no-budget', 1_500_000);
      console.log(`WHOLE ${JSON.stringify({ name: change.name, ok: all.ok, red: [...all.out.matchAll(/^(?:FAILED|FAIL  ui) +(.{0,90})/gm)].map((m) => m[1]) })}`);
    }
  } finally {
    for (const [file, text] of saved) writeFileSync(join(root, file), text);
    for (const file of made) rmSync(join(root, file), { force: true });
  }
}
