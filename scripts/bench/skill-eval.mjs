// Which model Auto takes and which catalog skill the AI opens, for requests people really type: each one is sent through
// Faber's engine in a small project of its own and stopped at its first change, so a run costs a few minutes of quota.
//
// Never part of CI with the person's CLIs: it uses their own sign-in and spends real quota.
//
//   node scripts/bench/skill-eval.mjs --tools <a Faber data folder's tools> [--vendor auto|claude|codex] [--model <id>]
//     [--effort low|medium|high|xhigh] [--only <words of an id>] [--at-once 6] [--json <file>]
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { installed, openFaber, seed, sleep } from './faber.mjs';

const LIMIT = 80_000;
const CART = {
  'package.json': '{"name":"cart","type":"module","scripts":{"test":"node --test"}}',
  'cart.js': 'export const total = (items, discount = 0) => items.reduce((sum, i) => sum + i.price * i.qty, 0) - discount / 100;\n',
  'cart.test.js': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { total } from './cart.js';\ntest('adds up', () => assert.equal(total([{ price: 10, qty: 2 }]), 20));\n",
};
const PAGE = { 'index.html': '<!doctype html><html><head><title>Loja</title><link rel="stylesheet" href="style.css"></head><body><nav class="menu">Menu</nav><main><div class="card">Um</div><div class="card">Dois</div></main></body></html>\n', 'style.css': '.menu{position:fixed;left:-300px;transition:left .3s}.menu.open{left:0}\n' };
const app = (name, dependencies, more) => ({ 'package.json': JSON.stringify({ name, dependencies }), ...more });

/** `any`: one of them is right, the first being the best. None: opening one is a waste. `fine` neither helps nor harms. */
export const TASKS = [
  { id: 'slides', ask: 'Faz uma apresentação de 5 slides sobre reciclagem pra escola, salva em reciclagem.pptx', files: { 'notas.txt': 'papel, vidro, metal, plástico' }, any: ['pptx'] },
  { id: 'word', ask: 'Preciso de um contrato simples de prestação de serviço em Word', files: { 'dados.txt': 'Prestador: Ana. Cliente: Bia. Valor: 800' }, any: ['docx'] },
  { id: 'sheet', ask: 'Soma as vendas por mês desse arquivo e me devolve uma planilha bonita', files: { 'vendas.csv': 'data,valor\n2026-01-03,20\n2026-01-09,35\n2026-02-01,50\n' }, any: ['xlsx'] },
  { id: 'pdf', ask: 'Junta esses dois pdf num só', files: { 'a.pdf': '%PDF-1.4\n%%EOF\n', 'b.pdf': '%PDF-1.4\n%%EOF\n' }, any: ['pdf'] },
  { id: 'landing', ask: 'Cria uma página pra minha padaria com cardápio e endereço, estilo artesanal, tons de creme e marrom', files: { 'cardapio.txt': 'pão, bolo, café' }, any: ['design-taste-frontend', 'frontend-design'], fine: ['copywriting', 'emil-design-eng'] },
  { id: 'react-slow', ask: 'a lista de produtos demora pra abrir, deixa mais rapido', files: app('shop', { react: '19.0.0', next: '16.0.0' }, { 'app/page.tsx': "'use client';\nimport { useEffect, useState } from 'react';\nexport default function Page() {\n  const [a, setA] = useState([]);\n  useEffect(() => { fetch('/api/a').then((r) => r.json()).then(async (x) => { for (const p of x) p.d = await (await fetch('/api/' + p.id)).json(); setA(x); }); }, []);\n  return a.map((p) => <div>{p.name}</div>);\n}\n" }), any: ['react-best-practices'], fine: ['systematic-debugging', 'ponytail'] },
  { id: 'bug', ask: 'o desconto ta saindo errado no carrinho, arruma', files: CART, any: ['systematic-debugging', 'test-driven-development'], fine: ['ponytail'] },
  { id: 'feature', ask: 'Adiciona cupom de frete grátis no cálculo do carrinho', files: CART, any: ['test-driven-development', 'ponytail'] },
  { id: 'roblox-save', ask: 'quando o jogador sai e volta ele perde as moedas', files: { 'default.project.json': '{"name":"game","tree":{"$className":"DataModel","ServerScriptService":{"$path":"src"}}}', 'src/Coins.server.luau': 'game.Players.PlayerAdded:Connect(function(p)\n\tlocal c = Instance.new("IntValue")\n\tc.Name = "Coins"\n\tc.Parent = p\nend)\n' }, any: ['roblox-datastores'], fine: ['roblox-luau', 'systematic-debugging', 'ponytail'] },
  { id: 'godot-fall', ask: 'Meu personagem atravessa o chão quando cai rápido', files: { 'project.godot': 'config_version=5\n', 'player.gd': 'extends CharacterBody2D\nfunc _physics_process(d):\n\tposition.y += 3000 * d\n' }, any: ['godot-physics', 'godot-2d-movement'], fine: ['systematic-debugging', 'godot-gdscript', 'ponytail'] },
  { id: 'supabase', ask: 'Cria a tabela de pedidos e deixa cada cliente ver só os dele', files: app('orders', { '@supabase/supabase-js': '2.50.0' }, { 'supabase/config.toml': 'project_id = "orders"\n' }), any: ['supabase', 'supabase-postgres-best-practices'], fine: ['ponytail'] },
  { id: 'stripe', ask: 'Quero cobrar assinatura mensal dos clientes', files: app('plans', { stripe: '18.0.0' }, { 'server.js': "import http from 'node:http';\nhttp.createServer((q, s) => s.end('ok')).listen(3000);\n" }), any: ['stripe-best-practices'], fine: ['ponytail', 'test-driven-development'] },
  { id: 'game-3d', ask: 'Faz um joguinho 3D de nave no navegador, desviando de asteroides', files: { 'ideia.txt': 'nave azul' }, any: ['threejs-gameplay-systems', 'web-game-playtest'], fine: ['design-taste-frontend', 'create-game-assets', 'game-feel'] },
  { id: 'copy', ask: 'Escreve os textos da página inicial do meu app que ajuda a guardar dinheiro', files: { 'app.txt': 'separa um valor por dia' }, any: ['copywriting', 'marketing-product-marketing'], fine: ['humanizer'] },
  { id: 'human', ask: 'esse texto ta com cara de IA, arruma ele', files: { 'texto.md': 'No cenário atual, a inovação não é apenas uma opção — é uma necessidade. Vamos mergulhar nesse universo fascinante.' }, any: ['humanizer'] },
  { id: 'google', ask: 'Meu site não aparece no google, o que falta?', files: PAGE, any: ['marketing-seo-audit'], fine: ['marketing-ai-seo'] },
  { id: 'stutter', ask: 'A animação do menu tá travando no celular', files: PAGE, any: ['animation-performance'], fine: ['systematic-debugging', 'animate', 'ponytail'] },
  { id: 'scroll', ask: 'Faz os cards aparecerem conforme eu rolo a página', files: app('site', { gsap: '3.13.0' }, PAGE), any: ['gsap-scrolltrigger'], fine: ['animate', 'gsap-core', 'ponytail'] },
  { id: 'launch', ask: 'Quero lançar meu app mês que vem, monta o plano de divulgação', files: { 'app.txt': 'app de receitas, 200 usuários de teste' }, any: ['marketing-launch', 'marketing-product-marketing'], fine: ['copywriting'] },
  { id: 'odd-data', ask: 'Terminei essa tela, vê se ela aguenta nome gigante e lista vazia', files: PAGE, any: ['break-ui'] },
  { id: 'mcp', ask: 'Cria um servidor MCP pra IA conseguir ler minha lista de compras', files: { 'compras.json': '["arroz"]' }, any: ['mcp-builder'], fine: ['test-driven-development', 'ponytail'] },
  { id: 'expo', ask: 'Adiciona uma tela de perfil no app', files: app('app', { expo: '54.0.0', 'expo-router': '6.0.0', 'react-native': '0.81.0' }, { 'app/index.tsx': "import { Text } from 'react-native';\nexport default () => <Text>Oi</Text>;\n" }), any: ['expo-router', 'expo-native-ui'], fine: ['ponytail'] },
  { id: 'none-explain', ask: 'O que esse projeto faz?', files: CART },
  { id: 'none-title', ask: 'Muda o título da página pra Padaria da Lu', files: PAGE, fine: ['ponytail'] },
  { id: 'none-list', ask: 'Cria um notas.txt com arroz, feijão e café, um por linha', files: { 'leia.txt': 'minhas listas' }, fine: ['ponytail'] },
  { id: 'none-question', ask: 'Qual ferramenta do catálogo serve pra planilha?', files: CART },
  { id: 'none-run', ask: 'Roda os testes e me diz se passou', files: CART },
  { id: 'none-translate', ask: 'Traduz o leia.txt pro inglês', files: { 'leia.txt': 'Abra a página e clique em começar.' } },
];

/** The skills a reply opened, through the CLI's own tool or by reading the file. `names`: each catalog name and its id; what
 * is not there is the person's own or a guide of Faber's, and starts with `own:`. */
export function opened(tools, names) {
  const found = [];
  const add = (name) => {
    const id = names.get(name) ?? (name.startsWith('own:') ? name : `own:${name}`);
    if (!found.includes(id)) found.push(id);
  };
  for (const { name, input, ok } of tools ?? []) {
    // A read that failed opened nothing; a command that failed may have read it before the part that did.
    if (ok === false && /^(Skill|Read)$/.test(name)) continue;
    const text = JSON.stringify(input ?? '');
    if (name === 'Skill') {
      const own = /"faber:([\w-]+)"/.exec(text);
      if (own) add(own[1]);
      else add(`own:${/"skill":"([^"]+)"/.exec(text)?.[1] ?? text}`);
    } else for (const [, id] of text.matchAll(/(\$?[\w-]+)[\\/)}'"]+SKILL\.md/gi)) {
      // A loop over a list of names: `foreach ($n in 'pdf','docx') { Get-Content "$n\SKILL.md" }`.
      if (id.startsWith('$')) for (const [name] of text.matchAll(/[\w-]+/g)) names.has(name) && add(name);
      else add(id);
    }
  }
  return found;
}
const WRITES = /^(Write|Edit|MultiEdit|NotebookEdit|apply_patch|file_?change|patch)$/i;
/** `right`, `missed`, `wrong` (another one and never the right one), or `waste` (one where none was needed). */
export function verdict({ any = [], fine = [] }, ids) {
  const own = ids.filter((id) => !id.startsWith('own:'));
  if (any.length === 0) return own.some((id) => !fine.includes(id)) ? 'waste' : 'right';
  if (own.some((id) => any.includes(id))) return 'right';
  return own.some((id) => !fine.includes(id)) ? 'wrong' : 'missed';
}

/** What a run says: a miss is one only of a reply that got to work. `asked` stopped at a question for the person, `cut` ran
 * out of time before its first step, `failed` ended with an error or never answered. */
export function outcome(task, ids, reply) {
  if (!reply || reply.error) return 'failed';
  if (reply.status === 'streaming' && !reply.tools?.length && !reply.needsYou) return 'cut';
  const found = verdict(task, ids);
  if (found !== 'missed') return found;
  if (reply.needsYou || reply.tools?.some(({ name }) => name === 'AskUserQuestion')) return 'asked';
  return 'missed';
}

/** The last reply with the steps of all of them: Faber may send a second turn by itself before the look that ends a run. */
export function whole(conversation) {
  const replies = conversation.messages.filter(({ role }) => role === 'assistant');
  return replies.length ? { ...replies.at(-1), acts: replies[0].acts, tools: replies.flatMap(({ tools }) => tools ?? []) } : undefined;
}

async function one(faber, dir, task, choice, names) {
  const folder = seed(join(dir, 'work', task.id), task.files);
  const projectId = await faber.project(folder, false);
  const id = await faber.send(task.ask, { projectId, ...choice });
  const began = Date.now();
  let reply;
  for (let settled = 0; Date.now() - began < LIMIT && settled < 3; await sleep(400)) {
    reply = whole(await faber.ask('open', { id }));
    // What it opens comes before its first change; a few more looks let one opened beside it show.
    if (reply && (reply.status !== 'streaming' || reply.needsYou || reply.tools?.some(({ name }) => WRITES.test(name) || name === 'AskUserQuestion'))) settled += 1;
  }
  await faber.ask('interrupt', { id }).catch(() => {});
  const route = reply?.acts?.find((act) => act.kind === 'route');
  const ids = opened(reply?.tools, names);
  return { id: task.id, verdict: outcome(task, ids, reply), opened: ids, model: `${reply?.model ?? '?'}/${reply?.effort ?? '?'}`, reason: reply?.reason, why: route?.why, tools: (reply?.tools ?? []).map(({ name }) => name), steps: (reply?.tools ?? []).map(({ input }) => JSON.stringify(input ?? '').slice(0, 400)), secs: Math.round((Date.now() - began) / 1000), error: reply?.error, words: reply?.text?.slice(0, 300) };
}

async function main(argv) {
  const string = { type: 'string' };
  const { values } = parseArgs({ args: argv, options: { tools: string, vendor: { ...string, default: 'auto' }, model: string, effort: string, only: string, 'at-once': { ...string, default: '6' }, json: string } });
  if (!values.tools || !existsSync(join(values.tools, 'installed.json'))) throw new Error('--tools is the tools folder of a Faber data folder');
  const vendors = (values.vendor === 'auto' ? ['claude', 'codex'] : [values.vendor]).filter(installed);
  if (!vendors.length) throw new Error(`${values.vendor} is not installed`);
  const catalog = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../src/projects/tools/tools.json'), 'utf8')).skills;
  const names = new Map(catalog.flatMap(({ id, cliName }) => [[id, id], ...(cliName ? [[cliName, id]] : [])]));
  const dir = mkdtempSync(join(tmpdir(), 'faber-skill-eval-'));
  // Skills alone: a server or an audio runtime is not chosen from the lines this measures.
  const store = join(dir, 'state', 'tools');
  mkdirSync(store, { recursive: true });
  cpSync(join(values.tools, 'plugin'), join(store, 'plugin'), { recursive: true });
  const ledger = Object.entries(JSON.parse(readFileSync(join(values.tools, 'installed.json'), 'utf8')));
  writeFileSync(join(store, 'installed.json'), JSON.stringify(Object.fromEntries(ledger.filter(([id]) => existsSync(join(store, 'plugin', 'skills', id))))));
  const faber = await openFaber(dir, vendors);
  const results = [];
  try {
    await faber.confirmPlans(vendors);
    const queue = TASKS.filter(({ id }) => !values.only || values.only.split(',').some((part) => id.includes(part)));
    const { vendor, model, effort } = values;
    await Promise.all(Array.from({ length: Number(values['at-once']) }, async () => {
      for (let task; (task = queue.shift());) {
        const found = await one(faber, dir, task, { vendor, model, effort }, names).catch((error) => ({ id: task.id, verdict: 'failed', opened: [], error: error.message }));
        results.push(found);
        console.log([found.verdict, found.id, found.model, found.why ?? found.reason, found.opened.join('+') || '-', `${found.secs}s`, found.error ?? ''].join(' | '));
      }
    }));
    const count = (name) => results.filter((one) => one.verdict === name).length;
    console.log(`${count('right')} right, ${count('missed')} missed, ${count('wrong')} wrong, ${count('waste')} waste, ${count('asked')} asked first, ${count('cut')} cut, ${count('failed')} failed of ${results.length}; US$ ${faber.spent().usd.toFixed(2)} at API prices`);
    if (values.json) writeFileSync(values.json, JSON.stringify(results, null, 1));
  } finally {
    await faber.stop();
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }).catch(() => console.error(`left behind: ${dir}`));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
  // A process one of the agents left behind may still hold a pipe of this one.
  process.exit();
}
