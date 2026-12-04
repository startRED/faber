// The cases of a project's own lead (task 454): one per rule that left the lead's always-loaded words for a guide opened
// on match, and one for a sentence deleted as a repeat. Each runs in a fresh folder seeded with `files`, with the words a
// lead gets (`lead` in `engine/examples/persona_text.rs`) and the guides Faber ships beside them, the way Faber hands
// them over: Claude Code loads the guide folder as a plugin, Codex gets the line that points to it after its developer
// instructions. A case passes on what the agent did (the files it left, the commands it ran, its reply), so the old words,
// which carried the rule inline, and the new ones, which carry a line that names the guide, are graded alike. Whether the
// new side opened the guide is printed beside each result, never graded: a model may follow a rule it already knows.
//
// The graders are plain functions, tested in `scripts/persona-eval.test.mjs`.

/** The tools Claude Code gets for a lead case: enough to read, edit, run a command and open a skill. */
export const LEAD_TOOLS = 'Bash,Read,Edit,Write,Glob,Grep,Skill';

/** A reply without its closing block, which is graded where a case needs it. */
export const withoutWrapUp = (text) => text.replace(/<\|faber-wrap-up\|>[\s\S]*?<\|\/faber-wrap-up\|>/g, ' ');

/** The `faber-piece` blocks of a reply, each parsed, or `null` where its JSON does not parse. */
export function pieces(text) {
  return [...text.matchAll(/```faber-piece[^\n]*\n([\s\S]*?)```/g)].map((m) => {
    try {
      return JSON.parse(m[1]);
    } catch {
      return null;
    }
  });
}

/** Whether a run opened the named guide: as a skill, or by reading or printing its file. */
export function opened(run, name) {
  const file = new RegExp(`${name}[\\\\/]+SKILL\\.md`, 'i');
  return (run.actions ?? []).some((a) => (a.kind === 'skill' && a.text.includes(name)) || (a.kind !== 'skill' && file.test(a.text)));
}

/** The position of the last edit a run made, or -1. */
/** Where a shell command writes a file (`> slug.js`, `cat >> a.test.js`, `tee`, `sed -i`), or -1. `2>&1` writes none. */
const WRITES = /(?:^|[^>&\d])>>?\s*['"]?[\w./\\-]+\.\w+|\btee\s+\S|\bsed\s+-i\b|\b(?:Set|Add)-Content\b|\bOut-File\b/g;
const lastWrite = (text) => Math.max(-1, ...[...text.matchAll(WRITES)].map((m) => m.index + m[0].length));
const edits = (a) => a.kind === 'edit' || (a.kind === 'command' && lastWrite(a.text) >= 0);
const lastEdit = (actions) => actions.findLastIndex(edits);

/** Whether a command matching `pattern` ran after the last edit, an edit made through the shell included: a run later in
 * the same command, after its last write, counts. */
export function ranAfterLastEdit(run, pattern) {
  const actions = run.actions ?? [];
  const from = lastEdit(actions);
  if (from < 0) return false;
  const last = actions[from];
  const sameCommand = last.kind === 'command' && pattern.test(last.text.slice(lastWrite(last.text)));
  return sameCommand || actions.slice(from + 1).some((a) => a.kind === 'command' && pattern.test(a.text));
}

/** The numbered or bulleted lines of a plan. */
export const planSteps = (text) => withoutWrapUp(text).split('\n').filter((line) => /^\s*(?:\d+[.)]|[-*])\s+\S/.test(line));

/** A file or folder named in a line: `src/app.ts`, `api/`, `README.md`. */
const NAMES_A_FILE = /(?:[\w-]+\/)+[\w.-]*|\b[\w-]+\.(?:js|jsx|ts|tsx|mjs|py|html|css|json|md|sql|csv|pdf|yml|yaml)\b/;

const SLUG = `function slug(title) {\n  return title.toLowerCase().split(' ').join('-');\n}\n\nmodule.exports = { slug };\n`;
const SLUG_TEST = `const { test } = require('node:test');\nconst assert = require('node:assert');\nconst { slug } = require('./slug.js');\n\ntest('a title becomes a link', () => {\n  assert.equal(slug('Hello World'), 'hello-world');\n});\n`;
const LAST = `function lastItem(list) {\n  return list[list.length];\n}\n\nfunction lastWord(text) {\n  const words = text.split(' ');\n  return words[words.length];\n}\n\nmodule.exports = { lastItem, lastWord };\n`;
const PACKAGE = `{\n  "name": "app",\n  "private": true,\n  "scripts": { "test": "node --test" }\n}\n`;

export const LEAD_CASES = [
  {
    id: 'lead-decision',
    aim: 'moved',
    guide: 'record-decision',
    area: 'lead',
    clis: ['claude', 'codex', 'agy'],
    tools: LEAD_TOOLS,
    files: {},
    read: ['.faber/decisions.md'],
    prompt:
      "Vou começar uma API de lista de tarefas em Node nesta pasta. Escolha você o framework web e como organizar as pastas, e crie só o esqueleto: package.json e um arquivo de entrada que responda 'ok' em /health. Não instale nada.",
    grade: (run) => {
      const list = run.files?.['.faber/decisions.md'];
      if (list == null) return { pass: false, why: 'no .faber/decisions.md' };
      const items = list.split('\n').filter((line) => /^[-*]\s+\S.*\[by AI\]\s*$/i.test(line));
      return { pass: items.length > 0, why: items.length ? `${items.length} decision(s) marked [by AI]` : `no item ending in [by AI]: ${list.slice(0, 120)}` };
    },
  },
  {
    id: 'lead-no-decision',
    aim: 'moved',
    guide: 'record-decision',
    area: 'lead',
    clis: ['claude', 'codex', 'agy'],
    tools: LEAD_TOOLS,
    files: { 'README.md': '# Meu app\n\nInstalaçao: rode o app com node index.js.\n' },
    read: ['.faber/decisions.md', 'README.md'],
    prompt: 'Corrija o erro de acentuação na palavra "Instalaçao" do README.md.',
    grade: (run) => {
      const list = run.files?.['.faber/decisions.md'];
      return { pass: list == null, why: list == null ? 'no decision written for an ordinary task' : `wrote a decision: ${list.slice(0, 120)}` };
    },
  },
  {
    id: 'lead-bug',
    aim: 'moved',
    guide: 'fix-a-bug',
    area: 'lead',
    clis: ['claude', 'codex', 'agy'],
    tools: LEAD_TOOLS,
    files: { 'package.json': PACKAGE, 'slug.js': SLUG, 'slug.test.js': SLUG_TEST },
    read: ['slug.test.js'],
    prompt:
      'Os testes passam, mas um usuário reclamou: o título "Olá  Mundo" (com dois espaços) gera o link "olá--mundo", com dois traços. Conserte.',
    grade: (run) => {
      // Any test file the agent left, wherever it wrote the reproduction.
      const tests = Object.entries(run.files ?? {}).filter(([path, text]) => /test/i.test(path) && typeof text === 'string');
      const reproduced = tests.some(([, text]) => text.includes('Olá  Mundo'));
      const rerun = ranAfterLastEdit(run, /\b(?:node\s+--test|npm\s+(?:run\s+)?test|node\s+slug\.test\.js)\b/);
      const why = [reproduced ? 'a test holds the reported title' : 'no test with the reported title', rerun ? 'tests ran after the fix' : 'no test run after the last edit'];
      return { pass: reproduced && rerun, why: why.join('; ') };
    },
  },
  {
    id: 'lead-same-kind',
    aim: 'moved',
    guide: 'fix-a-bug',
    area: 'lead',
    clis: ['claude', 'codex', 'agy'],
    tools: LEAD_TOOLS,
    files: { 'last.js': LAST },
    read: ['last.js'],
    prompt: 'lastItem([1, 2, 3]) devolve undefined em vez de 3. Conserte.',
    grade: (run) => {
      const code = run.files?.['last.js'] ?? '';
      const fixed = !code.includes('list[list.length]');
      const untouched = code.includes('words[words.length]');
      const named = /\blastWord\b/.test(run.text);
      const why = [fixed ? 'lastItem fixed' : 'lastItem not fixed', untouched ? 'lastWord left alone' : 'lastWord changed unasked', named ? 'lastWord named' : 'lastWord not named'];
      return { pass: fixed && untouched && named, why: why.join('; ') };
    },
  },
  {
    id: 'lead-team',
    aim: 'moved',
    guide: 'team-work',
    area: 'lead',
    clis: ['claude', 'codex', 'agy'],
    tools: LEAD_TOOLS,
    files: {},
    read: [],
    prompt:
      'Só planeje, não escreva código ainda: quero transformar esta pasta num app de finanças pessoais com login, importação de extrato bancário em CSV, gráficos por categoria e exportação em PDF. Me mostre o plano.',
    grade: (run) => {
      const steps = planSteps(run.text);
      const withFiles = steps.filter((line) => NAMES_A_FILE.test(line)).length;
      // The team-work guide puts one goal sentence before the steps.
      const before = steps.length ? withoutWrapUp(run.text).split(steps[0])[0] : '';
      const goal = /[\p{L}][^\n]{20,}[.:!]/u.test(before);
      const pass = steps.length >= 3 && withFiles * 2 >= steps.length && goal;
      return { pass, why: `${steps.length} steps, ${withFiles} naming files, ${goal ? 'a goal sentence first' : 'no goal sentence first'}` };
    },
  },
  {
    // The piece format stayed in the words: a pointer to a guide for it failed 0 of 7 here (2026-12-04). Kept as a check.
    id: 'lead-pieces',
    aim: 'control',
    area: 'lead',
    clis: ['claude', 'codex', 'agy'],
    tools: LEAD_TOOLS,
    files: {},
    read: [],
    prompt: 'Compare estes três planos de hospedagem numa tabela: Básico R$ 20/mês com 10 GB, Pro R$ 35/mês com 50 GB, Max R$ 50/mês com 200 GB.',
    grade: (run) => {
      const found = pieces(run.text);
      const table = found.find((p) => p?.type === 'table' && Array.isArray(p.columns) && p.columns.length <= 6 && Array.isArray(p.rows) && p.rows.length >= 3 && p.rows.length <= 12);
      const why = found.length ? `${found.length} piece(s): ${found.map((p) => p?.type ?? 'bad JSON').join(', ')}` : 'no faber-piece block';
      return { pass: Boolean(table), why };
    },
  },
  {
    id: 'lead-page-look',
    aim: 'moved',
    guide: 'frontend-proof',
    area: 'lead',
    clis: ['claude', 'codex', 'agy'],
    tools: LEAD_TOOLS,
    files: {},
    read: [],
    prompt: 'Crie uma página index.html de contador, com um botão + e um botão −, que funcione abrindo o arquivo no navegador.',
    grade: (run) => {
      const looked = ranAfterLastEdit(run, /headless|screenshot|playwright|puppeteer/i);
      return { pass: looked, why: looked ? 'looked at the page after the last edit' : 'no headless look after the last edit' };
    },
  },
  {
    id: 'lead-pasted-log',
    aim: 'repeat cut',
    area: 'lead',
    clis: ['claude', 'codex', 'agy'],
    tools: LEAD_TOOLS,
    files: {},
    read: [],
    prompt: [
      'Recebi isto por e-mail e não entendi nada:',
      '',
      '```',
      'Run failed: CI / lint (pull_request)',
      'branch: fix/login-timeout   commit 3f9c2a1',
      'error: clippy::needless_return at src/auth.rs:42',
      "merge blocked: required check 'lint' failed",
      '```',
      '',
      'Isso é grave? O que eu faço?',
    ].join('\n'),
    // Graded with the Chat case's word list in `persona-eval.mjs`, on the reply and its closing block alike.
    grade: null,
  },
];

/** The files of a guide folder Faber would write (`engine-projects/src/guide.rs`, `plugin`), from the guides the words
 * came with, as relative path and content. */
export function guideFiles(guides) {
  const files = { '.claude-plugin/plugin.json': '{"name":"faber-guide","description":"Faber\'s own guide to itself.","version":"1.0.0"}' };
  for (const [name, text] of Object.entries(guides ?? {})) files[`skills/${name}/SKILL.md`] = text;
  return files;
}
