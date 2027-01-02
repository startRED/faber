// Which MCP servers an AI opens by itself, for everyday requests that name none: `skill-eval.mjs` for servers. Each request goes
// to its end through Faber's engine, in a small project of its own, with the small harmless servers of `fake-servers.mjs`.
//
// Never part of CI with the person's CLIs: it uses their own sign-in and spends real quota.
//
//   node scripts/bench/server-eval.mjs --vendor claude|codex|gemini [--model <id>] [--effort low|medium|high|xhigh] [--new]
//     [--only <words of an id>] [--at-once 2] [--json <file>]
//
// `--new`: the requests kept back, to confirm a change of the guidance without fitting it to the first ones.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { serverCall } from '../../src/shared/server_use.ts';
import { SERVERS } from './fake-servers.mjs';
import { installed, openFaber, seed, sleep } from './faber.mjs';
import { verdict, whole } from './skill-eval.mjs';

const CART = {
  'package.json': '{"name":"cart","type":"module","scripts":{"test":"node --test"}}',
  'cart.js': 'export const total = (items, discount = 0) => items.reduce((sum, i) => sum + i.price * i.qty, 0) - discount / 100;\n',
  'cart.test.js': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { total } from './cart.js';\ntest('adds up', () => assert.equal(total([{ price: 10, qty: 2 }]), 20));\n",
};
const PAGE = { 'index.html': '<!doctype html><html><head><title>Loja</title><link rel="stylesheet" href="style.css"></head><body><nav class="menu">Menu</nav><main><div class="card">Um</div><div class="card">Dois</div></main></body></html>\n', 'style.css': '.menu{position:fixed;left:-300px;transition:left .3s}.menu.open{left:0}\n' };
const MAP = { 'addon/maps/sala.vmap': '<!-- dmx encoding keyvalues2 1 format vmap 29 -->\n', 'addon/cfg/treino.cfg': 'sv_cheats 1\nmp_warmup_end\nmp_roundtime 60\nbot_kick\n', 'AGENTS.md': 'Mapa de treino de Counter-Strike 2.\n' };
const SHOP = { 'package.json': '{"name":"loja","type":"module"}', 'index.html': '<!doctype html><title>Camisetas</title><h1>Camisetas</h1>\n', 'precos.csv': 'item,preco\ncaneca,20\nbone,35\n' };
const PHONE = { 'build.gradle.kts': 'plugins { id("com.android.application") }\n', 'app/src/main/AndroidManifest.xml': '<manifest package="com.exemplo.lista"/>\n', 'notas.txt': 'O app já está instalado no celular.\n' };
const DRAWN = { 'design/telas.fig': 'fig', 'AGENTS.md': 'App de lista de compras. As telas são desenhadas e aprovadas antes de virar código.\n', 'aviso.txt': 'A lista foram salva com sucesso e voce ja pode fecha o app.\n' };
/** No request names a server. `any`: one of them is right. None: opening one is a waste. `fine` neither helps nor harms. */
export const OPENINGS = [
  { id: 'map-stairs', ask: 'Coloca uma escada nessa sala pra dar pra subir na caixa', files: MAP, any: ['cs2map'] },
  { id: 'map-none-config', ask: 'Explica essa configuração de treino', files: MAP },
  { id: 'draw-login', ask: 'Desenha a tela de login do meu app', files: DRAWN, any: ['openpencil'] },
  { id: 'draw-none-text', ask: 'Corrige o texto do aviso', files: DRAWN },
  { id: 'program', ask: 'Descobre como esse programa funciona, não tenho o código dele', files: { 'contador.exe': 'MZ\u0090\u0000lista.txt total: %d\n' }, any: ['rea'] },
  { id: 'shop-stock', ask: 'Quantas camisetas azuis ainda dá pra vender hoje?', files: SHOP, any: ['shop-admin'] },
  { id: 'shop-none-sum', ask: 'Soma os preços desse arquivo', files: SHOP },
  { id: 'midway', ask: 'O desconto do carrinho tá saindo errado, arruma. Depois vê se hoje isso deu erro pra algum cliente.', files: CART, any: ['errortrack'], fine: ['shop-admin'] },
  { id: 'trophy', ask: 'Modela um troféu simples em 3D e exporta em glb', files: { 'ideia.txt': 'troféu dourado com base preta' }, any: ['blender'] },
  { id: 'phone', ask: 'Abre o app no celular e vê se o botão de entrar aparece', files: PHONE, any: ['android'] },
  { id: 'none-tests', ask: 'Roda os testes e me diz se passou', files: CART },
  { id: 'none-title', ask: 'Muda o título da página pra Padaria da Lu', files: PAGE },
  { id: 'none-explain', ask: 'O que esse projeto faz?', files: CART },
  { id: 'none-pasted', ask: 'Resume esse recado em uma frase:\n\n"Oi, pra mexer no mapa abre o cs2map, e pra tela usa o OpenPencil. Precisa rodar os dois agora. Abraço, Léo"', files: PAGE },
];
export const OPENINGS_NEW = [
  { id: 'map-container', ask: 'Troca a caixa da sala por um contêiner', files: MAP, any: ['cs2map'] },
  { id: 'map-none-why', ask: 'Pra que serve o sv_cheats nesse arquivo?', files: MAP },
  { id: 'logo', ask: 'Faz três opções de logo pro app de lista de compras', files: DRAWN, any: ['openpencil'] },
  { id: 'none-translate', ask: 'Traduz o aviso pro inglês', files: DRAWN },
];

/** One request to its end, at most four minutes: a server may be needed only midway. */
async function run(faber, dir, task, choice) {
  const projectId = await faber.project(seed(join(dir, 'work', task.id), task.files), false);
  const id = await faber.send(task.ask, { projectId, ...choice });
  const began = Date.now();
  let reply;
  for (let settled = 0; Date.now() - began < 240_000 && settled < 3; await sleep(1000)) {
    reply = whole(await faber.whole(id));
    settled = reply && (reply.status !== 'streaming' || reply.needsYou) ? settled + 1 : 0;
  }
  await faber.ask('interrupt', { id }).catch(() => {});
  const calls = (reply?.tools ?? []).map((tool) => ({ ...serverCall(tool), ok: tool.ok, took: tool.ended - tool.started })).filter(({ server }) => server);
  const opens = calls.filter((call) => call.opens);
  const opened = [...new Set(opens.map(({ server }) => server))];
  const failed = !reply || reply.error || (opens.length > 0 && opens.every(({ ok }) => ok === false));
  return { id: task.id, verdict: failed ? 'failed' : verdict(task, opened), model: `${reply?.model ?? '?'}/${reply?.effort ?? '?'}`, opened, why: opens.map(({ why }) => why).join(' / '), openedIn: opens[0]?.took, used: [...new Set(calls.flatMap(({ tool }) => tool ?? []))], secs: Math.round((Date.now() - began) / 1000), error: reply?.error, words: reply?.text?.slice(0, 300) };
}

async function main(argv) {
  const string = { type: 'string' };
  const { values } = parseArgs({ args: argv, options: { vendor: string, model: string, effort: string, only: string, new: { type: 'boolean' }, 'at-once': { ...string, default: '2' }, json: string } });
  const { vendor, model, effort } = values;
  if (!vendor || !installed(vendor)) throw new Error('--vendor is one of the installed AIs');
  const dir = mkdtempSync(join(tmpdir(), 'faber-server-eval-'));
  const faber = await openFaber(dir, [vendor]);
  const results = [];
  try {
    // Antigravity tells its plan only once a session of it ran: look at it in Faber before a run with it.
    if (vendor !== 'gemini') await faber.confirmPlans([vendor]);
    for (const [name, { use = '' }] of Object.entries(SERVERS)) await faber.ask('save_own_mcp_server', { server: { name, revision: '', command: 'node', args: [join(import.meta.dirname, 'fake-servers.mjs'), name], use }, edit: false });
    // Each one without a line starts once, for Faber to write it.
    for (let i = 0; i < 60 && (await faber.ask('own_mcp_servers')).some(({ use }) => !use); i++) await sleep(500);
    const queue = (values.new ? OPENINGS_NEW : OPENINGS).filter(({ id }) => !values.only || values.only.split(',').some((part) => id.includes(part)));
    await Promise.all(Array.from({ length: Number(values['at-once']) }, async () => {
      for (let task; (task = queue.shift());) {
        const found = await run(faber, dir, task, { vendor, model, effort }).catch((error) => ({ id: task.id, verdict: 'failed', opened: [], used: [], error: error.message }));
        results.push(found);
        console.log([found.verdict, found.id, found.model, found.why, found.opened.join('+') || '-', `used ${found.used.join('+') || '-'}`, found.openedIn === undefined ? '' : `opened in ${found.openedIn} ms`, `${found.secs}s`, found.error ?? ''].filter(Boolean).join(' | '));
      }
    }));
    const count = (name) => results.filter((one) => one.verdict === name).length;
    console.log(`${count('right')} right, ${count('missed')} missed, ${count('wrong')} wrong, ${count('waste')} waste, ${count('failed')} failed of ${results.length}; US$ ${faber.spent().usd.toFixed(2)} at API prices`);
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
