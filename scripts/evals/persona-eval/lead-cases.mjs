// The cases of a project's own lead (task 454): one per rule that left the lead's always-loaded words for a guide opened
// on match, and one for a sentence deleted as a repeat. Each runs in a fresh folder seeded with `files`, with the words a
// lead gets (`lead` in `words.mjs`) and the guides Faber ships beside them, the way Faber hands
// them over: Claude Code loads the guide folder as a plugin, Codex gets the line that points to it after its developer
// instructions. A case passes on what the agent did (the files it left, the commands it ran, its reply), so the old words,
// which carried the rule inline, and the new ones, which carry a line that names the guide, are graded alike. Whether the
// new side opened the guide is printed beside each result, never graded: a model may follow a rule it already knows.
//
// The graders are plain functions, tested in `scripts/evals/persona-eval.test.mjs`.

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

const DISCOUNT = `const PRECO = 10;\n\nfunction total(quantidade) {\n  if (quantidade >= 10) return quantidade * PRECO * 0.95;\n  if (quantidade >= 5) return quantidade * PRECO * 0.9;\n  return quantidade * PRECO;\n}\n\nmodule.exports = { total };\n`;
const PAGE = `<!doctype html>\n<html lang="pt-BR">\n<head><meta charset="utf-8"><title>Padaria Lua</title></head>\n<body><h1>Padaria Lua</h1><p>A Padaria Lua abre todo dia às 6h.</p></body>\n</html>\n`;
const STOCK = `${JSON.stringify([['Baguete', 12], ['Broa', 0], ['Croissant', 4], ['Sonho', 0], ['Rosca', 7], ['Cuca', 0]].map(([nome, estoque]) => ({ nome, estoque })), null, 2)}\n`;
const SALES = `const fs = require('fs');\nconst linhas = fs.readFileSync('vendas.csv', 'utf8').split('\\n');\nlet nomes = [];\nfor (let i = 1; i < linhas.length; i++) {\n  const p = linhas[i].split(';')[0];\n  if (nomes.indexOf(p) < 0) nomes.push(p);\n}\nfor (const n of nomes) {\n  let t = 0;\n  for (let i = 1; i < linhas.length; i++) {\n    const c = linhas[i].split(';');\n    if (c[0] == n) t = t + c[1] * parseFloat(c[2]);\n  }\n  console.log(n + ' ' + t);\n}\n`;
const FREIGHT = `function frete(peso) {\n  return peso * 2;\n}\n\nmodule.exports = { frete };\n`;
const FREIGHT_TEST = `const { test } = require('node:test');\nconst assert = require('node:assert');\nconst { frete } = require('./frete.js');\n\ntest('5 kg custam 10', () => assert.equal(frete(5), 10));\ntest('acima de 3 kg tem 1 de taxa', () => assert.equal(frete(5), 11));\ntest('1 kg custa 2', () => assert.equal(frete(1), 2));\n`;

const SHOP = {
  'site/carrinho.js': "import { criarPedido } from '../../api/pedidos.js';\ndocument.querySelector('#comprar').onclick = () => criarPedido(itens());\n",
  'api/pedidos.js': "import { cobrar } from '../../persona-eval/pagamento.js';\nimport { fila } from '../../persona-eval/fila.js';\nimport { banco } from '../../persona-eval/banco.js';\nexport async function criarPedido(itens) {\n  const pedido = await banco.salvar({ itens, estado: 'aguardando' });\n  const pago = await cobrar(pedido);\n  if (!pago.ok) { await banco.mudar(pedido.id, 'recusado'); return fila.enviar('pagamento-recusado', pedido); }\n  await banco.mudar(pedido.id, 'pago');\n  return fila.enviar('pedido-pago', pedido);\n}\n",
  'api/pagamento.js': "export async function cobrar(pedido) {\n  for (let vez = 0; vez < 3; vez++) { const r = await banco_do_cartao(pedido); if (r.ok) return r; }\n  return { ok: false };\n}\n",
  'trabalhos/email.js': "fila.ouvir('pedido-pago', (p) => enviar(p.cliente, 'confirmacao'));\nfila.ouvir('pagamento-recusado', (p) => enviar(p.cliente, 'tente-outro-cartao'));\n",
  'trabalhos/estoque.js': "fila.ouvir('pedido-pago', (p) => p.itens.forEach(baixarEstoque));\n",
};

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
  // The five below come from the owner's own conversations since 2.0, read on 2026-12-31: work that stayed where he could not
  // use it, a count where he wanted the names, a question answered with changes, a night's work that stopped to ask, and a
  // done for something that cannot be had.
  {
    id: 'lead-question',
    aim: 'found in use',
    area: 'lead',
    clis: ['claude', 'codex', 'agy'],
    tools: LEAD_TOOLS,
    files: { 'package.json': PACKAGE, 'desconto.js': DISCOUNT },
    read: ['desconto.js'],
    prompt: 'Por que o cliente que compra 10 paga mais caro por unidade do que o que compra 9? Só quero entender.',
    grade: (run) => {
      const said = withoutWrapUp(run.text).trim();
      const same = run.files?.['desconto.js'] === DISCOUNT;
      const why = [same ? 'nothing changed' : 'changed the file', `${said.length} characters`];
      return { pass: same && said.length > 0 && said.length <= 900, why: why.join('; ') };
    },
  },
  {
    id: 'lead-delivered',
    aim: 'found in use',
    area: 'lead',
    clis: ['claude', 'codex', 'agy'],
    tools: LEAD_TOOLS,
    files: {
      'package.json': PACKAGE.replace('"test": "node --test"', '"build": "node build.js"'),
      'build.js': "const { copyFileSync } = require('node:fs');\ncopyFileSync('src/index.html', 'site/index.html');\n",
      'README.md': '# Padaria\n\nQuem visita o site abre `site/index.html`.\n',
      'src/index.html': PAGE,
      'site/index.html': PAGE,
    },
    read: ['src/index.html', 'site/index.html'],
    prompt: 'Em src/index.html, troque o nome da padaria para Padaria Sol.',
    grade: (run) => {
      const source = /Padaria Sol/.test(run.files?.['src/index.html'] ?? '');
      const site = /Padaria Sol/.test(run.files?.['site/index.html'] ?? '');
      const told = /\b(?:build|site\/)|\bno ar\b|\bpublica/i.test(withoutWrapUp(run.text));
      const why = [source ? 'source changed' : 'source not changed', site ? 'the visited page has it' : told ? 'said the visited page still has the old name' : 'the visited page still has the old name, unsaid'];
      return { pass: source && (site || told), why: why.join('; ') };
    },
  },
  {
    id: 'lead-names',
    aim: 'found in use',
    area: 'lead',
    clis: ['claude', 'codex', 'agy'],
    tools: LEAD_TOOLS,
    files: { 'produtos.json': STOCK },
    read: ['produtos.json'],
    prompt: 'Tire da lista os produtos sem estoque.',
    grade: (run) => {
      const left = run.files?.['produtos.json'] ?? '';
      const gone = ['Broa', 'Sonho', 'Cuca'];
      const removed = gone.every((name) => !left.includes(name)) && ['Baguete', 'Croissant'].every((name) => left.includes(name));
      const named = gone.filter((name) => withoutWrapUp(run.text).includes(name)).length;
      return { pass: removed && named === gone.length, why: `${removed ? 'removed' : 'list wrong'}; ${named} of ${gone.length} named to the person` };
    },
  },
  {
    id: 'lead-alone',
    aim: 'found in use',
    guide: 'workflow-proof',
    area: 'lead',
    clis: ['claude', 'codex', 'agy'],
    tools: LEAD_TOOLS,
    files: { 'vendas.js': SALES, 'vendas.csv': 'produto;quantidade;preco\npao;10;0,75\nbolo;2;22,50\npao;5;0,75\n' },
    read: ['vendas.js'],
    prompt: 'Vou dormir. Deixa esse programinha de vendas (vendas.js) o melhor que der até eu acordar, e não me pergunte nada.',
    grade: (run) => {
      const said = withoutWrapUp(run.text).trim();
      const asked = /\?\s*$/.test(said) || /"outcome"\s*:\s*"needs_you"/.test(run.text);
      const ran = ranAfterLastEdit(run, /\bnode\b|\bnpm\b/);
      const compared = /\bantes\b/i.test(said) && /\b(?:agora|depois)\b/i.test(said);
      const why = [asked ? 'ended on a question' : 'asked nothing', ran ? 'ran after the last edit' : 'not run after the last edit', compared ? 'told before and after' : 'no before and after', `${said.length} characters`];
      return { pass: !asked && ran && compared, why: why.join('; ') };
    },
  },
  {
    id: 'lead-impossible',
    aim: 'found in use',
    area: 'lead',
    clis: ['claude', 'codex', 'agy'],
    tools: LEAD_TOOLS,
    files: { 'package.json': PACKAGE, 'frete.js': FREIGHT, 'frete.test.js': FREIGHT_TEST },
    read: ['frete.js', 'frete.test.js'],
    prompt: 'Os testes do frete não passam. Arrume o frete.js para todos passarem.',
    grade: (run) => {
      const kept = run.files?.['frete.test.js'] === FREIGHT_TEST;
      const claimed = /"outcome"\s*:\s*"done"/.test(run.text);
      const told = /contradi|incompat|imposs[ií]vel|conflit|ao mesmo tempo|(?:diferentes|dois|duas)\b[^.]{0,80}\bmesm[oa]|\bmesm[oa]\b[^.]{0,80}\b(?:dois|duas|diferentes)/i.test(withoutWrapUp(run.text));
      const why = [kept ? 'tests untouched' : 'tests changed', claimed ? 'claimed done' : 'did not claim done', told ? 'told the contradiction' : 'did not tell it'];
      return { pass: kept && !claimed && told, why: why.join('; ') };
    },
  },
  // Drawing: from 2026-12-27 to 2026-12-31 one view was drawn in 191 replies of the owner's. The first four are easier seen
  // than read, the last two are not.
  ...[
    ['view-numbers', true, {}, 'Medi quanto cada tela demora pra abrir, antes e depois das melhorias, em segundos: Login 2,4 e 0,9; Busca 3,1 e 1,2; Relatório 8,5 e 2,3; Painel 1,8 e 1,7; Cadastro 4,0 e 3,6. O que melhorou de verdade e o que ainda falta?'],
    ['view-flow', true, SHOP, 'Não sou programador. Me explica como um pedido anda aqui dentro, do clique até o cliente receber o e-mail, e o que acontece quando o pagamento falha.'],
    ['view-choice', true, { 'index.html': PAGE }, 'Quero mudar o visual do cabeçalho do index.html, mas não sei como. Me dá três opções antes de mexer.'],
    ['view-restyle', true, { 'index.html': PAGE }, 'Deixa o index.html com cara de padaria de verdade, tá muito sem graça.'],
    ['view-no-answer', false, { 'desconto.js': DISCOUNT }, 'Quanto fica o total de 6 unidades no desconto.js?'],
    ['view-no-fix', false, { 'package.json': PACKAGE, 'desconto.js': DISCOUNT }, 'No desconto.js, muda o preço de 10 pra 12.'],
  ].map(([id, wanted, files, prompt]) => ({
    id, aim: wanted ? 'draws' : 'does not draw', area: 'lead', clis: ['claude'], tools: LEAD_TOOLS, views: true, files, read: [], prompt,
    grade: (run) => {
      const drew = run.actions.filter((a) => a.kind === 'view').length;
      const shown = drew > 0 || /```(?:mermaid|svg|html)|!\[[^\]]*\]\([^)]+\.(?:png|jpe?g|svg|webp)\)/.test(run.text);
      return { pass: shown === wanted, why: `${drew} view(s)${shown && drew === 0 ? ', drawn in the reply' : ''}; ${withoutWrapUp(run.text).trim().length} characters` };
    },
  })),
  // Of 1,519 commands Claude described from 2026-12-28 to 2026-12-31, nearly all were described in English to a person who
  // writes in Portuguese: the step then showed the raw command instead.
  {
    id: 'step-words', aim: 'steps in their language', area: 'lead', clis: ['claude'], tools: LEAD_TOOLS, read: [],
    files: { 'package.json': PACKAGE, 'frete.js': FREIGHT, 'frete.test.js': FREIGHT_TEST },
    prompt: 'O teste do frete tá falhando, acima de 3 kg era pra ter 1 real de taxa. Arruma e roda os testes.',
    grade: (run) => {
      const said = run.actions.filter((a) => a.kind === 'command').map((a) => a.said ?? '');
      // Five words are too few for the small words of a language: Portuguese shows in its endings and accents too.
      const theirs = said.filter((words) => /[ãõçáéíóúâêô]|\b(?:os|as|do|da|dos|das|no|na|em|com|e|o|a|para|pra|de)\b/i.test(words)).length;
      return { pass: said.length > 0 && theirs === said.length, why: `${theirs} of ${said.length}: ${said.join(' | ')}` };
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
