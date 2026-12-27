import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { type FactorOf, KINDS, LEVELS, NEUTRAL, type Profile, PROFILES, SCOPES } from '../../../src/core/route.ts';
import * as helper from '../../../src/drivers/helper.ts';
import { Refused } from '../../../src/drivers/progress/common.ts';
import type { Vendor } from '../../../src/shared/model.ts';
import { saveBeside } from '../../../src/drivers/helper/short_report.ts';
import { temporaryFolder } from '../temp.ts';

const BOTH: readonly Vendor[] = ['claude', 'codex'];
const neutral: FactorOf = () => NEUTRAL;
const only = (...vendors: Vendor[]): Profile[] => PROFILES.filter((p) => vendors.includes(p.vendor));
const lead = (vendor: Vendor): Profile => only(vendor).reduce((best, p) => (p.iq > best.iq || (p.iq === best.iq && p.agent >= best.agent) ? p : best));
const row = (model: string, effort: string): Profile => {
  const found = PROFILES.find((p) => p.model === model && p.effort === effort);
  assert.ok(found, `${model} ${effort}`);
  return found;
};
const piece = (job: helper.Job, difficulty: helper.Piece['difficulty'] = 'medium', scope: helper.Piece['scope'] = 'tight', kind: helper.Piece['kind'] = 'code'): helper.Piece => ({
  job, difficulty, scope, kind,
});
const select = (task: helper.Piece, own: Profile | null, leadVendor: Vendor, more: Partial<helper.Choosing> = {}): Profile | null =>
  helper.select(task, { lead: own, leadVendor, candidates: PROFILES, makers: BOTH, factor: neutral, economy: false, ...more });
const nameOf = (p: Profile | null): readonly unknown[] => [p?.model, p?.effort];

test('Antigravity helps by reading and never builds', () => {
  assert.ok(helper.mayHelp('gemini', 'plan'));
  for (const mode of ['ask', 'acceptEdits', 'dontAsk'] as const) assert.equal(helper.mayHelp('gemini', mode), false, mode);
  for (const vendor of BOTH) assert.ok(helper.mayHelp(vendor, 'plan') && helper.mayHelp(vendor, 'dontAsk'));
  const text = helper.fromOutside('C:\\work\\bakery', 'You are a helper.');
  assert.ok(text.includes('C:\\work\\bakery') && text.includes('Change no file') && text.endsWith('You are a helper.'));
});

test('a review runs on the cheapest model of the other maker that is good at agent work', () => {
  assert.deepEqual(nameOf(helper.profile(PROFILES, 'claude', false)), ['claude-opus-5-6', 'medium']);
  assert.deepEqual(nameOf(helper.profile(PROFILES, 'codex', false)), ['gpt-6.2-sol', 'xhigh']);
  // Economy lowers the bar one rung; the smallest models stay out.
  assert.deepEqual(nameOf(helper.profile(PROFILES, 'claude', true)), ['claude-sonnet-5-6', 'low']);
  assert.deepEqual(nameOf(helper.profile(PROFILES, 'codex', true)), ['gpt-6.2-sol', 'low']);
  const luna = PROFILES.filter((p) => p.model === 'gpt-6-luna');
  assert.equal(helper.profile(luna, 'codex', false)?.model, 'gpt-6-luna');
  assert.equal(helper.profile(luna, 'claude', false), null);
  for (const vendor of BOTH) {
    for (const makers of [[vendor], BOTH]) assert.equal(select(piece('review'), lead(vendor), vendor, { makers })?.vendor, helper.other(vendor));
  }
});

test('each job finds its model, also with one maker alone', () => {
  assert.equal(select(piece('read', 'easy'), null, 'claude')?.model, 'gpt-6.1-terra');
  const [easy, hard] = [select(piece('build', 'easy'), null, 'claude'), select(piece('build', 'hard'), null, 'claude')];
  assert.ok(easy && hard && easy.agent < hard.agent);
  for (const vendor of BOTH) {
    for (const job of ['read', 'build', 'review'] as const) assert.equal(select(piece(job), null, vendor, { candidates: only(vendor) })?.vendor, vendor);
  }
  const scarce: FactorOf = (p) => ({ ...NEUTRAL, m: p.vendor === 'claude' ? 10 : 1 });
  assert.equal(select(piece('read'), null, 'claude', { factor: scarce })?.vendor, 'codex');
});

test('the first read and build go to the other maker, the next ones to the price', () => {
  for (const vendor of BOTH) {
    const dear: FactorOf = (p) => ({ ...NEUTRAL, m: p.vendor === vendor ? 1 : 10 });
    for (const job of ['read', 'build'] as const) {
      const task = piece(job, 'easy');
      assert.equal(select(task, lead(vendor), vendor, { makers: [vendor] })?.vendor, helper.other(vendor));
      assert.equal(select(task, lead(vendor), vendor, { makers: [vendor], factor: dear })?.vendor, helper.other(vendor));
      assert.deepEqual(nameOf(select(task, lead(vendor), vendor)), ['gpt-6.1-terra', 'low']);
      for (const difficulty of LEVELS) {
        const one = piece(job, difficulty);
        const alone = { candidates: only(vendor) };
        assert.deepEqual(select(one, lead(vendor), vendor, { ...alone, makers: [vendor] }), select(one, lead(vendor), vendor, alone), 'nobody to mix with');
        assert.deepEqual(select(one, lead(vendor), vendor, { economy: true, makers: [vendor] }), select(one, lead(vendor), vendor, { economy: true }), 'economy never mixes');
      }
    }
  }
});

test('a build stays within its lead whenever a model there can do it', () => {
  for (const own of PROFILES) {
    const inside = PROFILES.filter((p) => p.iq <= own.iq && p.agent <= own.agent);
    for (const kind of KINDS) {
      for (const difficulty of LEVELS) {
        for (const scope of SCOPES) {
          for (const economy of [false, true]) {
            const task = piece('build', difficulty, scope, kind);
            const more = { makers: [own.vendor], economy };
            const found = select(task, own, own.vendor, more);
            assert.ok(found);
            const within = found.iq <= own.iq && found.agent <= own.agent;
            assert.equal(within, select(task, own, own.vendor, { ...more, candidates: inside }) !== null, `${JSON.stringify(task)} ${own.model} ${own.effort} -> ${found.model}`);
          }
        }
      }
    }
  }
});

test('an open piece gets a stronger model than a tight one, except in economy and when it is easy', () => {
  const build = (difficulty: helper.Piece['difficulty'], scope: helper.Piece['scope'], economy = false) => select(piece('build', difficulty, scope), lead('claude'), 'claude', { economy });
  assert.deepEqual(nameOf(build('hard', 'tight')), ['gpt-6.2-sol', 'xhigh']);
  const open = build('hard', 'open');
  assert.ok(open && open.iq >= 53 && open.agent >= 48);
  assert.deepEqual(nameOf(build('medium', 'tight')), ['gpt-6.2-sol', 'low']);
  assert.deepEqual(nameOf(build('medium', 'open')), ['gpt-6.2-sol', 'xhigh']);
  assert.deepEqual(build('medium', 'open', true), build('medium', 'tight', true));
  assert.deepEqual(build('easy', 'open'), build('easy', 'tight'));
  const capped = select(piece('build', 'hard', 'open'), row('gpt-6.1-terra', 'medium'), 'codex', { makers: ['codex'] });
  assert.ok(capped && capped.iq >= 53 && capped.agent >= 48, 'a piece above the lead still gets a model that can do it');
});

test('an adviser is stronger than its lead or there is none, except for a lead on this PC', () => {
  const task = piece('advise', 'easy');
  assert.deepEqual((['advise', 'read', 'build', 'review'] as const).map((job) => helper.readOnly(piece(job, 'hard', 'open'))), [true, true, false, false]);
  for (const own of [row('claude-sonnet-5-6', 'medium'), row('gpt-6.2-sol', 'medium')]) {
    const found = select(task, own, own.vendor, { makers: [own.vendor] });
    assert.ok(found && found.vendor === helper.other(own.vendor) && found.iq >= Math.max(53, own.iq) && found.agent >= Math.max(48, own.agent));
    assert.ok(found.iq > own.iq || found.agent > own.agent);
  }
  const cheap: FactorOf = (p) => ({ ...NEUTRAL, m: p.model === 'claude-opus-5-6' ? 0.01 : 1 });
  assert.equal(select(task, row('gpt-6.1-terra', 'low'), 'codex', { factor: cheap })?.model, 'claude-opus-5-6');
  const strongest = PROFILES.find((p) => PROFILES.every((q) => q.iq <= p.iq && q.agent <= p.agent));
  assert.ok(strongest);
  assert.equal(select(task, strongest, strongest.vendor), null);
  assert.equal(select(task, null, 'claude'), null);
  assert.ok(select(task, null, 'local'));
});

test('a word of a call that is not known reads as the usual one', () => {
  assert.deepEqual(helper.pieceOf({}), { job: 'review', kind: 'code', difficulty: 'medium', scope: 'tight' });
  assert.deepEqual(helper.pieceOf({ job: 'read', kind: 'math', difficulty: 'hard', scope: 'OPEN' }), { job: 'read', kind: 'math', difficulty: 'hard', scope: 'tight' });
  assert.equal(helper.pieceOf({ scope: 'open' }).scope, 'open');
});

test('the subagents of an Opus read on Haiku and build below it, and Codex has one default', () => {
  const opus = row('claude-opus-5-6', 'high');
  const team = helper.subagents(opus, 'claude', PROFILES, neutral, false);
  assert.ok(team && team.read.model.includes('haiku'));
  assert.equal('effort' in team.build, false, 'Claude Code takes no effort for its default subagent model');
  assert.ok(PROFILES.some((p) => p.vendor === 'claude' && p.model === team.build.model && p.iq <= opus.iq && p.agent <= opus.agent));
  const codex = helper.subagents(null, 'codex', PROFILES, neutral, false);
  assert.ok(codex && codex.build.model.startsWith('gpt-'));
  assert.deepEqual(codex.read, codex.build);
  assert.equal(helper.subagents(null, 'codex', only('claude'), neutral, false), null);
});

test('a subagent starts on the model its call names, else on its role s', () => {
  const team = { read: { model: 'claude-haiku-5-5', effort: 'low' }, build: { model: 'claude-sonnet-5-6', effort: 'low' } } as const;
  assert.deepEqual(helper.ofCall(team, { subagent_type: 'Explore' }), team.read);
  assert.deepEqual(helper.ofCall(team, { agent_type: 'explorer' }), team.read);
  for (const input of [{ subagent_type: 'general-purpose' }, { model: 'inherit' }, {}]) assert.deepEqual(helper.ofCall(team, input), team.build);
  assert.deepEqual(helper.ofCall(team, { model: 'opus' }), { model: 'opus' });
  assert.equal(helper.ofCall(team, { subagent_type: 'my-reviewer' }), null, "a person's own agent may name its model");
});

test('a model on this PC names only an AI the person named', () => {
  const properties = helper.localTool().inputSchema.properties;
  for (const name of properties.model.enum) {
    const found = helper.named({ model: name }, `Ask ${name}, please`);
    assert.ok(found && PROFILES.some((p) => p.vendor === found[0] && p.model.includes(found[1])), name);
  }
  assert.ok(JSON.stringify(helper.localTool()).length < (JSON.stringify(helper.mcpTool()).length * 2) / 3, 'fewer words to read');
  for (const [model, asked, wanted] of [
    [' ', 'Ask haiku', null],
    ['Haiku 5.5', 'peça ao Haiku5', ['claude', '-haiku-']],
    ['opus', 'Pergunta pro Claude', ['claude', '-opus-']],
    ['codex', 'manda pro ChatGPT', ['codex', '']],
    ['claude', 'Ask Claude Opus to review it', ['claude', '-opus-']],
    ['sonnet', 'Try haiku/sonnet, then antigravity.', ['claude', '-sonnet-']],
    ['antigravity', 'Try haiku/sonnet, then antigravity.', ['gemini', '']],
  ] as const) {
    assert.deepEqual(helper.named({ model }, asked), wanted, model);
  }
  for (const [model, asked] of [
    ['mistral', 'Ask mistral'],
    ['codex', 'Ask haiku'],
    ['haiku', 'Ask Claude Opus to review it'],
    ['opus', 'Fix the opuscule page'],
    ['opus', 'Ask Codex to tidy CLAUDE.md and .claude/skills'],
    ['codex', 'Ask haiku to read src/openai.ts'],
    ['codex', 'Read OPENAI_API_KEY and refactor src/openai/ please'],
  ] as const) {
    assert.throws(() => helper.named({ model }, asked), Refused, `${model}: ${asked}`);
  }
});

test('a call a small model filled in the wrong way is read for what it asks', () => {
  const call = (sent: unknown) => helper.localCall(sent, (name) => name === 'Tests');
  const brief = 'Write the tests';
  const meant = { model: 'haiku', title: 'Tests', job: 'build', brief };
  assert.deepEqual(call({ to: 'haiku', title: 'Tests', job: 'build', brief }), meant);
  assert.deepEqual(call({ to: 'haiku', title: 'Tests', job: 'build', tell: brief, wait: true }), meant);
  assert.deepEqual(call({ to: 'haiku', title: 'Tests', job: 'build', tell: brief, brief: ' ', model: '' }), meant);
  assert.deepEqual(call({ to: 'helper', brief }), { brief });
  assert.deepEqual(call({ to: 'mistral', brief }), { model: 'mistral', brief });
  for (const control of [{ to: 'Tests', answer: 'Yes' }, { to: 'Tests', wait: true }, { to: 'Tests', tell: 'Stop' }, { to: 'Tests', answer: 'Yes', brief }]) {
    assert.deepEqual(call(control), control, 'for a helper at work');
  }
});

test('the tool names no maker, has no composition at its top and asks for nothing by schema', () => {
  assert.ok(helper.mcpTool().description.length < 900);
  const text = JSON.stringify(helper.codexTool()).toLowerCase();
  for (const name of ['claude', 'anthropic', 'codex', 'openai', 'chatgpt', 'gemini', 'google', 'fable', 'opus', 'sonnet', 'haiku', 'gpt-', 'astra', 'terra', 'luna']) {
    assert.ok(!text.includes(name), name);
  }
  for (const { inputSchema } of [helper.codexTool(), helper.teamCodexTool()]) for (const word of ['anyOf', 'oneOf', 'allOf']) assert.ok(!(word in inputSchema));
  const { properties, ...top } = helper.mcpTool().inputSchema as { properties: Record<string, Record<string, unknown>> };
  assert.ok(!('required' in top));
  assert.equal(properties.scope?.default, 'tight');
  assert.deepEqual(properties.job?.enum, ['read', 'build', 'review', 'advise']);
});

test('a brief becomes the piece its helper reads, and an empty one is no piece', () => {
  assert.equal(helper.workerPrompt({ title: 'x', brief: '  ' }, false), null);
  assert.ok(helper.workerPrompt({ title: 'Check', brief: 'Look at a.rs.' }, false)?.endsWith('Task: Check\n\nLook at a.rs.'));
  assert.ok(helper.workerPrompt({ brief: 'x' }, false)?.endsWith('Task: A piece of work\n\nx'));
  const advice = helper.workerPrompt({ job: 'advise', brief: 'Why does the approach fail?' }, false) ?? '';
  for (const words of ['change no file', 'approach you recommend', 'main risk', 'what to check', '1,200 characters']) assert.ok(advice.includes(words), words);
  for (const [input, team] of [[{ brief: 'Check the film.' }, true], [{ brief: 'Check the film.', job: 'review' }, false]] as const) {
    const text = helper.workerPrompt(input, team) ?? '';
    assert.ok(text.includes(helper.SUBSTANCE) && text.indexOf(helper.SUBSTANCE) < text.indexOf('Check the film'));
    assert.equal(text.includes('ask the lead with team'), team);
  }
  for (const job of ['read', 'build', 'advise']) assert.ok(!helper.workerPrompt({ brief: 'Do it.', job }, true)?.includes(helper.SUBSTANCE), job);
});

test('the other AI gets the words of the person beside the brief of a model on this PC', () => {
  assert.ok(helper.withRequest('Fix the page', 'Do it.').endsWith('<person_request>\nFix the page\n</person_request>'));
  const long = helper.withRequest(`BEGIN ${'é'.repeat(24_000)}`, 'Do it.');
  assert.ok(long.includes(`<person_request>\n[earlier words left out]\n${'é'.repeat(24_000)}\n`) && !long.includes('BEGIN'));
});

test('a report says why a helper stopped and what it was not allowed to do', () => {
  assert.deepEqual(helper.report(true, ' Fine. ', [], null), { ok: true, text: 'Fine.' });
  assert.deepEqual(helper.report(true, 'Read it.', ['Bash', 'Edit'], null), {
    ok: true,
    text: "Read it.\n\nThe helper was not allowed to use these without the person's approval, so it did not: Bash, Edit.",
  });
  assert.deepEqual(helper.report(false, '', [], 'error.quotaOut'), { ok: false, text: 'The helper stopped: that AI has no quota left right now (error.quotaOut).' });
  assert.match(helper.report(false, '', [], 'api_error').text, /^The helper stopped: that AI's service answered with an error, .*start it once more .*\(api_error\)\.$/);
  assert.deepEqual(helper.report(false, 'Half.', [], ''), { ok: false, text: 'Half.\n\nThe helper stopped before it finished: it ended without a report.' });
  assert.deepEqual(helper.report(true, '', [], null), { ok: false, text: 'The helper stopped: it ended without a report.' });
  assert.equal(helper.toldNote([' Use blue. ', 'Now']), '\n\nWhile it worked, the person wrote to the helper: "Use blue."; "Now".');
});

test('the files of a brief are found without opening them', () => {
  assert.deepEqual(helper.briefFiles('Change `engine/a.rs:12`, ui/b.ts and engine/a.rs. Keep https://example.test out. Read E:\\work\\config.toml.'), [
    'engine/a.rs', 'ui/b.ts', 'E:\\work\\config.toml',
  ]);
  assert.deepEqual(helper.briefFiles('Change Makefile and .gitignore. Also `scripts/check`, `./.env:2`, [.dockerignore], and Makefile.'), [
    'Makefile', '.gitignore', 'scripts/check', './.env', '.dockerignore',
  ]);
  assert.deepEqual(helper.briefFiles(',engine/a.rs; ;Makefile `..` ../ ./'), ['engine/a.rs', 'Makefile']);
  assert.deepEqual(helper.briefFiles('Review the changes and report.'), []);
});

test('skills are names, each once', () => {
  assert.equal(helper.requestedSkills({}), null);
  assert.equal(helper.requestedSkills({ skills: [] }), null);
  assert.deepEqual(helper.requestedSkills({ skills: [' a ', 'a', 'b'] }), ['a', 'b']);
  assert.throws(() => helper.requestedSkills({ skills: 'a' }), Refused);
});

const savedIn = (root: string, short: string): string => readFileSync(join(root, short.split('\n').at(-1)?.replace('Full report: ', '') ?? ''), 'utf8');

test('a long report is shortened at a sentence and kept whole on disk', async () => {
  const root = temporaryFolder('helper-report');
  assert.equal(await helper.shortReport(root, 'é'.repeat(2000), false), 'é'.repeat(2000));
  assert.equal(existsSync(join(root, '.faber')), false, 'a short one is not saved');
  const full = `${'a'.repeat(1000)}.\n\n${'b'.repeat(1500)}`;
  const short = await helper.shortReport(root, full, false);
  assert.ok(short.startsWith(`${'a'.repeat(1000)}.\nThe helper stopped or failed.\nFull report: .faber/verify/helper-`));
  assert.equal(savedIn(root, short), full);
  assert.equal(readFileSync(join(root, '.faber/verify/.gitignore'), 'utf8'), '*\n');
  for (const mark of ['?', '!']) assert.ok((await helper.shortReport(root, `${'é'.repeat(99)}${mark} `.repeat(25), true)).split('\n')[0]?.endsWith(mark));
  const blocked = join(root, 'blocked');
  writeFileSync(blocked, 'file');
  const missing = await helper.shortReport(blocked, full, false);
  assert.ok(missing.length < 2000 && missing.includes('could not be saved') && missing.includes('stopped or failed'));
});

test('a change kept for reviewers pushes out older changes and no report', async () => {
  const root = temporaryFolder('helper-changes');
  const full = 'é'.repeat(2500);
  const report = await helper.shortReport(root, full, true);
  for (let i = 0; i < 25; i += 1) assert.match((await saveBeside(root, 'changes', `change ${i}`)) ?? '', /^\.faber\/verify\/changes-/);
  assert.equal(savedIn(root, report), full);
  assert.equal(readdirSync(join(root, '.faber/verify')).filter((name) => name.startsWith('changes-')).length, 3);
});

test('only the newest twenty reports stay, and no other file goes', async () => {
  const root = temporaryFolder('helper-logs');
  const dir = join(root, '.faber/verify');
  mkdirSync(join(dir, 'helper-directory.log'), { recursive: true });
  const old = (i: number) => join(dir, `helper-${String(i).padStart(32, '0')}.log`);
  for (let i = 0; i < 23; i += 1) {
    writeFileSync(old(i), 'old report');
    utimesSync(old(i), 100 + i, 100 + i);
  }
  const others = ['verify-001.log', 'other.log', 'helper-note.txt'];
  for (const name of others) writeFileSync(join(dir, name), 'keep');
  const full = 'é'.repeat(2500);
  assert.equal(savedIn(root, await helper.shortReport(root, full, true)), full);
  for (let i = 0; i < 23; i += 1) assert.equal(existsSync(old(i)), i >= 4, `log ${i}`);
  for (let i = 0; i < 25; i += 1) assert.equal(savedIn(root, await helper.shortReport(root, full, true)), full);
  for (const name of others) assert.equal(readFileSync(join(dir, name), 'utf8'), 'keep');
  assert.ok(statSync(join(dir, 'helper-directory.log')).isDirectory());
  assert.equal(readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && /^helper-.*\.log$/.test(e.name)).length, 20);
});
