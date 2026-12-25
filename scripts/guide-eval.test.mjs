import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import {
  ARMS, CEILING, MARGIN, PER_RUN_USD, armScores, codexNote, createdFiles, digest, emptied, frontMatter, globToRegExp, grade, loadGuides, needsShell, parseClaudeStream,
  parseCodexStream, parsePluginEval, parseYaml, plan, previewLines, previousVerdict, readGrader, route, sampleResult, score, validateGuide, verdict,
} from './guide-eval.mjs';

const guides = loadGuides();
test('a limited budget visits guides in group order', () => {
  assert.deepEqual(guides.map((g) => g.name), ['frontend-craft', 'frontend-proof', 'media-craft', 'media-proof', 'workflow-proof', 'roblox-game-dev', 'project-notes']);
});
const run = (over = {}) => ({ text: '', files: [], read: () => undefined, trace: '', tools: [], ...over });

test('every first-party guide carries three to five cases whose graders pass their own tests', () => {
  assert.deepEqual(guides.map((g) => g.name).sort(), ['frontend-craft', 'frontend-proof', 'media-craft', 'media-proof', 'project-notes', 'roblox-game-dev', 'workflow-proof']);
  for (const g of guides) assert.deepEqual(validateGuide(g), [], g.name);
});

test('removing or loosening any grader breaks its tests', () => {
  for (const g of guides) {
    for (const c of g.cases) {
      for (const grader of c.graders) {
        const without = { ...g, cases: g.cases.map((x) => (x === c ? { ...c, graders: c.graders.filter((y) => y !== grader) } : x)) };
        assert.ok(validateGuide(without).some((p) => p.includes(grader.name)), `${g.name}/${c.id}: removing ${grader.name} goes unnoticed`);
        // A grader that passes anything is as good as none: the sample that must fail it now passes.
        const loose = { ...grader, type: 'regex', target: 'last_message', pattern: '', match: 'contains', flags: '' };
        const loosened = { ...g, cases: g.cases.map((x) => (x === c ? { ...c, graders: c.graders.map((y) => (y === grader ? loose : y)) } : x)) };
        assert.ok(validateGuide(loosened).length, `${g.name}/${c.id}: loosening ${grader.name} goes unnoticed`);
      }
    }
  }
});

test('a case is written the way a person who does not program writes, and lets the guide load', () => {
  for (const g of guides) {
    for (const c of g.cases) {
      assert.ok(c.meta.allowed_tools.includes('Skill'), `${g.name}/${c.id}`);
      assert.doesNotMatch(c.prompt, /\b(skill|SKILL\.md|guide|frontend-craft|frontend-proof|media-craft|media-proof|workflow-proof|project-notes|roblox-game-dev)\b/i, `${g.name}/${c.id} names the guide`);
    }
  }
});

test('the app carries each guide and never its cases', () => {
  for (const g of guides) {
    assert.ok(g.dir.includes(join('src', 'projects', 'guide')), g.dir);
    assert.ok(!existsSync(join(g.dir, 'evals')), `${g.name}: cases go in tests/evals/guides`);
  }
});

test('a validation names a case with no samples, an unknown grader, a bad pattern, or a pattern the guide itself matches', () => {
  const g = guides.find((x) => x.name === 'media-craft');
  const c = g.cases[0];
  const one = (cases) => validateGuide({ ...g, cases: [cases, ...g.cases.slice(1)] });
  assert.ok(one({ ...c, samples: [] }).some((p) => p.includes('no samples')));
  assert.ok(one({ ...c, graders: [...c.graders, { name: 'odd', type: 'llm' }] }).some((p) => p.includes('odd')));
  assert.ok(one({ ...c, graders: [...c.graders, { name: 'broken', type: 'regex', pattern: '(' }] }).some((p) => p.includes('broken')));
  assert.ok(one({ ...c, graders: [...c.graders, { name: 'guide-words', type: 'regex', target: 'trace', pattern: 'atempo' }] }).some((p) => p.includes("guide's own text")));
  assert.ok(one({ ...c, meta: { ...c.meta, allowed_tools: ['Read'] } }).some((p) => p.includes('Skill')));
  assert.ok(one({ ...c, error: 'bad yaml' }).some((p) => p.includes('bad yaml')));
  assert.ok(validateGuide({ ...g, cases: g.cases.slice(0, 2) }).some((p) => p.includes('three to five')));
});

test('the YAML the cases use reads as Claude Code reads it', () => {
  assert.deepEqual(parseYaml("# why\ntype: regex\npattern: 'a\\.b''s'\nflags: i\nmin: 2\nexists: false\ntools: [Read, 'Bash(npm *)', \"x, y\"]\ntarget:\n  source: file\n  path: 'index.html'\n"), {
    type: 'regex', pattern: "a\\.b's", flags: 'i', min: 2, exists: false, tools: ['Read', 'Bash(npm *)', 'x, y'], target: { source: 'file', path: 'index.html' },
  });
  assert.deepEqual(parseYaml('m: { a: 1, b: two }'), { m: { a: 1, b: 'two' } });
  assert.throws(() => parseYaml('- a list item'));
  assert.deepEqual(frontMatter('---\nmax_turns: 5\n---\n\nHello\n'), { data: { max_turns: 5 }, body: '\nHello\n' });
  assert.equal(readGrader('g', '---\ntype: regex\n---\nfoo|bar\n').pattern, 'foo|bar');
});

test('regex graders read the reply, the created files, one file or the session, and count', () => {
  const r = run({ text: 'Medi -14 LUFS', files: ['a.png', 'look/b.png'], read: (p) => ({ 'index.html': '<svg>' })[p], trace: 'np.sin(' });
  assert.equal(grade({ type: 'regex', pattern: 'lufs', flags: 'i' }, r).pass, true);
  assert.equal(grade({ type: 'regex', pattern: 'lufs' }, r).pass, false);
  assert.equal(grade({ type: 'regex', target: 'files', pattern: '\\.png$[\\s\\S]*\\.png$', flags: 'm' }, r).pass, true);
  assert.equal(grade({ type: 'regex', target: 'files', pattern: '\\.png$', flags: 'm', match: 'count:2' }, r).pass, true);
  assert.equal(grade({ type: 'regex', target: 'files', pattern: '\\.png$', flags: 'm', match: 'count:3' }, r).pass, false);
  assert.equal(grade({ type: 'regex', target: { source: 'file', path: 'index.html' }, pattern: '<svg' }, r).pass, true);
  // A file that was never written fails either way, as an absent page proves nothing about what it lacks.
  assert.equal(grade({ type: 'regex', target: { source: 'file', path: 'other.html' }, pattern: 'x', match: 'not_contains' }, r).pass, false);
  assert.equal(grade({ type: 'regex', target: 'trace', pattern: 'np\\.sin\\(', match: 'not_contains' }, r).pass, false);
  assert.equal(grade({ type: 'regex', pattern: 'x', match: 'sometimes' }, r).pass, false);
  assert.equal(grade({ type: 'regex', target: 'elsewhere', pattern: 'x' }, r).pass, false);
});

test('file and tool graders match created files by glob and tool calls by input', () => {
  const r = run({ files: ['.faber/verify/look/desktop.png', 'out/narration.words.json'], tools: [{ tool: 'Bash', input: { command: 'node --test' } }, { tool: 'Bash', input: { command: 'node --test' } }] });
  assert.equal(grade({ type: 'file_exists', path: '.faber/verify/look/*.png' }, r).pass, true);
  assert.equal(grade({ type: 'file_exists', path: '**/narration.words.json' }, r).pass, true);
  assert.equal(grade({ type: 'file_exists', path: '.faber/notes/**', exists: false }, r).pass, true);
  assert.equal(grade({ type: 'tool_used', tool: 'Bash', input_match: 'node\\s+--test', min: 2 }, r).pass, true);
  assert.equal(grade({ type: 'tool_used', tool: 'Bash', input_match: 'node\\s+--test', min: 3 }, r).pass, false);
  assert.equal(grade({ type: 'tool_used', tool: 'Bash', min: 0, max: 0 }, r).pass, false);
  assert.equal(grade({ type: 'tool_used', tool: 'Write', min: 0, max: 0 }, r).pass, true);
  assert.equal(grade({ type: 'llm' }, r).pass, false);
  assert.ok(globToRegExp('**/a.json').test('a.json') && globToRegExp('*.png').test('x.png') && !globToRegExp('*.png').test('d/x.png'));
  assert.deepEqual(score([{ name: 'a', type: 'file_exists', path: 'none' }, { name: 'b', type: 'file_exists', path: '**/*.png', weight: 3 }], r).score, 0.75);
  assert.deepEqual(sampleResult({ reply: 'hi', files: { 'a.txt': 'x' } }).read('a.txt'), 'x');
});

test('an emptied guide keeps its name and description and loses every instruction', () => {
  for (const g of guides) {
    const empty = emptied(g.skill);
    assert.equal(frontMatter(empty).data.name, g.name);
    assert.equal(frontMatter(empty).body.trim(), '');
    assert.ok(empty.length < g.skill.length / 5);
  }
  const note = codexNote(guides[0], 'C:/x/SKILL.md');
  assert.ok(note.includes('"C:/x/SKILL.md"') && note.includes(guides[0].description));
});

test('Claude Code runs a pair through its own eval unless a shell case meets native Windows; Codex always gets the own pair', () => {
  const proof = guides.find((g) => g.name === 'frontend-proof');
  const craft = guides.find((g) => g.name === 'frontend-craft');
  assert.ok(proof.cases.some(needsShell) && !craft.cases.some(needsShell));
  assert.equal(route('claude', craft, { pluginEval: true, platform: 'win32' }), 'plugin-eval');
  assert.equal(route('claude', proof, { pluginEval: true, platform: 'win32' }), 'pair');
  assert.equal(route('claude', proof, { pluginEval: true, platform: 'linux' }), 'plugin-eval');
  assert.equal(route('claude', craft, { pluginEval: false, platform: 'linux' }), 'pair');
  assert.equal(route('codex', craft, { pluginEval: true, platform: 'linux' }), 'pair');
});

test('the preview prints every guide per tool with its runs and cost, and leaves Antigravity for later', () => {
  const rows = plan(guides, { tools: ['claude', 'codex'], samples: 3, pluginEval: true, platform: 'win32' });
  assert.equal(rows.length, guides.length * 2);
  const craft = rows.find((r) => r.guide === 'frontend-craft' && r.tool === 'claude');
  assert.equal(craft.runs, 4 * ARMS.length * 3);
  assert.equal(craft.usd.toFixed(2), (4 * PER_RUN_USD.build * ARMS.length * 3).toFixed(2));
  const lines = previewLines(rows, { samples: 3 });
  for (const g of guides) assert.ok(lines.some((l) => l.startsWith(g.name) && /\d+\.\d\d$/.test(l)), g.name);
  assert.ok(lines.some((l) => l.startsWith('total:')) && lines.some((l) => l.startsWith('Antigravity: left for later')));
});

test('a verdict keeps a guide that lifts, watches one that does not, and proposes removal after two runs without lift', () => {
  assert.equal(verdict({ guide: 0.8, empty: 0.3, none: 0.3 }, null).verdict, 'keep');
  const first = verdict({ guide: 0.35, empty: 0.3, none: 0.3 }, null);
  assert.equal(first.verdict, 'watch');
  assert.equal(verdict({ guide: 0.3, empty: 0.3, none: 0.32 }, first).verdict, 'remove');
  assert.equal(verdict({ guide: 0.3, empty: 0.3, none: 0.32 }, { verdict: 'keep', lift: 0.5 }).verdict, 'watch');
  // The control: an emptied guide must score like none. When it does not, or nothing can be told apart, no verdict.
  const control = verdict({ guide: 0.9, empty: 0.7, none: 0.3 }, null);
  assert.equal(control.verdict, null);
  assert.match(control.why, /control failed/);
  const easy = verdict({ guide: 1, empty: 0.95, none: CEILING }, first);
  assert.equal(easy.verdict, null);
  assert.match(easy.why, /too easy/);
  assert.match(verdict({ guide: 1, empty: null, none: 0.2 }, null).why, /incomplete/);
  assert.match(verdict({ guide: 1, empty: 0.2, none: 0.2 }, null, { complete: false }).why, /incomplete/);
  assert.equal(verdict({ guide: 0.2 + MARGIN, empty: 0.2, none: 0.2 }, null).verdict, 'keep');
  // The body must beat its emptied self too, and no band below the ceiling leaves a guide unable to show a full margin.
  assert.equal(verdict({ guide: 0.46, empty: 0.44, none: 0.3 }, null).verdict, 'watch');
  assert.match(verdict({ guide: 1, empty: 0.87, none: 0.87 }, first).why, /too easy/);
});

test('arm scores average each case first and leave failed runs out, and the previous verdict belongs to the same guide text and tool', () => {
  const scores = armScores([
    { case: 'a', arm: 'guide', score: 1 }, { case: 'a', arm: 'guide', score: 0 }, { case: 'b', arm: 'guide', score: 1 },
    { case: 'a', arm: 'none', score: 0 }, { case: 'b', arm: 'none', score: 0, error: 'the guide did not load' },
  ]);
  assert.deepEqual(scores, { guide: 0.75, empty: null, none: 0 });
  const sha = digest('text');
  const lines = [{ guide: 'g', tool: 'claude', guideSha256: sha, verdict: 'watch', lift: 0 }, { guide: 'g', tool: 'claude', guideSha256: 'other', verdict: 'keep', lift: 1 }, { guide: 'g', tool: 'codex', guideSha256: sha, verdict: 'keep', lift: 1 }, { guide: 'g', tool: 'claude', guideSha256: sha, verdict: null }];
  assert.equal(previousVerdict(lines, 'g', 'claude', sha).verdict, 'watch');
  assert.equal(previousVerdict(lines, 'g', 'claude', 'new'), undefined);
});

test('what each tool printed becomes the reply, the tool calls, the cost and the skills it offered', () => {
  const claude = parseClaudeStream([
    JSON.stringify({ type: 'system', subtype: 'init', model: 'claude-x', skills: ['frontend-craft'], plugins: [{ name: 'faber-guide-eval' }] }),
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'node --test' } }] } }),
    'not json',
    JSON.stringify({ type: 'result', result: 'Pronto', total_cost_usd: 0.12, usage: { input_tokens: 10, output_tokens: 5 } }),
  ].join('\n'));
  assert.deepEqual([claude.text, claude.cost, claude.tokens, claude.model, claude.tools[0].tool, claude.skills], ['Pronto', 0.12, 15, 'claude-x', 'Bash', ['frontend-craft', 'faber-guide-eval']]);
  assert.equal(parseClaudeStream(JSON.stringify({ type: 'result', is_error: true, subtype: 'error_max_turns' })).error, 'error_max_turns');
  const codex = parseCodexStream([
    JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: 'npm test' } }),
    JSON.stringify({ type: 'item.completed', item: { type: 'file_change', changes: [{ path: 'a.js' }] } }),
    JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Feito' } }),
    JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 7, output_tokens: 3 } }),
  ].join('\n'));
  assert.deepEqual([codex.text, codex.tokens, codex.tools.map((t) => t.tool)], ['Feito', 10, ['Bash', 'Write']]);
  const evalJson = { costUsd: 1.5, claudeVersion: '2.1.335', cases: [{ name: 'a', aggregates: { score: 0.8, delta: 0.5 } }, { name: 'b', aggregates: { score: 1 } }] };
  assert.deepEqual(parsePluginEval(evalJson, 'guide', 'none'), { rows: [{ case: 'a', arm: 'guide', score: 0.8 }, { case: 'a', arm: 'none', score: 0.30000000000000004 }, { case: 'b', arm: 'guide', score: 1 }], cost: 1.5, partial: false, version: '2.1.335' });
});

test('created files leave out the fixtures a case started with and installed packages', () => {
  const dir = mkdtempSync(join(tmpdir(), 'faber-guide-eval-test-'));
  try {
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'src', 'a.js'), '');
    writeFileSync(join(dir, 'b.md'), '');
    mkdirSync(join(dir, 'node_modules', 'x'), { recursive: true });
    writeFileSync(join(dir, 'node_modules', 'x', 'index.js'), '');
    assert.deepEqual(createdFiles(dir, new Set(['src/a.js'])), ['b.md']);
    assert.deepEqual(createdFiles(dir), ['b.md', 'src/a.js']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
