// Throwaway: the profiles proof with only the flooding page on the extension profile, many times, and what Chromium says of a load that failed.
import { readFileSync, writeFileSync } from 'node:fs';
let text = readFileSync('tests/node/desktop/profiles.proof.mjs', 'utf8');
const change = (from, to) => { if (!text.includes(from)) throw new Error(`not in the proof: ${from}`); text = text.replace(from, () => to); };
change("path.resolve(process.env.FABER_PROOF_DIR ?? 'F:/wt/ts-tmp/desktop', 'profiles')", "path.resolve(process.env.FABER_PROOF_DIR ?? 'F:/wt/ts-tmp/desktop', 'flood')");
text = text.replaceAll('import.meta.filename]', "import.meta.filename, ...process.argv.slice(2)]").replace('600_000', '1_500_000');
change("app.on('window-all-closed', () => {});", `app.on('window-all-closed', () => {});
const { netLog } = await import('electron');
if (process.argv.includes('--fixed')) app.commandLine.appendSwitch('enable-features', 'AsyncRetryOnTooManyConnectionErrors');`);
const from = text.indexOf("  const folder = path.join(place, 'browser-developer-profile');");
const to = text.indexOf('app.whenReady()');
text = text.slice(0, from) + `  const folder = path.join(place, 'browser-developer-profile');
  const turns = Number(process.argv.find((one) => one.startsWith('--turns='))?.slice(8) ?? 400);
  way = WAYS['a beacon every 20 ms'];
  const failed = [];
  const { session } = await import('electron');
  const made = session.fromPath(folder);
  for (let turn = 0; turn < turns; turn += 1) {
    const log = path.join(place, 'net-' + (turn % 2) + '.json');
    await netLog.startLogging(log);
    const had = firsts.length;
    await visit({ kind: 'developer', folder, extensions: [] });
    await netLog.stopLogging();
    if (firsts.length > had) continue;
    failed.push(turn);
    const said = JSON.parse(readFileSync(log, 'utf8'));
    const types = Object.fromEntries(Object.entries(said.constants.logEventTypes).map(([k, v]) => [v, k]));
    const errors = Object.fromEntries(Object.entries(said.constants.netError).map(([k, v]) => [v, k]));
    const bad = new Set(said.events.filter((e) => errors[e.params?.net_error] === 'ERR_TOO_MANY_RETRIES').map((e) => e.source.id));
    for (const id of [...bad].slice(0, 1)) {
      const count = {};
      for (const e of said.events.filter((one) => one.source.id === id)) { const key = types[e.type] + ' ' + (errors[e.params?.net_error] ?? ''); count[key] = (count[key] ?? 0) + 1; }
      console.log('turn ' + turn + ': ' + JSON.stringify(count, null, 1));
    }
    if (failed.length >= 3) break;
  }
  console.log('FLOOD ' + (process.argv.includes('--fixed') ? 'fixed' : 'plain') + ': ' + failed.length + ' failed of ' + firsts.length + ', turns ' + failed.join(' '));
}

` + text.slice(to);
writeFileSync('tests/node/desktop/flood.proof.mjs', text);
