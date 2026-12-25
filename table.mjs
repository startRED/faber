import fs from 'node:fs'; import path from 'node:path';
const [root, ...order] = process.argv.slice(2); const got = Object.fromEntries(order.map((v) => [v, []]));
for (const name of fs.readdirSync(root).sort()) { const f = path.join(root, name, 'feel.json'); if (fs.existsSync(f)) for (const run of JSON.parse(fs.readFileSync(f, 'utf8')).all) got[name.split('-')[0]].push(run.metrics); }
const median = (v) => { const s = [...v].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const names = [...new Set(order.flatMap((v) => got[v]).flatMap((m) => Object.keys(m)))]; const r = (x) => Math.round(x * 10) / 10;
console.log(`| What, the median of each run and the worst of all | ${order.join(' | ')} |`);
for (const n of names) console.log(`| ${n} | ${order.map((v) => { const ms = got[v].filter((m) => m[n]?.length); return ms.length ? `${r(median(ms.map((m) => median(m[n]))))} (${ms.map((m) => r(median(m[n]))).join(' ')}; ${r(Math.max(...ms.flatMap((m) => m[n])))})` : ''; }).join(' | ')} |`);
