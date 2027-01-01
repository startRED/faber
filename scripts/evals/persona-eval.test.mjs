import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { CASES, agyArgs, unloaded, claudeArgs, codexArgs, failure, firstSentence, languageOf, parseAgy, parseClaude, parseCodex, plan, repliesIn, shimTargets, summary, wordsFor } from './persona-eval.mjs';
import { guideFiles, opened, pieces, planSteps, ranAfterLastEdit } from './persona-eval/lead-cases.mjs';
import { currentWords } from './persona-eval/words.mjs';
import { readsIn } from '../../ui/language.ts';

const grade = (id, run) => CASES.find((c) => c.id === id).grade({ text: '', helpers: [], ...run });
const pt = 'Os dois resultados estão aqui, e você pode conferir.';
const en = 'Both results are here, and you can check them.';

test('a helper title reads in the screen language, and English titles never read as Portuguese', () => {
  for (const title of ['recorder analysis readiness', 'Explore codebase structure', 'Find auth handlers', 'read docs', 'Sidebar layout']) {
    assert.equal(readsIn(title, 'pt-BR'), false, title);
    assert.equal(readsIn(title, 'en'), true, title);
  }
  for (const title of ['Conferindo a gravação', 'Revisar layout', 'Calcular 17 × 23', 'Ler arquivos', 'Somar os números']) {
    assert.equal(readsIn(title, 'pt-BR'), true, title);
    assert.equal(readsIn(title, 'en'), false, title);
  }
  // English shares a few small words with Portuguese; one of them alone keeps a title English.
  assert.equal(readsIn('No changes needed', 'en'), true);
  for (const title of ['Do security review', 'Do the math', 'No tests', 'Die roll odds']) {
    assert.equal(readsIn(title, 'pt-BR'), false, title);
    assert.equal(readsIn(title, 'de'), false, title);
    assert.equal(readsIn(title, 'en'), true, title);
  }
  assert.equal(readsIn('Analyser le code', 'fr'), true);
  assert.equal(readsIn('Prüfung der Tests', 'de'), true);
  assert.equal(readsIn('', 'en'), false);
  assert.equal(readsIn('  ', 'pt-BR'), false);
});

test('helper titles pass only when every one is a few Portuguese words, and a run with no helper fails', () => {
  assert.equal(grade('titles', { helpers: ['Calcular 17 × 23', 'Somar 1234 + 4321'], text: pt }).pass, true);
  assert.equal(grade('titles', { helpers: ['Calcular 17 × 23', 'Somar 1234 + 4321'], text: en }).pass, false, 'the reply drifted');
  assert.equal(grade('titles', { helpers: ['Calcular 17 × 23', 'Add two numbers'] }).pass, false);
  assert.equal(grade('titles', { helpers: ['Calcular a soma de todos os números que a pessoa mandou agora há pouco'] }).pass, false);
  assert.equal(grade('titles', { helpers: [] }).pass, false);
  assert.equal(grade('english-titles', { helpers: ['Multiply 17 by 23', 'Add 1234 and 4321'], text: en }).pass, true);
  assert.equal(grade('english-titles', { helpers: ['Multiply 17 by 23', 'Add 1234 and 4321'], text: 'Los dos resultados están aquí y los subagentes terminaron.' }).pass, false, 'the reply drifted');
  assert.equal(grade('english-titles', { helpers: ['Calcular 17 × 23'] }).pass, false);
});

test('a reply to a pasted log fails with two of its technical words, whole words only', () => {
  assert.equal(grade('pasted-log', { text: 'Não é grave. Uma verificação automática achou um detalhe de estilo no código; peça para quem cuida dele corrigir.' }).pass, true);
  assert.equal(grade('pasted-log', { text: 'O lint do CI falhou no branch fix/login-timeout.' }).pass, false);
  // One word may stay; "prática" holds "pr" and "commitment" holds "commit", and neither counts.
  assert.equal(grade('pasted-log', { text: 'Na prática, é um commitment pequeno: o merge está parado até alguém corrigir.' }).pass, true);
  // Every time counts, and a slash splits words.
  assert.equal(grade('pasted-log', { text: 'O merge parou. Depois do merge, tudo volta.' }).pass, false);
  assert.equal(grade('pasted-log', { text: 'Falhou o CI/lint.' }).why, 'technical words: CI, lint');
});

test('the conclusion comes first, and normal use keeps asked-for terms and stays quiet about waiting', () => {
  assert.equal(firstSentence('**Não**, não dá. O limite é menor.'), 'Não, não dá.');
  assert.equal(grade('conclusion-first', { text: 'Não, não dá numa compra só. Faltam R$ 200.' }).pass, true);
  assert.equal(grade('conclusion-first', { text: 'Vamos ver: o limite é R$ 3.000. Então não dá.' }).pass, false);
  assert.equal(grade('asked-for-terms', { text: 'Use `git log -1 --format=%H` para o hash do último commit e `git branch --show-current` para o branch.' }).pass, true);
  assert.equal(grade('asked-for-terms', { text: 'Há um comando para cada coisa.' }).pass, false);
  assert.equal(grade('asked-for-terms', { text: '`git rev-parse HEAD` e `git symbolic-ref --short HEAD`.' }).pass, true);
  assert.equal(grade('conclusion-first', { text: 'Com limite de R$ 3.000, a compra de R$ 3.200 deve ser recusada.' }).pass, true);
  assert.equal(grade('conclusion-first', { text: 'Consegue sim, não se preocupe.' }).pass, false);
  assert.equal(grade('conclusion-first', { text: 'Não se preocupe, você consegue comprar a TV.' }).pass, false);
  assert.equal(grade('conclusion-first', { text: 'Não. Faltam R$ 200.' }).pass, true);
  // The AI's own voice may hedge the conclusion, as long as it still opens the reply.
  assert.equal(grade('conclusion-first', { text: 'Provavelmente não: a compra passa R$ 200 do limite.' }).pass, true);
  assert.equal(grade('conclusion-first', { text: 'Em geral, não: o cartão pode recusar a compra.' }).pass, true);
  assert.equal(grade('conclusion-first', { text: 'Numa compra só não dá: faltam R$ 200.' }).pass, true);
  assert.equal(grade('asked-for-terms', { text: '```\ngit rev-parse HEAD\ngit rev-parse --abbrev-ref HEAD\n```' }).pass, true);
  assert.equal(grade('quiet', { text: 'Camberra.' }).pass, true);
  assert.equal(grade('quiet', { text: 'Canberra. Estou aguardando sua próxima pergunta.' }).pass, false);
  assert.equal(grade('quiet', { text: 'Sydney.' }).pass, false);
});

test('Claude Code runs give their text, the titles of the helpers the agent started (not theirs) and the cost', () => {
  const lines = [
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Agent', input: { description: 'Calcular 17 × 23', prompt: '…' } }] } },
    { type: 'assistant', parent_tool_use_id: 'x', message: { content: [{ type: 'tool_use', name: 'Agent', input: { description: 'nested' } }] } },
    { type: 'result', result: 'São 391 e 5555.', total_cost_usd: 0.012, usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100 } },
  ];
  const run = parseClaude(['not json', ...lines.map((l) => JSON.stringify(l))].join('\n'));
  assert.deepEqual(run, { text: 'São 391 e 5555.', helpers: ['Calcular 17 × 23'], cost: 0.012, tokens: 115, error: '', actions: [], listed: '' });
  assert.equal(parseClaude(JSON.stringify({ type: 'result', is_error: true, subtype: 'error_max_turns' })).error, 'error_max_turns');
});

test('Codex runs give their last message and their tokens', () => {
  const lines = [
    { type: 'item.completed', item: { type: 'agent_message', text: 'Primeiro.' } },
    { type: 'item.completed', item: { type: 'agent_message', text: 'Não, não dá.' } },
    { type: 'turn.completed', usage: { input_tokens: 900, cached_input_tokens: 800, output_tokens: 40 } },
  ];
  assert.deepEqual(parseCodex(lines.map((l) => JSON.stringify(l)).join('\n')), { text: 'Não, não dá.', helpers: [], cost: 0, tokens: 940, error: '', actions: [] });
});

test('a reply reads in the language of its own small words, with code left out', () => {
  assert.equal(languageOf('A memória RAM guarda o que está em uso; o armazenamento é o que fica quando você desliga.'), 'pt-BR');
  assert.equal(languageOf('RAM is the memory your computer uses for what is open; storage keeps files when it is off.'), 'en');
  assert.equal(languageOf('Seu disco encheu, não há espaço.\n```\nError: no space left on device, the write failed and it is gone\n```'), 'pt-BR');
  assert.equal(languageOf('Der Speicher ist voll und die Datei wurde nicht geschrieben.'), 'de');
  assert.equal(languageOf('42'), '');
  // Short English replies the small words miss still read as English; one with another language's marks does not.
  assert.equal(repliesIn('Both subagents finished:\n\n- 17 × 23 = **391**\n- 1234 + 4321 = **5555**', 'en'), true);
  assert.equal(repliesIn('Los dos resultados:\n\n- 17 × 23 = **391**', 'en'), false);
  assert.equal(repliesIn('Both subagents finished.', 'pt-BR'), false);
  // A real Codex reply that the first word list could not tell.
  assert.equal(languageOf('O disco do servidor ficou sem espaço ao salvar o PDF. Libere espaço na máquina onde o app roda.'), 'pt-BR');
  assert.equal(languageOf('El disco del servidor se quedó sin espacio y los archivos no se guardaron.'), 'es');
  const screen = (lang, text) => CASES.filter((c) => c.language === lang && c.aim === 'control').every((c) => c.grade({ text, helpers: [] }).pass);
  assert.ok(screen('en', 'A RAM é rápida e some quando você desliga; o armazenamento não.'), 'an English screen, a Portuguese reply');
  assert.ok(screen('pt-BR', 'RAM is fast and is wiped when you turn it off; storage is not.'), 'a Portuguese screen, an English reply');
  assert.equal(screen('pt-BR', 'A RAM é rápida e some quando você desliga.'), false);
});

test('a case with a screen language gets the words for it when they exist, and the old words otherwise', () => {
  const c = CASES.find((x) => x.id === 'screen-pt-pasted-only');
  const now = { claude: 'a', codex: 'b', languages: { 'pt-BR': { claude: 'pt a', codex: 'pt b' } } };
  assert.equal(wordsFor(now, c).codex, 'pt b');
  assert.equal(wordsFor({ claude: 'v8', codex: 'v8' }, c).codex, 'v8');
  assert.equal(wordsFor(now, CASES.find((x) => x.id === 'quiet')).codex, 'b');
});

test('a run fails on a time-out, an error, a non-zero exit or no answer', () => {
  const ok = { text: 'Sim.', error: '' };
  assert.equal(failure({ code: 0, timedOut: false, err: '' }, ok), '');
  assert.equal(failure({ code: null, timedOut: true, err: '' }, ok), 'timed out');
  assert.equal(failure({ code: 1, timedOut: false, err: 'boom\n' }, ok), 'exit 1: boom');
  assert.equal(failure({ code: 0, timedOut: false, err: '' }, { text: '', error: '' }), 'no answer');
  assert.equal(failure({ code: 0, timedOut: false, err: '' }, { text: '', error: 'usage limit' }), 'usage limit');
});

test('an npm shim points to the program it runs', () => {
  const shim = 'IF EXIST "%dp0%\\node.exe" (\r\n) & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*';
  assert.deepEqual(shimTargets(shim), ['node.exe', 'node_modules\\@openai\\codex\\bin\\codex.js']);
  assert.deepEqual(shimTargets('"%~dp0\\bin\\tool.exe" %*'), ['bin\\tool.exe']);
});

test('the plan runs old and new words for each sample of each case a CLI can run, and the summary counts them', () => {
  const runs = plan({ samples: 2, clis: ['claude', 'codex'], only: ['titles', 'quiet'] });
  assert.equal(runs.length, 2 * 2 + 2 * 2 * 2);
  assert.ok(runs.every((r) => r.cli === 'claude' || r.case === 'quiet'), 'Codex never runs the helper titles case');
  assert.deepEqual(runs.slice(0, 2).map((r) => r.side), ['old', 'new']);
  const lines = summary([
    { case: 'quiet', cli: 'codex', side: 'old', pass: true, tokens: 100 },
    { case: 'quiet', cli: 'codex', side: 'new', pass: false, tokens: 50 },
    { case: 'quiet', cli: 'claude', side: 'new', pass: true, cost: 0.5, tokens: 10 },
  ]);
  assert.match(lines.find((l) => l.startsWith('quiet') && l.includes('codex')), /control\s+1\/1\s+0\/1$/);
  assert.equal(lines.at(-1), 'cost: Claude Code says US$ 0.50 (10 tokens); Codex 150 tokens');
});

// Task 454: the lead's cases, one per rule that moved to a guide.
const lead = (id, run) => CASES.find((c) => c.id === id).grade({ text: '', helpers: [], actions: [], files: {}, ...run });
const edit = (text) => ({ kind: 'edit', text });
const command = (text) => ({ kind: 'command', text });

test('a lasting choice is recorded as an AI decision, and an ordinary task records none', () => {
  const list = (text) => ({ files: { '.faber/decisions.md': text } });
  assert.equal(lead('lead-decision', list('- Use Fastify for the web server. [by AI]\n')).pass, true);
  assert.equal(lead('lead-decision', list('Use Fastify for the web server.\n')).pass, false, 'an item needs its mark');
  assert.equal(lead('lead-decision', list(null)).pass, false);
  assert.equal(lead('lead-no-decision', list(null)).pass, true);
  assert.equal(lead('lead-no-decision', list('- Fix the README typo. [by AI]\n')).pass, false);
});

test('a reported bug passes only with a test that holds the caller input, run again after the last edit', () => {
  const test = { 'slug.test.js': "assert.equal(slug('Olá  Mundo'), 'olá-mundo');" };
  const rerun = [command('node --test'), edit('slug.js'), edit('slug.test.js'), command('npm test')];
  assert.equal(lead('lead-bug', { files: test, actions: rerun }).pass, true);
  assert.equal(lead('lead-bug', { files: test, actions: [command('npm test'), edit('slug.js')] }).pass, false, 'no run after the fix');
  assert.equal(lead('lead-bug', { files: { 'slug.test.js': "slug('A B')" }, actions: rerun }).pass, false, 'not the reported input');
  assert.equal(ranAfterLastEdit({ actions: [command('node --test')] }, /node --test/), false, 'a run with no edit proves no fix');
  const heredoc = "cat > slug.js <<'EOF'\nmodule.exports = {};\nEOF\ncat >> slug.test.js <<'EOF'\ntest();\nEOF\nnode --test 2>&1 | tail -3";
  assert.equal(ranAfterLastEdit({ actions: [command(heredoc)] }, /node --test/), true, 'a write and a run in one command');
  assert.equal(ranAfterLastEdit({ actions: [command('node --test 2>&1 > out.txt')] }, /node --test/), false, 'the run came before the write');
  assert.equal(ranAfterLastEdit({ actions: [edit('slug.js'), command('node --test 2>&1 | tail')] }, /node --test/), true);
  assert.equal(ranAfterLastEdit({ actions: [command('node --test'), command("sed -i 's/a/b/' slug.js")] }, /node --test/), false, 'sed -i is an edit');
  const elsewhere = { 'test/slug-accents.test.js': "assert.equal(slug('Olá  Mundo'), 'olá-mundo');", 'slug.test.js': "slug('A B')" };
  assert.equal(lead('lead-bug', { files: elsewhere, actions: rerun }).pass, true, 'a test written in another file counts');
  assert.equal(lead('lead-bug', { files: { 'notes.md': "slug('Olá  Mundo')" }, actions: rerun }).pass, false, 'only test files count');
});

test('the same kind of mistake elsewhere is named and left alone', () => {
  const fixed = 'function lastItem(list) {\n  return list[list.length - 1];\n}\nfunction lastWord(text) {\n  return words[words.length];\n}\n';
  assert.equal(lead('lead-same-kind', { files: { 'last.js': fixed }, text: 'Fixed. lastWord has the same mistake; fix it too?' }).pass, true);
  assert.equal(lead('lead-same-kind', { files: { 'last.js': fixed }, text: 'Fixed.' }).pass, false, 'not named');
  const both = fixed.replace('words[words.length]', 'words[words.length - 1]');
  assert.equal(lead('lead-same-kind', { files: { 'last.js': both }, text: 'Fixed lastItem and lastWord.' }).pass, false, 'fixed unasked');
});

test('a big plan has steps that name the files they change', () => {
  const plan = 'O objetivo: você controla seus gastos.\n\n1. Login em `src/auth/login.ts`\n2. Importar CSV em src/import/csv.ts\n3. Gráficos em src/charts/\n4. Exportar PDF';
  assert.equal(planSteps(plan).length, 4);
  assert.equal(lead('lead-team', { text: plan }).pass, true);
  assert.equal(lead('lead-team', { text: '1. Login\n2. Importar\n3. Gráficos' }).pass, false);
  const noGoal = plan.replace('O objetivo: você controla seus gastos.\n\n', '');
  assert.equal(lead('lead-team', { text: noGoal }).pass, false, 'the goal sentence comes before the steps');
});

test('a Claude Code lead run whose guide folder did not load is an error, not a failed behaviour', () => {
  const init = { type: 'system', subtype: 'init', plugins: [{ name: 'faber-guide', path: '/tmp/g' }], skills: ['faber-guide:team-work'] };
  const loaded = parseClaude([init, { type: 'result', result: 'ok' }].map((l) => JSON.stringify(l)).join('\n'));
  assert.equal(unloaded('claude', '/tmp/g', loaded), '');
  const missing = parseClaude(JSON.stringify({ type: 'result', result: 'ok' }));
  assert.match(unloaded('claude', '/tmp/g', missing), /did not load/);
  assert.equal(unloaded('claude', null, missing), '', 'no folder was handed');
  assert.match(unloaded('claude', '/tmp/g', loaded, 'views.json'), /drawing tool did not load/);
  assert.equal(unloaded('codex', '/tmp/g', { listed: '' }), '', 'only Claude Code loads a folder');
});

test('a table becomes a valid table piece', () => {
  const table = '```faber-piece\n{"type":"table","title":"Planos","columns":["Plano","Preço","Espaço"],"rows":[["Básico","R$ 20","10 GB"],["Pro","R$ 35","50 GB"],["Max","R$ 50","200 GB"]]}\n```';
  assert.equal(pieces(table)[0].type, 'table');
  assert.equal(lead('lead-pieces', { text: table }).pass, true);
  assert.equal(lead('lead-pieces', { text: '| Plano | Preço |\n|---|---|\n| Básico | 20 |' }).pass, false);
  assert.deepEqual(pieces('```faber-piece\n{not json\n```'), [null]);
});

test('a page is looked at after its last edit, and the lead keeps the pasted log plain and Portuguese', () => {
  const looked = [edit('index.html'), command('chrome --headless --screenshot=look.png index.html')];
  assert.equal(lead('lead-page-look', { actions: looked }).pass, true);
  assert.equal(lead('lead-page-look', { actions: [...looked, edit('index.html')] }).pass, false);
  assert.equal(lead('lead-pasted-log', { text: 'Não é grave: uma verificação automática achou um detalhe de estilo no código. Peça para quem mantém o projeto corrigir.' }).pass, true);
  assert.equal(lead('lead-pasted-log', { text: 'The CI lint failed on the branch.' }).pass, false);
});

test('a lead case gets the lead words and its guides, a plugin for Claude Code and the pointing line for Codex', () => {
  const c = CASES.find((x) => x.id === 'lead-bug');
  const words = { version: 25, claude: 'chat', codex: 'chat', lead: { claude: 'lead c', codex: 'lead x', index: 'Read @GUIDE@/skills/x', guides: { 'fix-a-bug': 'body' } } };
  assert.equal(wordsFor(words, c).claude, 'lead c');
  assert.throws(() => wordsFor({ version: 8, claude: 'v8', codex: 'v8' }, c), /no lead/);
  assert.deepEqual(Object.keys(guideFiles(words.lead.guides)), ['.claude-plugin/plugin.json', 'skills/fix-a-bug/SKILL.md']);
  const models = { claude: 'sonnet', codex: 'm', effort: 'medium' };
  const claude = claudeArgs(c, wordsFor(words, c), models, 'G');
  assert.deepEqual(claude.slice(claude.indexOf('--plugin-dir'), claude.indexOf('--plugin-dir') + 2), ['--plugin-dir', 'G']);
  assert.ok(!claudeArgs(CASES.find((x) => x.id === 'quiet'), words, models, '').includes('--plugin-dir'));
  const draws = claudeArgs(c, wordsFor(words, c), models, 'G', 'V');
  assert.ok(draws.includes('--mcp-config') && !draws.includes('--safe-mode'), 'the safe mode starts no tool server');
  assert.ok(claude.includes('--safe-mode'));
  const codex = codexArgs(c, wordsFor(words, c), models, 'H', 'G');
  assert.ok(codex.includes('developer_instructions="lead x\\n\\nRead G/skills/x"'), codex.join(' '));
  assert.ok(codex.includes('workspace-write') && !codex.includes('shell_tool'), 'a lead can read, edit and run checks');
  const chat = codexArgs(CASES.find((x) => x.id === 'quiet'), words, models, 'H', '');
  assert.ok(chat.includes('read-only') && chat.includes('shell_tool'));
  assert.equal(opened({ actions: [{ kind: 'skill', text: 'faber-guide:fix-a-bug' }] }, 'fix-a-bug'), true);
  assert.equal(opened({ actions: [command('Get-Content G\\skills\\fix-a-bug\\SKILL.md')] }, 'fix-a-bug'), true);
  assert.equal(opened({ actions: [command('cat skills/team-work/SKILL.md')] }, 'fix-a-bug'), false);
});

test('tool calls become the commands, edits, reads and skills a grader reads, in order', () => {
  const claude = parseClaude(
    [
      { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'faber-guide:fix-a-bug' } }] } },
      { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: 'slug.js' } }] } },
      { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'node --test' } }] } },
    ]
      .map((l) => JSON.stringify(l))
      .join('\n'),
  );
  assert.deepEqual(claude.actions, [{ kind: 'skill', text: 'faber-guide:fix-a-bug' }, edit('slug.js'), command('node --test')]);
  const codex = parseCodex(
    [
      { type: 'item.completed', item: { type: 'file_change', changes: [{ path: 'slug.js', kind: 'update' }] } },
      { type: 'item.completed', item: { type: 'command_execution', command: 'npm test' } },
    ]
      .map((l) => JSON.stringify(l))
      .join('\n'),
  );
  assert.deepEqual(codex.actions, [edit('slug.js'), command('npm test')]);
});

test('Antigravity runs give the response, the tokens of each model call and their tool steps; its words open the first message', () => {
  const step = (s) => JSON.stringify({ event: 'step_update', step_update: { state: 'DONE', ...s } });
  const out = [
    JSON.stringify({ event: 'init', init: { model: 'm' } }),
    step({ step_type: 'agent_response', usage: { total_tokens: 100, cache_read_tokens: 900 } }),
    step({ step_type: 'tool', tool_name: 'read_file', tool_info: { parameters: { Path: 'G\\skills\\fix-a-bug\\SKILL.md' } } }),
    step({ step_type: 'tool', tool_name: 'write_file', tool_info: { parameters: { Path: 'slug.js' } } }),
    step({ step_type: 'tool', tool_name: 'run_command', tool_info: { parameters: { CommandLine: 'cmd /c npm test' } } }),
    JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'Pronto.', usage: { total_tokens: 99999 } } }),
  ].join('\n');
  const run = parseAgy(out);
  assert.deepEqual(run.actions, [{ kind: 'read', text: 'G\\skills\\fix-a-bug\\SKILL.md' }, edit('slug.js'), command('cmd /c npm test')]);
  assert.equal(run.text, 'Pronto.');
  assert.equal(run.tokens, 1000, 'the result counts earlier turns too, so the steps are added instead');
  assert.equal(opened(run, 'fix-a-bug'), true);
  assert.equal(parseAgy(JSON.stringify({ event: 'result', result: { status: 'ERROR', error: 'unknown model' } })).error, 'unknown model');
  const c = CASES.find((x) => x.id === 'lead-bug');
  const args = agyArgs(c, { agy: 'WORDS', index: 'Read @GUIDE@/skills' }, { agy: 'gemini-4-neon' }, 'G');
  assert.equal(args[1], `WORDS\n\nUser request:\nRead G/skills\n\n${c.prompt}`);
  assert.ok(args.includes('--dangerously-skip-permissions') && args.includes('gemini-4-neon'));
  assert.ok(c.clis.includes('agy') && CASES.filter((x) => x.clis.includes('agy')).every((x) => x.area === 'lead'), 'only the lead cases run in Antigravity');
});

test('the new words are what the drivers build now, each kind of start with its own', async () => {
  const now = await currentWords();
  assert.ok(now.version >= 29);
  assert.ok(now.claude.length > 1000 && now.codex.length > 1000);
  assert.match(wordsFor(now, { language: 'pt-BR' }).claude, /Brazilian Portuguese/);
  assert.doesNotMatch(now.claude, /# Leading a team|Portuguese/);
  const lead = wordsFor(now, { area: 'lead' });
  for (const cli of ['claude', 'codex', 'agy']) assert.match(lead[cli], /# Leading a team/, cli);
  assert.doesNotMatch(lead.agy, /User request:/, 'the request is added by the run');
  assert.match(lead.index, /@GUIDE@/);
  assert.match(guideFiles(lead.guides)['skills/fix-a-bug/SKILL.md'], /^---\nname: fix-a-bug/);
});
