import { spawn } from 'node:child_process';
const root = process.argv[2] ?? 'F:/wt/ts-desktop'; const place = `${process.env.LEAVE_BASE ?? 'F:/wt/ts-tmp/desktop'}/leave`;
const S = 'C:\\Windows';
const child = spawn(`${root}/node_modules/electron/dist/electron.exe`, [`${import.meta.dirname}/leave.mjs`], { stdio: 'inherit', env: { SystemRoot: S, PATH: `${S}\\System32`, TEMP: place, TMP: place, LEAVE_ROOT: `file:///${root}`, LEAVE_PLACE: place, LEAVE_END: process.argv[4] ?? '', LEAVE_TURNS: process.argv[3] ?? '60' } });
const late = setTimeout(() => { console.log('the time was over'); child.kill(); }, Number(process.env.LIMIT ?? 400_000));
child.once('exit', (c) => { console.log('app exit code', c, (c ?? 0).toString(16)); clearTimeout(late); process.exit(c ?? 1); });
