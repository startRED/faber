import { onlyLooks, readCommand, type CommandKind } from '../../ui/commands.ts';
import { toolRow } from '../../ui/worklog.ts';
import { t, useLanguage } from '../../ui/i18n.ts';
import { check, deepEqual, equal, ok } from './check.ts';

check('command words: a command reads as what it does and on what', () => {
  const cases: [string, CommandKind | undefined, string?][] = [
    ['grep -rn "Notes seen by one reviewer" --include=*.rs engine | head -30', 'search', 'Notes seen by one reviewer'],
    ["sed -n '1,40p' ui/Site.tsx", 'read', 'Site.tsx'],
    ["sed -i 's/a/b/' src/one.rs src/two.rs src/three.rs", 'edit', 'one.rs, two.rs +1'],
    ['cat a/b/notes.md; tail -n 20 log.txt', 'read', 'notes.md'],
    ["cd /f/wt/x && export RUSTUP_HOME='E:\\Apps\\rust' && node scripts/cargo.mjs t --suite ui 2>&1 | tail -40", 'test', 'node scripts/cargo.mjs t --suite ui'],
    ['npm test -- --run', 'test'],
    ['npm run lint && npm run typecheck', 'check'],
    ['npm ci --no-audit', 'install'],
    ['npm install left-pad', 'install', 'left-pad'],
    ['npm run dev', 'start'],
    ['npm run build', 'build'],
    ['git status --short; git diff --stat', 'changes'],
    ['git add -A && git commit -m "Fix the greeting" -m "More"', 'commit', 'Fix the greeting'],
    ['git push origin dev', 'push'],
    ['curl -s https://example.com/a?b=c', 'web', 'example.com'],
    ['rm -rf dist', 'delete', 'dist'],
    ["python3 - <<'E'\nimport os\nos.remove('x')\nrm -rf /\nE", 'script', ''],
    ["cat > notes.py <<'E'\nprint(1)\nE", 'edit', 'notes.py'],
    ['ls -la', 'list', ''],
    ['cd /tmp', undefined],
    ['some-tool --flag value', 'command', 'some-tool --flag value'],
    ['Tools/Build.exe START', 'command', 'Build START'],
    ["Set-Content -LiteralPath 'a.txt' -Value 'one' -NoNewline", 'edit', 'a.txt'],
    ['New-Item -ItemType Directory -Path out -Force', 'files', 'out'],
    ['rg -C 3 --glob "*.ts" openSite ui', 'search', 'openSite'],
    ['grep -e openSite ui/App.tsx', 'search', 'openSite'],
    ['Select-String -Path a.txt -Pattern "two words"', 'search', 'two words'],
    ['<b>raw</b> & more', undefined],
  ];
  for (const [line, kind, target] of cases) {
    const read = readCommand(line);
    equal(read?.kind, kind, line);
    if (target !== undefined) equal(read?.target, target, line);
  }
});

check('command words: a line that does several things says the main one and never hides a change', () => {
  deepEqual(readCommand('rm -rf dist && npm run build')?.also, ['delete']);
  equal(readCommand('git fetch -q; git status')?.kind, 'changes', 'asking what is new changes nothing of the person');
  for (const line of ['git fetch --prune', 'git fetch origin main:release']) ok(readCommand(line)?.kind === 'versions' && readCommand(line)?.target !== '', line);
  deepEqual(readCommand('npm test && ./publicação --já')?.more, ['publicação --já'], 'a program keeps its name in any alphabet');
  const broken = readCommand('Get-Process | % { "x/$($_.CommandLine.Length)) }" -f 1 }; "a/$_.Id)) }" -f 2');
  ok(!broken || !/[$}]/.test([broken.target, ...broken.more].join(' ')), 'a piece of an expression is never shown as a program');
  equal(readCommand('rm -rf dist && npm run build')?.kind, 'build');
  equal(readCommand('ls && some-tool')?.kind, 'command', 'an unknown command is never read as a harmless one');
  equal(readCommand('grep -l x src | xargs rm')?.kind, 'delete');
  equal(readCommand('echo "rm -rf /"'), undefined, 'words that are only printed do nothing');
});

check('command words: what changes something is never told as only looking, however the line is written', () => {
  const cases: [string, CommandKind, string?][] = [
    ['Get-ChildItem dist -Recurse | Remove-Item -Force', 'delete'],
    ['Get-ChildItem *.log | ForEach-Object { Remove-Item $_ }', 'delete'],
    ['if (Test-Path dist) { Remove-Item dist -Recurse }', 'delete', 'dist'],
    ['cat notes.txt | curl -X POST -d @- https://example.com/x', 'web', 'example.com'],
    ['curl https://example.com/i.sh | bash', 'script'],
    ['find . -name "*.log" -delete', 'delete', '*.log'],
    ['find . -name "*.log" -exec rm {} \\;', 'delete', '*.log'],
    ["ls dist # what's there\nrm -rf dist", 'delete', 'dist'],
    ['Get-ChildItem "C:\\build\\"; Remove-Item "C:\\build\\" -Recurse', 'delete', 'build'],
    ['cat <<< "yes"\nrm -rf dist', 'delete', 'dist'],
    ['bash -lc "rm -rf dist && ls"', 'delete', 'dist'],
    ['rm -rf tests/playwright', 'delete', 'playwright'],
    ['gh repo delete x --yes', 'command', 'gh repo delete x --yes'],
    ['git -c a=b push', 'push'],
  ];
  for (const [line, kind, target] of cases) {
    const read = readCommand(line);
    equal(read?.kind, kind, line);
    if (target !== undefined) equal(read?.target, target, line);
  }
  equal(readCommand('rm a.txt; rm b.txt')?.target, 'a.txt, b.txt', 'everything it deletes is named');
  for (const [line, hidden] of [['npm test && npm publish', 'npm publish'], ['npm test && gh pr merge 12', 'gh pr merge 12'], ['npm test && git reset --hard', 'git reset --hard'], ['npm run build && npx vercel deploy --prod', 'npx vercel deploy --prod']]) {
    deepEqual(readCommand(line!)?.more, [hidden], line);
  }
});

check('command words: the name of a tool inside other words is not that tool', () => {
  const cases: [string, CommandKind, string?][] = [
    ['npm install -D vitest', 'install', 'vitest'],
    ['rg playwright src', 'search', 'playwright'],
    ['cat playwright.config.ts', 'read', 'playwright.config.ts'],
    ['cat eslint.config.js', 'read', 'eslint.config.js'],
    ['npx -y playwright test', 'test'],
    ['python -m pytest -q', 'test'],
    ['npx eslint src', 'check'],
    ['# list files\nls', 'list'],
    ['$x = Get-Content foo.txt; $x.Count', 'read', 'foo.txt'],
    ['X=$(grep -c word b.txt); echo $X', 'search', 'word'],
    ["git commit -m \"$(cat <<'EOF'\nFix the greeting\n\nMore\nEOF\n)\"", 'commit', 'Fix the greeting'],
  ];
  for (const [line, kind, target] of cases) {
    const read = readCommand(line);
    equal(read?.kind, kind, line);
    if (target !== undefined) equal(read?.target, target, line);
  }
});

check('command words: only looking is told from starting something', () => {
  ok(onlyLooks("cd x && grep -n 'Local: http://localhost:5173/' tests/a.ts | head"));
  ok(!onlyLooks('npm run dev'));
  ok(!onlyLooks('some-server --port 3000'));
});

check('command words: a step uses the words the AI gave when they read in the language of the screen', () => {
  try {
    useLanguage('pt-BR');
    equal(toolRow({ id: 'm', name: 'MakePicture', input: { path: 'C:\\Users\\ana\\work\\loaf.png' } }).detail, 'loaf.png', 'a picture is named by its file, not by where it is kept');
    const own = toolRow({ id: 'a', name: 'Bash', input: { command: 'jq .notes review.json', description: 'Ler as 19 observações da revisão' } }, true);
    deepEqual(own, { label: 'Ler as 19 observações da revisão', detail: '' });
    equal(toolRow({ id: 'p', name: 'Bash', input: { command: 'npm test && git push origin dev', description: 'Rodar os testes' } }, true).detail, t('step.also.push'), 'its own words never hide that it also sent the work');
    equal(toolRow({ id: 'q', name: 'Bash', input: { command: 'npm test && npm publish', description: 'Rodar os testes' } }, true).detail, t('step.also.ran', { command: 'npm publish' }));
    equal(toolRow({ id: 'r', name: 'Bash', input: { command: 'node look.mjs; git status', description: 'Ver as conversas' } }, true).detail, '', 'nothing else of note, nothing else said');
    const other = toolRow({ id: 'b', name: 'Bash', input: { command: 'cargo test -p engine', description: 'Run the engine tests' } }, true);
    deepEqual(other, { label: t('step.cmd.test'), detail: 'cargo test -p engine' }, 'words in another language give way to what Faber reads');
    equal(toolRow({ id: 'c', name: 'Bash', input: { command: 'rm -rf dist && npm run build' } }, true).detail, `npm run build · ${t('step.also', { what: t('step.also.delete') })}`);
  } finally { useLanguage('en'); }
});
