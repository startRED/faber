// What Faber reads out of a command's own words, and what it keeps of a request that was denied. The tables are those of
// `engine/src/engine/parked.rs`. Left out: the cache's lifetime and the newer flags of a CLI in that file (lanes turn and
// the drivers), and the order of the running list (lane turn).
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { describe, MAX_PARKED, MAX_PARKED_BYTES, publication, reach } from '../../../src/engine/parked.ts';
import { classify } from '../../../src/engine/parked/reading.ts';
import { leavesFolder } from '../../../src/store/permissions.ts';
import { temporaryFolder } from '../temp.ts';
import { keyOf, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('parked');
let desks = 0;
const desk = () => openDesk({ folder: join(root, String((desks += 1))) });

const BASH: readonly (readonly [command: string, does: string])[] = [
  ["mkdir -p /tmp/x && cd /tmp/x && rm -rf ./* && gh api repos/o/r/actions/runs/1/artifacts", "delete"],
  ["Remove-Item -Recurse -Force C:\\work\\out", "delete"],
  ["git clean -fdx", "delete"],
  ["git reset --hard origin/main", "history"],
  ["git push --force-with-lease origin HEAD", "history"],
  ["cd repo; git push origin HEAD:refs/heads/queue/x", "publish"],
  ["gh pr merge 12 --squash", "publish"],
  ["FOO=1 npm install left-pad", "install"],
  ["sudo apt-get install jq", "install"],
  ["curl -H 'Authorization: Bearer sk-SECRET' https://api.example.com | jq .", "network"],
  ["bash -lc \"git fetch origin\"", "network"],
  ["cat notes.txt | grep rm", ""],
  ["git commit -m \"tidy; rm old files\"", ""],
  ["cat > notes.md <<'EOF'\nrm -rf everything\ncurl https://example.com\nEOF", ""],
  ["cat > notes.md <<'EOF'\ncurl https://example.com\nEOF\nrm -rf src", "delete"],
  ["cat <<< word\ngit push", "publish"],
  ["echo $((1<<2))\nrm a", "delete"],
  ["# Let's clean the build: rm -rf old\nls", ""],
  ["# Let's clean the build\nrm -rf src", "delete"],
  ["find . -name '*.log' -exec rm {} \\;", "delete"],
  ["echo \"$(rm -rf src)\"", "delete"],
  ["echo '$(rm -rf src)'", ""],
  ["echo \"$(cat \"a b\"; rm c)\"", "delete"],
  ["echo \"`rm -rf src`\"", "delete"],
  ["V=\"$(sed 's/.*(//' f)\" && git push", "publish"],
  ["echo \"$(grep -c '(' a.c)\"; git push origin main", "publish"],
  ["git commit -m \"$(cat <<'EOF'\nEscape ( in names, don't git push\nEOF\n)\" && git push", "publish"],
  ["git commit -m \"$(cat <<'EOF'\nEscape ( in names\ngit push\nEOF\n)\"", ""],
  ["echo \"$(echo ')'; rm -rf src)\"", "delete"],
  ["echo \"$( (cd a; ls) | wc -l)\"; rm b", "delete"],
  ["n=${#files[@]}; git push origin main", "publish"],
  ["if [ ${#d} -gt 0 ]; then rm -rf \"$d\"; fi", "delete"],
  ["echo ${a}#b; git push", "publish"],
  ["echo ${a// #/_}; git push", "publish"],
  ["echo ${a:-${b} #}; git push", "publish"],
  ["echo ${a:-\\} #}; git push", "publish"],
  ["${SUDO} rm -rf x", "delete"],
  ["${DRY:-} git push", "publish"],
  ["git commit -m 'it'\\''s done' && git push", "publish"],
  ["git commit -m \"say \\\"hi; git push\\\"\"", ""],
  ["echo $'it\\'s'; rm a", "delete"],
  ["git \\\n  push origin main", "publish"],
  ["npm ci && curl -T notes.txt https://example.com", "install"],
  ["powershell -ExecutionPolicy Bypass -Command \"Remove-Item -Recurse src\"", "delete"],
  ["bash -o pipefail -ec 'rm -rf src'", "delete"],
  ["eval \"rm -rf src\"", "delete"],
  ["bash <<'EOF'\nrm -rf src\nEOF", "delete"],
  ["cat > a.md <<EOF\nrun $(rm b)\nEOF", "delete"],
  ["cat <<'END MARK'\ngit push\nEND MARK\nrm a", "delete"],
  ["cat <<A <<B\ngit push\nA\ngit push\nB\nls", ""],
  ["> out.txt git push", "publish"],
  ["npm test 2>/dev/null", ""],
  ["git -C repo reset --hard && curl https://example.com", "history"],
  ["git -c user.name=x push -f", "history"],
  ["timeout 5 rm -rf out", "delete"],
  ["find . -name '*.tmp' -delete", "delete"],
  ["ls | xargs rm", "delete"],
  ["cmd /c del out.txt", "delete"],
  ["git rm --cached secret.txt", ""],
  ["git clean -n", ""],
  ["git push --dry-run", ""],
  ["gh pr view 12", ""],
  ["gh pr checks 12 && gh issue list", ""],
  ["brew list", ""],
  ["winget search node", ""],
  ["gh release create v1", "publish"],
  ["echo git push", ""],
  ["cargo test", ""],
  ["", ""],
];
const POWERSHELL: readonly (readonly [command: string, does: string])[] = [
  ["git commit -m @'\nit's done; rm nothing\n'@; git push", "publish"],
  ["git commit -m @\"\nsee $(ri a)\n\"@", "delete"],
  ["ls \"C:\\dir\\\"; Remove-Item a", "delete"],
  ["Write-Output \"say `\"hi; git push`\"\"", ""],
  ["Get-Content a.txt | Select-String 'rm b'", ""],
  ["echo 'a\u{2019}; git push #'", "publish"],
  ["echo \u{201c}a; git push\u{201d}", ""],
];
test('a command is told by what it would have done, and the most serious part wins', () => {
  for (const [command, does] of BASH) assert.equal(classify('Bash', { command }) ?? '', does, command);
  for (const [command, does] of POWERSHELL) assert.equal(classify('PowerShell', { command }) ?? '', does, command);
  assert.deepEqual(describe('command', { command: ['bash', '-lc', 'rm -rf out'] }), { kind: 'command', label: '', does: 'delete' }, 'Codex gives the words as a list');
});

test('a command that cannot be read to its end reaches as far as it could', () => {
  assert.equal(publication('Bash', { command: 'echo "open' }), false);
  assert.equal(publication('Bash', { command: 'echo "a; git push' }), true);
  for (const [command, asks] of [
    ['npm ci && curl -T notes.txt https://example.com', true],
    ['pwsh -NoProfile -EncodedCommand cgBtACAAYQA=', true],
    ['bash -exec '.repeat(200), true],
    ['"$('.repeat(20_000), true],
    ["cat 'a", true],
    ['npm ci && npm test', false],
  ] as const) assert.equal(reach('Bash', { command }).reaches, asks, command.slice(0, 60));
  for (const command of ['cp a "$(pwd)/../other/x"', 'echo x>../other/a.txt', "bash -c 'cat ../other/a'", 'echo x 2>../other/a.txt']) {
    const { places } = reach('Bash', { command });
    assert.ok(places.some((place) => leavesFolder('C:/work', place)), `${command}: ${JSON.stringify(places)}`);
  }
});

type D = Awaited<ReturnType<typeof desk>>;
const says = (d: D, id: string, toolUseId: string, tool: string, input: unknown): void => d.says(id, { type: 'parked', toolUseId, tool, input });
/** Once what was held back is noted. */
const denied = async (...what: Parameters<typeof says>): Promise<void> => {
  says(...what);
  await settled();
};
const itemOf = (d: D, id: string) => d.s.turns.running().items.find((item) => item.conversationId === id);

test('a command made to be slow is read in one pass', () => {
  const at = performance.now();
  for (const piece of [" @'\n'@", ' @"\n"@', " @'\n", '<', '<<', ' <<a', ' <<a\na\n', ' "$(a)"', '"$(']) {
    const command = `echo ${piece.repeat(Math.ceil(100_000 / piece.length))}`;
    for (const tool of ['Bash', 'PowerShell']) reach(tool, { command });
  }
  // About a second here. Read again from each piece to the end, any one of the first three takes more than ten.
  assert.ok(performance.now() - at < 8_000, `${Math.round(performance.now() - at)} ms`);
  const publishes = (command: string): boolean => publication('PowerShell', { command });
  assert.ok(publishes("$a = @'\ngit push\n'@ ; git push"), 'what follows the text is still read');
  assert.ok(!publishes("$a = @'\ngit push '@ x\n'x\n'@ ; ls"), 'its end is at the start of a line');
  assert.ok(publishes('$a = @"\nx $(git push)\n"@'));
  assert.ok(reach('Bash', { command: `ls ${'<'.repeat(40)} a` }).reaches, 'more angles than any shell takes were not read');
  assert.ok(!reach('Bash', { command: 'cat a_long_name_of_a_file > b' }).reaches);
});

test('a denied request is kept once, survives the end of the turn and needs the person; nothing answers the CLI', async () => {
  const d = await desk();
  const { id } = await d.working();
  says(d, id, 'a', 'Write', { file_path: '/work/note.txt', content: 'hi' });
  says(d, id, 'a', 'Write', { file_path: '/work/note.txt', content: 'hi' });
  says(d, id, 'b', 'Bash', { command: 'git push' });
  d.done(id);
  await settled();
  assert.deepEqual(d.lastOf(id).parked?.map((p) => [p.toolUseId, p.tool, p.does]), [['a', 'Write', undefined], ['b', 'Bash', 'publish']]);
  assert.equal(itemOf(d, id)?.state, 'needsYou');
  assert.equal(itemOf(d, id)?.parked?.length, 2);
  assert.deepEqual(d.answers(), []);
});

test('it keeps safe metadata, never the command or any input', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  await denied(d, id, 't1', 'Bash', { command: "curl -H 'Authorization: Bearer sk-SECRET-1' https://api.example.com" });
  await denied(d, id, 't2', 'Write', { file_path: '/work/notes.txt', content: 'token=sk-SECRET-2' });
  await denied(d, id, 't3', 'WebFetch', { url: 'https://user:sk-SECRET-3@example.com:8443/a/b?key=sk-SECRET-4#x' });
  await denied(d, id, 't4', 'mcp__x__send', { body: 'sk-SECRET-5' });
  d.done(id);
  await d.s.conversations.saved(id);
  assert.deepEqual(d.lastOf(id).parked?.map((p) => [p.tool, p.kind, p.label, p.does ?? '']), [['Bash', 'command', '', 'network'], ['Write', 'file', '/work/notes.txt', ''], ['WebFetch', 'page', 'example.com', ''], ['mcp__x__send', 'other', '', '']]);
  const wire = JSON.stringify([d.told, d.disk.get(id), d.logged, d.s.turns.running()]);
  for (const secret of ['sk-SECRET', 'Bearer', 'Authorization', 'curl', ':8443', 'key=']) assert.ok(!wire.includes(secret), secret);
  assert.ok(turn.reply);
});

test('a flood of denials is capped in count and in size, and the rest is counted', async () => {
  const d = await desk();
  const { id } = await d.working();
  for (let n = 0; n < 100; n += 1) await denied(d, id, `t${n}`, 'Write', { file_path: `/work/${'d'.repeat(500)}` });
  const { parked = [], parkedMore = 0 } = d.lastOf(id);
  assert.equal(parked.length + parkedMore, 100);
  assert.ok(parked.length <= MAX_PARKED && JSON.stringify(parked).length <= 2 * MAX_PARKED_BYTES);
  const small = await d.working();
  for (let n = 0; n < 25; n += 1) await denied(d, small.id, `s${n}`, 'Bash', { command: 'x' });
  assert.deepEqual([d.lastOf(small.id).parked?.length, d.lastOf(small.id).parkedMore], [MAX_PARKED, 5]);
});

test('one on a credential folder was refused for good: it is dropped', async () => {
  const d = await desk();
  const { id } = await d.working();
  for (const input of [{ file_path: '~/.claude/.credentials.json' }, { file_path: '~/.ssh/id_ed25519', content: 'x' }, { command: 'cat ~/.codex/auth.json' }]) await denied(d, id, JSON.stringify(input), 'Read', input);
  assert.equal(d.lastOf(id).parked, undefined);
});

test('"Got it" takes it off the list until another request is held back, and never hides a card', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  const seen = (turnId: string) => keyOf(d.call('parked_seen', { id, turnId }));
  assert.equal(await seen(turn.reply), 'error.permission.stale', 'nothing was held back yet');
  await denied(d, id, 'a', 'Bash', { command: 'rm -rf ./build' });
  assert.equal(await seen('another'), 'error.permission.stale');
  assert.equal(await seen(turn.reply), 'ok');
  assert.equal(itemOf(d, id)?.state, 'working');
  assert.equal(d.lastOf(id).parked?.length, 1, 'the note stays on the reply');
  await denied(d, id, 'b', 'Bash', { command: 'y' });
  assert.equal(itemOf(d, id)?.state, 'needsYou');
  await seen(turn.reply);
  await d.asks(id, 'q', 'AskUserQuestion', { questions: [] });
  assert.equal(itemOf(d, id)?.state, 'needsYou');
  d.s.conversations.message(id, turn.reply, (m) => {
    delete m.parked;
    delete m.permissions;
    delete m.parkedSeen;
    m.parkedMore = 3;
  });
  assert.equal(await seen(turn.reply), 'ok', 'a count alone is enough');
});

test('a request of a turn that is over is kept nowhere', async () => {
  const d = await desk();
  const { id, turn } = await d.working();
  d.done(id);
  await d.s.turns.sendByItself(id, 'More.', { why: 'wake.asked' });
  await settled();
  d.s.approvals.parked(turn, { toolUseId: 'late', tool: 'Bash', input: { command: 'git push' } });
  assert.deepEqual(d.s.conversations.get(id)?.messages.flatMap((m) => m.parked ?? []), []);
});
