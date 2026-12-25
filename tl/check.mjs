import { spawnSync } from 'node:child_process';
for (const f of ['src/marks.js','src/desktop/main0.js','src/host/run.js','src/host/main0.js','src/host/screens.js','src/engine/build.js']) if (spawnSync(process.execPath, ['--check', process.argv[2]+'/work/staged/'+f]).status) { console.log('BAD', f); process.exit(1); }
