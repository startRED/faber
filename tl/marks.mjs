// Puts time marks into a staged app and packs it. node marks.mjs <root> <out>
import { readFileSync, writeFileSync, renameSync, rmSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const [root, out] = process.argv.slice(2);
const staged = path.join(out, 'work/staged');
const need = createRequire(path.join(root, 'installer/package.json'));
const asar = await import(pathToFileURL(need.resolve('@electron/asar')).href);
const patch = (file, ...changes) => {
  const full = path.join(staged, file); let text = readFileSync(full, 'utf8');
  for (const [from, to] of changes) { if (!(typeof from === 'string' ? text.includes(from) : from.test(text))) { console.error('NOT FOUND', file, String(from).slice(0, 80)); continue; } text = text.replace(from, typeof to === 'string' ? () => to : to); }
  writeFileSync(full, text);
};
const { stageApp } = await import(pathToFileURL(path.join(root, 'scripts/dist.mjs')).href);
rmSync(staged, { recursive: true, force: true }); mkdirSync(staged, { recursive: true }); stageApp(staged, '2.1.0');
const m = (l) => `globalThis.__m?.(${JSON.stringify(l)});`;
writeFileSync(path.join(staged, 'src/marks.js'), `import { appendFileSync } from 'node:fs';
const all = []; const who = process.parentPort ? 'engine' : 'window';
globalThis.__m = (l) => { all.push([Date.now(), who, l]); };
globalThis.__m('first script (process up ' + Math.round(performance.now()) + ' ms)');
if (who === 'engine' && process.env.FABER_ENGINE_PROFILE) { const { Session } = await import('node:inspector'); const s = new Session(); s.connect(); s.post('Profiler.enable'); s.post('Profiler.setSamplingInterval', { interval: 200 }); s.post('Profiler.start');
  setTimeout(() => s.post('Profiler.stop', (e, r) => appendFileSync(process.env.FABER_ENGINE_PROFILE, JSON.stringify(r.profile))), 4000); }
const timer = setTimeout(() => { appendFileSync(process.env.FABER_MARKS, all.map((x) => JSON.stringify(x) + '\\n').join('')); all.length = 0; }, Number(process.env.FABER_MARKS_AT ?? 5000));
`);
const main = readFileSync(path.join(staged, 'src/desktop/main.js'), 'utf8');
if (!main.includes('marks.js')) {
  for (const it of ['desktop', 'host']) { renameSync(path.join(staged, `src/${it}/main.js`), path.join(staged, `src/${it}/main0.js`)); writeFileSync(path.join(staged, `src/${it}/main.js`), `import '../marks.js';\nawait import('./main0.js');\n`); }
  patch('src/desktop/main0.js',
    [/^if \(app\.isPackaged && \['remote-debugging-port'.*$/m, m('imports done')], [/^const kept = keptArgs\(args\);$/m, 'const kept = args;'],
    ['void app.whenReady().then(async () => {', `void app.whenReady().then(async () => {${m('app ready')}`],
    ['  listenToScreen();\n', `  listenToScreen();${m('screen installed')}\n`],
    ['engine = startEngine({', `${m('fork engine')} engine = startEngine({`],
    ['  opened = true;\n', `${m('drafts moved, tray made')}  opened = true;\n`],
    ["if (createsWindow(args) || asked) await window.show();", `if (createsWindow(args) || asked) { await window.show();${m('window made')} }`],
    ['if (!fromScreen(event) || !engine) return;', `${m('screen asks for the port')}if (!fromScreen(event) || !engine) return;`],
    ['ready: () => engineUp.resolve(true)', `ready: () => {${m('engine said ready')}engineUp.resolve(true)}`]);
  patch('src/host/main0.js', [/^await serve\(/m, `${m('imports done')}await serve(`]);
  let run = readFileSync(path.join(staged, 'src/host/run.js'), 'utf8');
  patch('src/host/run.js',
    ['const choice = await openChoice', `${m('startHost')}const choice = await openChoice`],
    ['const claimed = await claimData', `${m('chat folder open')}const claimed = await claimData`],
    ['const pool = workers();', `${m('data claimed, no move')}const pool = workers();`],
    ['const news = eventBus', `${m('store open')}const news = eventBus`],
    ['const newId = ', `${m('launcher made')}const newId = `],
    ['const engine = buildEngine', `${m('world made')}const engine = buildEngine`],
    ['const { services } = engine;', `${m('engine built')}const { services } = engine;`],
    ['await engine.start();', `${m('starts modules')}await engine.start();${m('modules started')}`],
    ['  serving = serveChannel', `${m('resumed')}  serving = serveChannel`]);
  patch('src/engine/build.js', ['for (const module of built) await module.start?.();', `for (const module of built) { const t = performance.now(); await module.start?.(); const d = performance.now() - t; if (d > 1) globalThis.__m?.('  started ' + names.get(module) + ' ' + d.toFixed(1)); }`]);
  patch('src/host/screens.js', ['void asked(request).then((answer) => port.postMessage({ id: request.id, ...answer }));',
    `globalThis.__m?.('> ' + request.command); void asked(request).then((answer) => { globalThis.__m?.('< ' + request.command); port.postMessage({ id: request.id, ...answer }); globalThis.__m?.('posted ' + request.command); });`],
    ['screen = port;', `${m('screen port here')}screen = port;`]);
}
// A tree that joins its scripts does so after the marks are in, as its dist.mjs does.
if ((await import('node:child_process')).spawnSync(process.execPath, [path.join(import.meta.dirname, 'check.mjs'), out], { stdio: 'inherit' }).status) process.exit(1);
const { joinApp } = await import(pathToFileURL(path.join(root, 'scripts/dist.mjs')).href);
if (joinApp) { const r = await joinApp(staged); console.log('joined into', r.files.length, 'files'); }
await asar.createPackage(staged, path.join(out, 'work/app/resources/app.asar'));
