// Names what the processor did in the records of `feel.mjs --profile`: the functions that took the most by themselves, and
// for each stretch of work that kept the loop for long, the path that led there, by the file and line of the source.
//
//   node scripts/measure/feel-costs.mjs <record.cpuprofile> [--maps <folder of .map files>] [--over 50] [--top 25]
import { existsSync, readFileSync } from 'node:fs';
import { SourceMap } from 'node:module';
import path from 'node:path';
import { parseArgs } from 'node:util';

const { values: options, positionals } = parseArgs({ allowPositionals: true, options: { maps: { type: 'string' }, over: { type: 'string', default: '50' }, top: { type: 'string', default: '25' } } });
const maps = new Map();
const mapOf = (url) => {
  const name = url.split(/[?#]/)[0].split('/').at(-1);
  if (!maps.has(name)) {
    const file = options.maps && name && path.join(options.maps, `${name}.map`);
    maps.set(name, file && existsSync(file) ? new SourceMap(JSON.parse(readFileSync(file, 'utf8'))) : null);
  }
  return maps.get(name);
};
const IDLE = new Set(['(idle)', '(program)', '(root)']);

function where({ functionName, url, lineNumber, columnNumber }) {
  if (!url) return functionName || '(native)';
  const found = mapOf(url)?.findEntry(lineNumber, columnNumber);
  const [file, line] = found?.originalSource ? [found.originalSource.replace(/^(\.\.\/)+/, ''), found.originalLine + 1] : [url.split('/').slice(-3).join('/'), lineNumber + 1];
  return `${functionName || '(anonymous)'} ${file}:${line}`;
}

for (const file of positionals) {
  const profile = JSON.parse(readFileSync(file, 'utf8'));
  const nodes = new Map(profile.nodes.map((node) => [node.id, { ...node, at: where(node.callFrame) }]));
  for (const node of nodes.values()) for (const child of node.children ?? []) nodes.get(child).parent = node.id;
  const stackOf = (id) => { const out = []; for (let at = id; at !== undefined; at = nodes.get(at).parent) out.push(nodes.get(at).at); return out; };
  const own = new Map();
  const add = (map, key, ms) => map.set(key, (map.get(key) ?? 0) + ms);
  const top = (map, n) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n);
  const stretches = [];
  let now = null;
  let at = 0;
  let busy = 0;
  for (let i = 0; i < profile.samples.length; i += 1) {
    const ms = (profile.timeDeltas[i + 1] ?? 0) / 1000;
    at += (profile.timeDeltas[i] ?? 0) / 1000;
    const name = nodes.get(profile.samples[i]).callFrame.functionName;
    if (name === '(idle)') { now = null; continue; }
    busy += ms;
    if (!IDLE.has(name)) add(own, nodes.get(profile.samples[i]).at, ms);
    if (!now) stretches.push(now = { from: at, ms: 0, whole: new Map() });
    now.ms += ms;
    for (const frame of new Set(stackOf(profile.samples[i]))) add(now.whole, frame, ms);
  }
  const all = (profile.endTime - profile.startTime) / 1000;
  console.log(`\n== ${path.basename(file)}: ${Math.round(busy)} of ${Math.round(all)} ms busy\nby itself:`);
  for (const [name, ms] of top(own, Number(options.top))) console.log(`${ms.toFixed(0).padStart(7)} ms  ${name}`);
  const long = stretches.filter(({ ms }) => ms > Number(options.over)).sort((a, b) => b.ms - a.ms);
  console.log(`${long.length} stretches over ${options.over} ms`);
  for (const { from, ms, whole } of long.slice(0, 8)) {
    console.log(`  ${ms.toFixed(0)} ms at ${(from / 1000).toFixed(1)} s`);
    for (const [name, part] of top(whole, 22).filter(([name, part]) => name !== '(root)' && part > ms * 0.08)) console.log(`${part.toFixed(0).padStart(11)} ms  ${name}`);
  }
}
