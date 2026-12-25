// Puts time marks in a throwaway copy of the engine: node trace.mjs <checkout> <trace file>
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [root, file] = process.argv.slice(2);
const mark = (label) => `process.getBuiltinModule('node:fs').appendFileSync(${JSON.stringify(path.resolve(file))}, (performance.timeOrigin + performance.now()) + ' ' + ${label} + '\\n');`;
const L = (text) => mark(JSON.stringify(text));
function patch(name, changes) {
  const full = path.join(root, name);
  let text = readFileSync(full, 'utf8').replaceAll('\r\n', '\n');
  for (const [from, to] of changes) {
    if (!text.includes(from)) throw new Error(`${name} has no ${from}`);
    text = text.replace(from, to);
  }
  writeFileSync(full, text);
}
patch('src/engine/turns.ts', [
  ['    mayStart(conversation);\n    // Money first', `    ${L('dispatch starts')}\n    mayStart(conversation);\n    // Money first`],
  ['    await s.changes.capture(refOf(turn));\n', `    ${L('copy and clean-up done')}\n    await s.changes.capture(refOf(turn));\n    ${L('file point taken')}\n`],
  ['    const { live, fresh, reset } = started;\n', `    const { live, fresh, reset } = started;\n    ${L('session ready')}\n`],
  ['    live.session.send({ text: ahead + body, images });\n', `    ${L('message handed to the driver')}\n    live.session.send({ text: ahead + body, images });\n`],
]);
patch('src/engine/rewind.ts', [
  ['      cancel();\n', `      cancel();\n      ${L('previous seal waited for')}\n`],
  ["      unsealed.add(root);\n      const point = await now.call('capture'", `      unsealed.add(root);\n      ${L('history ready')}\n      const point = await now.call('capture'`],
]);
patch('src/projects/rewind.ts', [
  ['      const before = await this.#snapshot(root, folder, reader);\n', `      ${L('history: room made, folder ready')}\n      const before = await this.#snapshot(root, folder, reader);\n      ${L('history: snapshot taken')}\n`],
  ['      await this.savePoint(point);\n      this.points.set', `      await this.savePoint(point);\n      ${L('history: point written')}\n      this.points.set`],
  ['    const snapshot = emptySnapshot(listed.length', `    ${L('history: names listed')}\n    const snapshot = emptySnapshot(listed.length`],
  ['    const ordered = [...paths]', `    ${L('history: names judged')}\n    const ordered = [...paths]`],
  ['    this.#noteLinks(folder, reader.path, snapshot);\n', `    ${L('history: files read and kept')}\n    this.#noteLinks(folder, reader.path, snapshot);\n`],
]);
patch('src/host/git.ts', [
  ['  const child = await spawn(options).catch', `  const said = (options.args ?? []).filter((a, i, all) => a !== '-c' && all[i - 1] !== '-c').slice(0, 3).join(' ');\n  ${mark("'git starts ' + said")}\n  const child = await spawn(options).catch`],
  ['    const code = await child.exited;\n', `    const code = await child.exited;\n    ${mark("'git ends ' + said")}\n`],
]);
