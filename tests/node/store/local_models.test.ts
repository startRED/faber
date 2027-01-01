import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { found, imported, lmStudioModels, runnerFor } from '../../../src/engine/local/found.ts';
import type { LocalModel, LocalPc } from '../../../src/shared/store.ts';
import type { Header } from '../../../src/store/local_models/gguf.ts';
import { BASALT } from '../../../src/store/local_models/basalt.ts';
import { SERVER } from '../../../src/store/local_models/pc.ts';
import { agentEnvironment, argumentsOf, arrived, checked, environment, filesOf, leftOfAgent, modelOf, partOf, placeOf, readsPictures, suited } from '../../../src/store/local_models.ts';

const folder = (run: (home: string) => void): void => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'local-'));
  try {
    run(home);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
};
const write = (file: string, text = ''): string => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
};
const after = (args: readonly string[], flag: string): string | undefined => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const good = (model: LocalModel): LocalModel => {
  const seen = checked(model);
  assert.ok('model' in seen, JSON.stringify(seen));
  return seen.model;
};

test('the settings of LM Studio come along and become the flags of the engine', () =>
  folder((home) => {
    // The model sits outside LM Studio's library, one folder deeper than there.
    const file = write(path.join(home, 'disk/maker/Big-abliterated-GGUF/Q4/Big-UD-Q4_K_S-00001-of-00002.gguf'));
    const internal = path.join(home, '.lmstudio/apps/bionic/.internal');
    write(path.join(internal, 'settings.json'), '{"localModels":{"autoFitMinContextLength":65536}}');
    const field = (key: string, value: unknown) => ({ key, value });
    const load = [
      field('llm.load.llama.cpuThreadPoolSize', 8),
      field('llm.load.numParallelSessions', 2),
      field('llm.load.llama.kCacheQuantizationType', { checked: true, value: 'q8_0' }),
      field('llm.load.llama.vCacheQuantizationType', { checked: false, value: 'q4_0' }),
      field('llm.load.llama.speculativeDecoding.draftMtp', true),
      field('llm.load.llama.speculativeDecoding.draftMaxTokens', 3),
      field('llm.load.llama.physicalBatchSize', 1_000_000),
      field('llm.load.something.new', 1),
    ];
    const kept = { operation: { fields: [field('llm.prediction.reasoning.budgetTokens', { checked: true, value: 2048 })] }, load: { fields: load } };
    write(path.join(internal, 'user-concrete-model-default-config/maker/Big-abliterated-GGUF/Big-UD-Q4_K_S-00001-of-00002.gguf.json'), JSON.stringify(kept));

    assert.equal(imported(modelOf(file, 'one'), home, 40_960)?.context, 40_960, 'the model was made for less');
    const model = imported(modelOf(file, 'one'), home, 1_048_576);
    assert.ok(model);
    assert.equal(model.name, 'Big abliterated');
    const args = argumentsOf(good(model), 4000);
    const flags = { '--ctx-size': '65536', '--threads': '8', '--parallel': '2', '--cache-type-k': 'q8_0', '--reasoning-budget': '2048', '--spec-type': 'draft-mtp', '--spec-draft-n-max': '3', '--host': '127.0.0.1' };
    for (const [flag, value] of Object.entries(flags)) assert.equal(after(args, flag), value, flag);
    assert.equal(after(args, '--cache-type-v'), undefined, "a switch left off is the engine's own choice");
    assert.equal(after(args, '--batch-size'), undefined, 'a value outside the limits stays behind alone');
    assert.equal(imported(modelOf(path.join(home, 'x/y/other.gguf'), 'two'), home), null);
  }));

test('the key is never on the command line and the sign-in never leaves', () => {
  const model = modelOf('m.gguf', 'one');
  assert.ok(!argumentsOf(model, 1).some((word) => word.includes('secret')));
  const server = environment({ program: `x/${SERVER}`, libraries: ['x'] }, 'secret', 'bin');
  assert.deepEqual(server, { LLAMA_API_KEY: 'secret', PATH: `x${path.delimiter}bin` });
  const agent = agentEnvironment(model, 4000, 'secret', 'intranet');
  // The address without a token would send the person's own sign-in to the local server.
  assert.equal(agent['ANTHROPIC_BASE_URL'], 'http://127.0.0.1:4000');
  assert.equal(agent['ANTHROPIC_AUTH_TOKEN'], 'secret');
  assert.equal(agent['ANTHROPIC_API_KEY'], 'secret', 'a saved key would travel beside the token');
  // Nor the conversation through a proxy or to another provider the person's environment names.
  assert.equal(agent['NO_PROXY'], 'intranet,127.0.0.1');
  assert.equal(agentEnvironment(model, 4000, 'secret')['no_proxy'], '127.0.0.1');
  assert.equal(agent['API_FORCE_IDLE_TIMEOUT'], '0', 'a request that waits behind another conversation is not cut after five minutes');
  for (const name of ['CLAUDE_CODE_USE_GATEWAY', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_CUSTOM_HEADERS']) assert.equal(agent[name], null, name);
});

test("flags and reports the person's own environment names never reach the two programs", () => {
  const server = environment({ program: SERVER, libraries: [] }, 'secret', undefined, ['LLAMA_ARG_TOOLS', 'llama_arg_rpc', 'llama_api_key', 'LLAMA_ARG_HF_REPO', 'OLLAMA_HOST', 'TEMP']);
  assert.deepEqual(Object.entries(server).filter(([, value]) => value === null).map(([name]) => name), ['LLAMA_ARG_TOOLS', 'llama_arg_rpc', 'llama_api_key', 'LLAMA_ARG_HF_REPO']);
  assert.deepEqual([server['LLAMA_API_KEY'], Object.keys(server).at(-2)], ['secret', 'LLAMA_API_KEY'], 'the last of two spellings of a name counts');

  const inherited = ['OTEL_LOG_USER_PROMPTS', 'OTEL_EXPORTER_OTLP_ENDPOINT', 'otel_logs_exporter', 'CLAUDE_CODE_OTEL_CONTENT_MAX_LENGTH'];
  const agent = agentEnvironment(modelOf('m.gguf', 'one'), 4000, 'secret', undefined, [...inherited, 'TEMP']);
  for (const name of [...inherited, 'CLAUDE_CODE_ENABLE_TELEMETRY', 'BETA_TRACING_ENDPOINT', 'ENABLE_BETA_TRACING_DETAILED']) assert.equal(agent[name], null, name);
  assert.ok(!('TEMP' in agent));
});

test("the person's accounts, profiles and models reach neither program", () => {
  const model = modelOf('m.gguf', 'one');
  const theirs = ['ANTHROPIC_PROFILE', 'ANTHROPIC_CONFIG_DIR', 'ANTHROPIC_FEDERATION_RULE_ID', 'ANTHROPIC_ORGANIZATION_ID', 'ANTHROPIC_MODEL', 'anthropic_workspace_id'];
  const agent = agentEnvironment(model, 4000, 'secret', undefined, [...theirs, 'anthropic_auth_token', 'ANTHROPIC_BASE_URL']);
  for (const name of [...theirs, 'CLAUDE_CODE_OAUTH_REFRESH_TOKEN', 'CLAUDE_CODE_SUBAGENT_MODEL_FORCE']) assert.equal(agent[name], null, name);
  assert.equal(agent['ANTHROPIC_BASE_URL'], 'http://127.0.0.1:4000');
  const names = Object.keys(agent);
  assert.ok(names.indexOf('anthropic_auth_token') < names.indexOf('ANTHROPIC_AUTH_TOKEN'), 'the last of two spellings of a name counts');
  for (const name of ['ANTHROPIC_DEFAULT_FABLE_MODEL', 'ANTHROPIC_SMALL_FAST_MODEL', 'CLAUDE_CODE_SUBAGENT_MODEL']) assert.equal(agent[name], 'one', name);
  const keys = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'HF_TOKEN'];
  const server = environment({ program: SERVER, libraries: [] }, 'secret', undefined, [...keys, 'CUDA_VISIBLE_DEVICES']);
  assert.deepEqual(Object.keys(server).filter((name) => server[name] === null), keys);
});

test('what an agent of a model on this PC was given is known when it starts a Faber of its own', () => {
  const given = agentEnvironment(modelOf('m.gguf', 'one'), 4000, 'secret', 'intranet');
  const env = { FABER_AGENT_DEPTH: '1', TEMP: 'x', ...Object.fromEntries(Object.entries(given).filter(([, value]) => value !== null)) } as Record<string, string>;
  const left = leftOfAgent(env);
  for (const name of ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'CLAUDE_CODE_MAX_OUTPUT_TOKENS']) assert.ok(left.includes(name), name);
  assert.deepEqual(Object.keys(env).filter((name) => !left.includes(name)), ['FABER_AGENT_DEPTH', 'TEMP', 'NO_PROXY', 'no_proxy']);
  // A gateway of the person's own is theirs, whoever started Faber.
  assert.deepEqual(leftOfAgent({ ...env, ANTHROPIC_BASE_URL: 'https://gateway.example' }), []);
  const { FABER_AGENT_DEPTH: _, ...byPerson } = env;
  assert.deepEqual(leftOfAgent(byPerson), []);
});

/** What the agent's program keeps free before it sums a conversation up (measured on 2.1.357): the longest answer, and this. */
const KEPT = 13_000;
test('a conversation gets room to work in whatever the context', () => {
  for (const context of [32_768, 65_536, 131_072, 262_144]) {
    const agent = agentEnvironment({ ...modelOf('m.gguf', 'one'), context }, 1, 'k');
    const of = (name: string): number => Number(agent[name]);
    const [answer, read] = [of('CLAUDE_CODE_MAX_OUTPUT_TOKENS'), of('CLAUDE_CODE_FILE_READ_MAX_OUTPUT_TOKENS')];
    const full = of('CLAUDE_CODE_MAX_CONTEXT_TOKENS') - Math.min(answer, 20_000) - KEPT;
    assert.ok(full >= context / 2, `${context}: summed up at ${full}, before half of it is used`);
    assert.ok(full + read + answer <= context, `${context}: a file read at the limit leaves no room for the summary`);
    assert.ok(read * 3 <= full, `${context}: three files fill it again after each summary`);
    assert.equal(of('MAX_MCP_OUTPUT_TOKENS'), read);
    assert.ok(of('BASH_MAX_OUTPUT_LENGTH') <= read * 3);
  }
});

test("only a model's first part is offered", () =>
  folder((home) => {
    const at = path.join(lmStudioModels(home), 'maker', 'model');
    for (const name of ['a-00001-of-00002.gguf', 'a-00002-of-00002.gguf', 'mmproj-F16.gguf', 'b-Q8_0.gguf', 'readme.md', 'deeper/Q4/c-Q4_0.gguf']) write(path.join(at, name));
    const seen = found([lmStudioModels(home)]);
    assert.deepEqual(seen.map((file) => path.basename(file)), ['a-00001-of-00002.gguf', 'b-Q8_0.gguf', 'c-Q4_0.gguf']);
    assert.deepEqual(filesOf(seen[0]!), [path.join(at, 'a-00001-of-00002.gguf'), path.join(at, 'a-00002-of-00002.gguf')]);
    assert.deepEqual(filesOf(seen[1]!), [path.join(at, 'b-Q8_0.gguf')]);
  }));

test('the newest engine for the graphics card wins, with its libraries', () =>
  folder((home) => {
    const backends = path.join(home, '.lmstudio', 'extensions', 'backends');
    const names = ['llama.cpp-win-x86_64-avx2-9.9.9', 'llama.cpp-win-x86_64-nvidia-cuda13-avx2-2.9.0', 'llama.cpp-win-x86_64-nvidia-cuda13-avx2-2.10.0'];
    for (const name of names) write(path.join(backends, name, SERVER));
    const newest = path.join(backends, names[2]!);
    write(path.join(newest, 'backend-manifest.json'), '{"vendor_lib_package_names":["cuda13-v1","../../outside"]}');
    mkdirSync(path.join(backends, 'vendor', 'cuda13-v1'), { recursive: true });
    mkdirSync(path.join(home, '.lmstudio', 'outside'), { recursive: true });
    const data = path.join(home, 'faber');
    assert.deepEqual(runnerFor(undefined, data, home), { program: path.join(newest, SERVER), libraries: [path.join(backends, 'vendor', 'cuda13-v1'), newest] });
    assert.equal(runnerFor(path.join(home, 'gone.exe'), data, home), null, 'a chosen engine that left is not replaced in silence');
    assert.equal(runnerFor(write(path.join(home, 'other.exe')), data, home), null, 'a changed file cannot name another program');
    const own = write(path.join(data, 'faber-trust', 'local-engine', 'b13489-cuda', SERVER));
    assert.equal(runnerFor(undefined, data, home)?.program, own, 'the one the person asked Faber for comes first');
  }));

test('a model gets settings that suit it and the PC', () => {
  const small: LocalPc = { memory: 32_000, graphics: 8_151, cuda: true };
  const header = (experts: boolean, context: number): Header => ({ architecture: 'x', experts, context, drafts: experts, silent: false });
  const large = suited('m.gguf', 'one', header(true, 1_048_576), small);
  assert.deepEqual([large.context, large.draft, large.cacheK], [65_536, 3, 'q8_0']);
  assert.equal(suited('m.gguf', 'one', header(false, 131_072), small).context, 32_768, 'the card also holds the conversation');
  assert.equal(suited('m.gguf', 'one', header(false, 131_072), { ...small, graphics: 16_300 }).context, 65_536);
  assert.equal(suited('m.gguf', 'one', header(true, 40_960), small).context, 40_960, 'never past what it was made for');
  const cached = argumentsOf({ ...large, expertCache: true, cpuExperts: 20 }, 1);
  assert.equal(after(cached, '--cpu-moe'), '--moe-cache-fit');
  assert.equal(after(cached, '--n-cpu-moe'), undefined, 'the two ways of placing the experts exclude each other');
});

test('a value the engine would refuse is named before it starts', () =>
  folder((home) => {
    const model = modelOf(write(path.join(home, 'm.gguf')), 'one');
    good(model);
    const errorOf = (change: Partial<LocalModel>): string | undefined => {
      const seen = checked({ ...model, ...change });
      return 'error' in seen ? seen.error : undefined;
    };
    assert.equal(errorOf({ context: 2048 }), 'error.localModel.value');
    assert.equal(errorOf({ cacheK: 'q8_0 --host 0.0.0.0' }), 'error.localModel.value');
    assert.equal(errorOf({ name: '  ' }), 'error.localModel.name');
    const args = argumentsOf(good({ ...model, extra: '--moe-cache 4 --chat-template-file "C:/my files/t.jinja" --prefix ""' }), 4000);
    assert.deepEqual(args.slice(-6), ['--moe-cache', '4', '--chat-template-file', 'C:/my files/t.jinja', '--prefix', '']);
    // Its address, its key and its files stay Faber's, however they are written.
    for (const extra of ['--host 0.0.0.0', '--threads 4 --host=0.0.0.0', '"--port" 80', '--api_key x', '-m other.gguf', '--mcp-servers-config x.json', '--tools all', '--rpc 10.0.0.2:50052', '-hf a/b', '--hf-repo=a/b', '--model_url https://x/m.gguf', '-dr a/b', '--models-dir C:/', '--log-file C:/all.txt'])
      assert.equal(errorOf({ extra }), 'error.localModel.extra', extra);
    assert.equal(errorOf({ file: path.join(home, 'gone.gguf') }), 'error.localModel.file');
  }));

test('a download has no place outside its folder, and its part carries the digest', () =>
  folder((home) => {
    const file = (at: string) => ({ path: at, url: 'https://x', size: 4, sha256: 'ABCDEF0123456789' });
    const download = { id: 'd', name: 'd', engine: false, folder: home, files: [file('a/m.gguf')] };
    assert.equal(placeOf(download, file('../m.gguf')), null);
    assert.equal(partOf(download, file('C:/m.gguf')), process.platform === 'win32' ? null : path.join(home, 'C:/m.gguf.ABCDEF01.part'));
    const part = partOf(download, download.files[0]!);
    assert.equal(part, `${path.join(home, 'a', 'm.gguf')}.ABCDEF01.part`);
    assert.equal(arrived(download), 0);
    write(part!, '123456');
    assert.equal(arrived(download), 4, 'never more than the file has');
  }));

test('a .basalt file that holds the part that reads pictures starts with it', () =>
  folder((home) => {
    const model = (name: string, table: string, extra = '') => good({ ...modelOf(write(path.join(home, name), table), 'one'), extra });
    const sees = model('Sees.basalt', 'BASALTMF\0dense\0vision/mmproj\0');
    const blind = model('Blind.basalt', 'BASALTMF\0dense\0');
    assert.deepEqual([after(argumentsOf(sees, 1), '--vision'), argumentsOf(blind, 1).includes('--vision')], ['dynamic', false], 'Basalt does not start with the word for a file without the part');
    assert.deepEqual([sees, blind, { ...sees, extra: '--vision off' }, { ...sees, extra: '--vision=off' }].map(readsPictures), [true, false, false, false]);
    const gguf = modelOf(write(path.join(home, 'm.gguf')), 'two');
    assert.deepEqual([gguf, { ...gguf, extra: '--mmproj p.gguf' }].map(readsPictures), [false, true]);
  }));

test('a .basalt file gets the words of its own engine, on this PC only and with its key in a file', () =>
  folder((home) => {
    const file = write(path.join(home, 'Big.basalt'));
    const model = good({ ...modelOf(file, 'one'), cacheK: 'q8_0', cacheV: 'q8_0', threads: 8, parallel: 2, thinking: 2048, extra: '--ram-reserve-mib 3000' });
    const args = argumentsOf(model, 4000, 'k.key');
    const flags = { '--model': file, '--alias': 'one', '--host': '127.0.0.1', '--port': '4000', '--api-key-file': 'k.key', '--max-context': '65536', '--max-running': '2', '--kv': 'int8', '--reasoning-budget-tokens': '2048', '--idle-unload': '600', '--ram-reserve-mib': '3000', '--health-loading': '503' };
    for (const [flag, value] of Object.entries(flags)) assert.equal(after(args, flag), value, flag);
    assert.equal(args[0], 'serve');
    assert.ok(!args.includes('--threads') && !args.includes('--ctx-size'), "the other engine's words would stop it");
    assert.equal(after(argumentsOf({ ...model, thinking: 0 }, 1), '--reasoning-effort'), 'none', 'a budget of 0 would be no limit there');
    assert.equal(good({ ...model, effort: 'xhigh' }).effort, 'xhigh');
    assert.deepEqual(checked({ ...model, effort: 'huge' }), { error: 'error.localModel.value' }, 'the agent would refuse to start with it');
    for (const extra of ['--host 0.0.0.0', '--api-key=x', '--config x.json', '--web-port 1', '--script x.py', '--trace-dir x', '--hos 0.0.0.0', '-h', '--something-new']) assert.deepEqual(checked({ ...model, extra }), { error: 'error.localModel.extraPack' }, extra);
    for (const [draft, spec] of [[0, '0'], [1, '2'], [3, '4'], [null, undefined]] as const) assert.equal(after(argumentsOf({ ...model, draft }, 1), '--spec'), spec, 'it counts the token before the guesses');
    assert.ok(Number(after(argumentsOf({ ...model, topP: 0 }, 1), '--top-p')) > 0, 'it refuses 0');
    assert.ok(!args.some((word) => word.startsWith('--conversation-cache')), 'without a folder it keeps none');
    const keeps = argumentsOf({ ...model, extra: '--conversation-cache-disk-mib 0' }, 1, 'k.key', 'E:/kept');
    assert.deepEqual([after(keeps, '--conversation-cache-dir'), after(keeps, '--conversation-cache-disk-mib'), keeps.slice(-2)], ['E:/kept', '16384', ['--conversation-cache-disk-mib', '0']], "the person's word comes last, and wins");
    const server = environment({ program: BASALT, libraries: [] }, 'secret', undefined, ['BASALT_BIN_DIR', 'PYTHONPATH', 'PYTHONHOME', 'TEMP']);
    assert.deepEqual(Object.keys(server).filter((name) => server[name] === null), ['BASALT_BIN_DIR', 'PYTHONPATH', 'PYTHONHOME']);
    assert.ok(!Object.values(server).includes('secret'), 'it reads the key from the file alone');
  }));
