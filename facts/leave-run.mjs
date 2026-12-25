import { spawn } from 'node:child_process';
const root = process.argv[2] ?? 'F:/wt/ts-desktop'; const place = `${process.env.LEAVE_BASE ?? 'F:/wt/ts-tmp/desktop'}/leave`;
const S = 'C:\\Windows';
const child = spawn(`${root}/node_modules/electron/dist/electron.exe`, [`${import.meta.dirname}/leave.mjs`], { stdio: 'inherit', env: { SystemRoot: S, PATH: `${S}\\System32`, TEMP: place, TMP: place, LEAVE_ROOT: `file:///${root}`, LEAVE_PLACE: place, LEAVE_TURNS: process.argv[3] ?? '60' } });
const late = setTimeout(() => { console.log('the time was over'); child.kill(); }, 400_000);
child.once('exit', (c) => { clearTimeout(late); process.exit(c ?? 1); });
