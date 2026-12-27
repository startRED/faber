import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { AllHandlers, Handler } from '../../../src/contract/handlers.ts';
import type { CommandArgs } from '../../../src/contract/commands.ts';
import type { Launcher, Net, Services } from '../../../src/contract/ports.ts';
import { installError, installOrigins } from '../../../src/engine/tools/commands.ts';
import { whileInstalling } from '../../../src/engine/tools/install_hold.ts';
import { ownSetup } from '../../../src/engine/tools/own_setup.ts';
import { testSource } from '../../../src/engine/tools/test_source.ts';
import { type SetupParts, type TerminalCommand, vendorOf } from '../../../src/engine/tools/setup.ts';
import { InstallRefused, launchName } from '../../../src/projects/tools/kits.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { CheckResult, OpenHit, PreparedReplacement, ToolRow } from '../../../src/shared/host.ts';
import type { ToolInventoryList } from '../../../src/shared/projects.ts';
import { item, NODE, server, shop } from '../projects/support/tool_store.ts';
import { temporaryFolder } from '../temp.ts';
import { keyOf } from './support/desk.ts';
import { fakeInstaller } from './support/installer.ts';
import { toolsBench } from './support/tools.ts';

// Nobody's own folders are read.
process.env['USERPROFILE'] = process.env['HOME'] = temporaryFolder('home');

const caller = (handlers: AllHandlers) => <N extends keyof CommandArgs>(name: N, args: CommandArgs[N], checkRevoked = (): void => {}): Promise<unknown> => {
  const handler = handlers[name] as Handler<N> | undefined;
  assert.ok(handler, `nobody answers ${name}`);
  return Promise.resolve().then(() => handler(args, { outside: false, checkRevoked }));
};
/** The shell's part of an install: what was held and let go. */
const holding = () => {
  const held: string[] = [];
  const shell = (async (name: string) => void held.push(name)) as unknown as Services['shell'];
  return { held, shell };
};
const catalog = async (net?: Net) => {
  const runtime = { kind: 'file', source: 'https://github.com/x/y', sha256: 'aa', size: 3, weights_license: '', capability: 'computer', command: 'control.exe' } as const;
  const store = await shop([
    [item('careful'), { 'SKILL.md': 'x' }],
    [item('pages', 'browser', { server: server() }), { 'run.js': '' }],
    [item('computer-control', 'computer', { runtime }), { 'SKILL.md': 'x' }],
  ]);
  const fake = fakeInstaller(store);
  const { held, shell } = holding();
  const computer: string[] = [];
  const use = { withheld: async () => true, why: async () => undefined, launch: () => undefined, revoke: () => void computer.push('revoke'), endAll: () => void computer.push('end') };
  const bench = await toolsBench({ shop: () => ({ kits: store.kits, installer: fake.installer, node: () => NODE, vram: async () => null }), computer: use }, {}, { shell, ...(net ? { net } : {}) });
  return { ...bench, ...fake, shop: store, held, computer, call: caller(bench.engine.handlers) };
};

test('the list says what ships, what is here, and who put it here', async () => {
  const a = await catalog();
  await a.shop.remove('pages');
  writeFileSync(join(a.data, 'self-changes.jsonl'), '{"kind":"tools.install","id":"careful","how":"full_access","result":"installed","conv":"c1"}\n');
  const rows = (await a.call('tools_list', {})) as ToolRow[];
  const { careful, pages, control } = { careful: rows[0]!, pages: rows[1]!, control: rows[2]! };
  assert.deepEqual([careful.id, careful.installed, careful.enabled, careful.installedBy, careful.home], ['careful', true, true, { conv: 'c1', fullAccess: true }, 'https://github.com/test/fixture/tree/pin/skills']);
  assert.deepEqual([pages.installed, pages.enabled, pages.hasCopy, pages.server, pages.requiresNode, pages.version, pages.nodeAvailable], [false, false, false, true, true, '1', true]);
  assert.deepEqual([control.server, control.requiresNode, control.runtimeFits, control.runtimeDownloadSize], [true, false, true, 5]);
  assert.equal(((await a.call('tools_kits', {})) as { id: string }[])[0]?.id, 'essential');
});

test('a tool that needs a graphics card fits only what is free on it now', async () => {
  const runtime = { kind: 'file', source: 'https://github.com/x/y', sha256: 'aa', size: 3, weights_license: 'mit', capability: 'music', command: 'sing.exe', min_vram_mb: 4096 } as const;
  const store = await shop([[item('gpu-audio', 'music', { runtime }), { 'SKILL.md': 'x' }]]);
  let free: number | null = null;
  const bench = await toolsBench({ shop: () => ({ kits: store.kits, installer: fakeInstaller(store).installer, node: () => NODE, vram: async () => free }) });
  const fits = async (): Promise<boolean | undefined> => ((await caller(bench.engine.handlers)('tools_list', {})) as ToolRow[])[0]!.runtimeFits;
  for (const [mb, answer] of [[null, false], [4095, false], [4096, true]] as const) {
    free = mb;
    assert.equal(await fits(), answer, `${mb} MB`);
  }
});

test('an install by hand holds off an update, says "by you", and a refusal reaches the screen in its own words', async () => {
  const a = await catalog();
  await a.call('tools_install', { id: 'careful' });
  assert.deepEqual([a.did, a.held], [['install careful person'], ['holdInstall', 'releaseInstall']]);
  assert.deepEqual((await installOrigins(a.data)).get('careful'), { fullAccess: false });
  a.state.refusal = new InstallRefused('failed', 'error.tools.digest');
  assert.equal(await keyOf(a.call('tools_install', { id: 'careful' })), 'error.tools.digest');
  assert.equal(a.held.length, 4, 'let go after a failure too');
  assert.equal(await keyOf(a.call('tools_install', { id: 'no-such' })), 'error.tools.unknown');
  const taken = (): void => {
    throw new Fail('error.channel.revoked');
  };
  for (const [name, args] of [['tools_install', { id: 'careful' }], ['tools_remove', { id: 'careful' }], ['tools_set_enabled', { id: 'careful', enabled: false }], ['tools_restore', { id: 'careful' }]] as const) assert.equal(await keyOf(a.call(name, args, taken)), 'error.channel.revoked');
  assert.equal(a.did.length, 2);
});

test('whoever was given the server of a tool hears that it is off or gone, and that another copy is no taking back', async () => {
  const a = await catalog();
  const told: unknown[][] = [];
  Object.assign(a.engine.services.sessions, { serverGone: (...what: unknown[]) => void told.push(what) });
  for (const [name, args] of [['tools_set_enabled', { id: 'careful', enabled: false }], ['tools_set_enabled', { id: 'pages', enabled: false }], ['tools_set_enabled', { id: 'pages', enabled: true }], ['tools_remove', { id: 'pages' }]] as const) await a.call(name, args as never);
  const { plan } = (await a.call('tools_prepare_replacement', { id: 'pages' })) as PreparedReplacement;
  a.state.moved = true;
  await keyOf(a.call('tools_replace', { plan }));
  assert.equal(told.length, 2, 'nothing was replaced');
  a.state.moved = false;
  await a.call('tools_replace', { plan });
  const name = launchName({ id: 'pages' });
  assert.deepEqual(told, [[name], [name], [name, undefined, 'replaced']]);
});

test('only refusals the screen has words for keep them', () => {
  for (const key of ['error.tools.integrity', 'error.tools.vram', 'error.storage.unreachable']) assert.equal(installError(new InstallRefused('failed', key)).key, key);
  assert.equal(installError(new InstallRefused('failed', 'C:\\people\\ana')).key, 'error.tools.install');
  assert.equal(installError(new Error('error.tools.digest')).key, 'error.tools.install');
  assert.equal(installError(new InstallRefused('node')).key, 'error.tools.node');
});

test('switching, removing and undoing reach the store, and whoever has the computer lets go', async () => {
  const a = await catalog();
  await a.call('tools_set_enabled', { id: 'careful', enabled: false });
  assert.equal(((await a.call('tools_list', {})) as ToolRow[])[0]?.enabled, false);
  await a.call('tools_remove', { id: 'careful' });
  assert.equal(((await a.call('tools_list', {})) as ToolRow[])[0]?.installed, false);
  assert.deepEqual(a.computer, ['revoke', 'revoke']);
  await a.call('tools_remove', { id: 'computer-control' });
  assert.deepEqual(a.computer.slice(2), ['end', 'revoke']);
  await a.call('tools_restore', { id: 'careful' });
  await a.call('tools_clear_removed', {});
  assert.deepEqual(a.did, ['disable careful person', 'remove careful person', 'remove computer-control person', 'restore careful', 'clear']);
  a.state.refusal = new InstallRefused('failed', 'no');
  assert.equal(await keyOf(a.call('tools_remove', { id: 'pages' })), 'error.tools.remove');
  assert.equal(await keyOf(a.call('tools_set_enabled', { id: 'pages', enabled: true })), 'error.tools.toggle');
  assert.equal(await keyOf(a.call('tools_restore', { id: 'pages' })), 'error.tools.restore');
});

test('a replacement goes from the confirmed copy to today’s pin, and a changed copy stops it before the download', async () => {
  const a = await catalog();
  const { plan, from, to } = (await a.call('tools_prepare_replacement', { id: 'careful' })) as PreparedReplacement;
  assert.deepEqual([from, to, a.did], ['older', 'pin', []]);
  a.state.moved = true;
  assert.equal(await keyOf(a.call('tools_replace', { plan })), 'error.tools.install');
  a.state.moved = false;
  await a.call('tools_replace', { plan });
  assert.deepEqual(a.did, ['replace careful person']);
  await a.call('tools_replace', { plan: ((await a.call('tools_prepare_replacement', { id: 'computer-control' })) as PreparedReplacement).plan });
  assert.deepEqual(a.computer, ['end']);
});

test('the inventory lists the catalog’s tools beside each CLI’s own, also with no catalog', async () => {
  const a = await catalog();
  const own = join(a.project, '.claude', 'skills', 'mine');
  mkdirSync(own, { recursive: true });
  writeFileSync(join(own, 'SKILL.md'), '---\nname: mine\ndescription: x\n---\n');
  const lists = (await a.call('tools_inventory', { projectId: 'p' })) as ToolInventoryList[];
  const claude = lists.find((list) => list.vendor === 'claude')!.rows;
  assert.ok(claude.some((row) => row.name === 'mine' && row.source === 'project'));
  assert.deepEqual(claude.filter((row) => row.source === 'catalog').map((row) => [row.name, row.kind, row.enabled]), [['computer-control', 'server', true], ['pages', 'server', true], ['careful', 'skill', true]]);
  for (const projectId of ['gone', '']) assert.equal(await keyOf(a.call('tools_inventory', { projectId })), 'error.project.notFound');
  const bare = await toolsBench();
  assert.equal(((await caller(bare.engine.handlers)('tools_inventory', {})) as ToolInventoryList[]).length, 3);
  assert.equal(bare.engine.handlers.tools_install, undefined, 'no shop, no command that pretends');
});

test('a public search leaves this computer only while live web search is on', async () => {
  const asked: string[] = [];
  const net: Net = {
    async fetch(address) {
      asked.push(address);
      if (address.includes('skills.sh')) return Buffer.from(JSON.stringify({ skills: [{ id: 'a/b/zebra', skillId: 'zebra', name: 'zebra', installs: 5, source: 'a/b' }] }));
      throw new Error('down');
    },
  };
  const a = await catalog(net);
  await a.store.settings.change((settings) => ({ ...settings, webSearch: 'cached' }));
  assert.equal(await keyOf(a.call('tools_search', { query: 'zebra' })), 'error.tools.searchOff');
  assert.deepEqual(asked, []);
  await a.store.settings.change((settings) => ({ ...settings, webSearch: 'live' }));
  assert.deepEqual(((await a.call('tools_search', { query: 'zebra' })) as OpenHit[]).map((hit) => hit.source), ['a/b']);
  const down = await catalog({ fetch: async () => Promise.reject(new Error('down')) });
  assert.equal(await keyOf(down.call('tools_search', { query: 'zebra' })), 'error.tools.searchUnavailable');
});

test('the record names the conversation and Full access, a later removal clears it, and only its newest part is read', async () => {
  const dir = temporaryFolder('origins');
  const path = join(dir, 'self-changes.jsonl');
  assert.equal((await installOrigins(dir)).size, 0);
  const line = (kind: string, id: string, result: string, conv: string, how = 'once'): string => JSON.stringify({ kind: `tools.${kind}`, id, how, result, conv });
  const filler = `${'x'.repeat(1023)}\n`.repeat(260);
  writeFileSync(path, [
    line('install', 'old', 'installed', 'c0'), filler + line('install', 'a', 'allowed', 'c1'), line('install', 'a', 'installed', 'c1'), line('install', 'b', 'installed', 'c2', 'full_access'),
    line('install', 'c', 'failed', 'c3'), line('install', 'd', 'installed', 'c4'), line('remove', 'd', 'removed', 'c4'), 'not json', '{"kind":"tools.install","id":',
  ].join('\n'));
  assert.deepEqual([...(await installOrigins(dir))], [['a', { conv: 'c1', fullAccess: false }], ['b', { conv: 'c2', fullAccess: true }]]);
  const folder = temporaryFolder('origins');
  mkdirSync(join(folder, 'self-changes.jsonl'));
  assert.equal((await installOrigins(folder)).size, 0, 'a folder in its place is not read');
});

// ---- The setup guide ----

const guided = async ({ installed = true, account = 'signedIn' as 'signedIn' | 'signedOut', windows = true, net = async (_url: string): Promise<Uint8Array> => Promise.reject(new Error('offline')), download = async (_url: string, _dest: string): Promise<string> => '', programs = undefined as Services['programs'] | undefined } = {}) => {
  const did: string[] = [];
  const opened: TerminalCommand[] = [];
  const parts: SetupParts = {
    accounts: { check: async () => account, signedIn: async (vendor) => void did.push(`signed in ${vendor}`), gone: (vendor) => void did.push(`gone ${vendor}`), loginArgs: () => ['auth', 'login'] },
    breaks: () => [{ vendor: 'claude', kind: 'guide', version: '2.1.401', saw: 'faber-guide not listed' }],
    async terminal(command) {
      if (command.command.includes('&')) throw new Error('a shell character');
      opened.push(command);
    },
    install: { fetch: net, download, register: async () => void did.push('PATH') },
    windows,
  };
  const { held, shell } = holding();
  const launcher: Partial<Launcher> = { cli: (vendor) => (installed ? { command: vendor === 'codex' ? 'a & b' : `C:\\cli\\${vendor}.exe`, prefix: ['run'] } : undefined), refresh: async () => void did.push('look') };
  const bench = await toolsBench({ setup: parts }, {}, { shell, launcher: launcher as Launcher, ...(programs && { programs }) });
  return { ...bench, did, opened, held, call: caller(bench.engine.handlers) };
};

test('the check looks for the program again, asks its account, and says what an update broke', async () => {
  const a = await guided();
  assert.deepEqual(await a.call('setup_check', { vendor: ' Claude ' }), { vendor: 'claude', installed: true, account: 'signedIn', canInstall: true, broken: [{ vendor: 'claude', kind: 'guide', version: '2.1.401', saw: 'faber-guide not listed' }] } satisfies CheckResult);
  assert.deepEqual(a.did, ['look', 'signed in claude']);
  assert.ok(a.told.some(({ type }) => type === 'list'));
  const none = await guided({ installed: false, windows: false });
  assert.deepEqual(await none.call('setup_check', { vendor: 'antigravity' }), { vendor: 'gemini', installed: false, account: 'unknown', canInstall: false });
  assert.deepEqual(none.did, ['look', 'gone gemini'], 'nothing of a CLI that is gone is trusted');
  assert.equal(await keyOf(a.call('setup_check', { vendor: 'other' })), 'error.setup.check');
  assert.deepEqual([vendorOf('ChatGPT'), vendorOf('local')], ['codex', undefined]);
});

test('signing in opens the CLI’s own sign-in in a terminal the person sees, and nothing with a shell character', async () => {
  const a = await guided();
  await a.call('setup_sign_in', { vendor: 'claude' });
  assert.deepEqual([a.opened[0]?.command, a.opened[0]?.args], ['C:\\cli\\claude.exe', ['run', 'auth', 'login']]);
  assert.equal(await keyOf(a.call('setup_sign_in', { vendor: 'codex' })), 'error.setup.signIn');
  assert.equal(await keyOf((await guided({ installed: false })).call('setup_sign_in', { vendor: 'claude' })), 'error.setup.signIn');
  assert.equal(a.opened.length, 1);
});

test('an install says how it goes, holds off an update, and a failure keeps its key', async () => {
  const a = await guided();
  const key = await keyOf(a.call('setup_install', { vendor: 'claude' }));
  assert.match(key, /^(error|reason)\.setup\./);
  const last = a.told.findLast((event) => event.type === 'setup') as { vendor: string; step: string; error?: string };
  assert.deepEqual([last.vendor, last.step, last.error], ['claude', 'failed', key]);
  assert.deepEqual([a.held, a.did], [['holdInstall', 'releaseInstall'], []]);
  assert.equal(await keyOf((await guided({ windows: false })).call('setup_install', { vendor: 'claude' })), 'error.setup.unsupported');
  assert.equal(await keyOf(a.call('setup_install', { vendor: 'other' })), 'error.setup.unsupported');
});

test('an installer gets none of the marks and tokens of the AI session Faber was opened from', async (t) => {
  const marks = ['CLAUDECODE', 'FABER_AGENT_TOKEN', 'FABER_CONVERSATION'];
  for (const name of marks) process.env[name] = 'made up';
  t.after(() => marks.forEach((name) => delete process.env[name]));
  const bytes = Buffer.from('abc');
  const checksum = createHash('sha256').update(bytes).digest('hex');
  let env: Readonly<Record<string, string | null | undefined>> | undefined;
  const programs: Services['programs'] = {
    async run(asked) {
      env = asked.env;
      const bin = join(process.env['USERPROFILE']!, '.local', 'bin');
      mkdirSync(bin, { recursive: true });
      writeFileSync(join(bin, 'claude.exe'), bytes);
      return { code: 0, stdout: new Uint8Array(), stderr: new Uint8Array(), cut: false };
    },
  };
  const a = await guided({
    programs, net: async (url) => Buffer.from(url.endsWith('/latest') ? '2.1.89' : JSON.stringify({ platforms: { 'win32-x64': { checksum }, 'win32-arm64': { checksum } } })),
    download: async (_url, dest) => (writeFileSync(dest, bytes), checksum),
  });
  await a.call('setup_install', { vendor: 'claude' });
  assert.deepEqual(marks.map((name) => env?.[name]), [null, null, null]);
  assert.equal(env?.['FABER_AGENT_DEPTH'], '1');
});

test('only a test run takes its programs from the server FABER_SETUP_SOURCE names', (t) => {
  process.env['FABER_SETUP_SOURCE'] = 'http://127.0.0.1:9/';
  t.after(() => delete process.env['FABER_SETUP_SOURCE']);
  assert.deepEqual([testSource({ test: true }), testSource({ test: false })], ['http://127.0.0.1:9', undefined]);
  const own = (test: boolean) => ownSetup({ test, version: '1' } as unknown as Services).install.source;
  assert.deepEqual([own(true), own(false)], ['http://127.0.0.1:9', undefined]);
});

test('with no window nothing is held for an install, and any other refusal of the desktop stops it', async () => {
  const asked: string[] = [];
  const refusing = (key: string) => ({ log: () => assert.fail('nothing to say'), shell: (async (name: string) => { asked.push(name); throw new Fail(key); }) as unknown as Services['shell'] });
  assert.equal(await whileInstalling(refusing('error.host.noWindow'), async () => 'done'), 'done');
  assert.deepEqual(asked, ['holdInstall'], 'what was not held is not let go');
  assert.equal(await keyOf(whileInstalling(refusing('error.update.activeOperations'), async () => assert.fail('it ran'))), 'error.update.activeOperations');
});

test('the running app asks the routing of an account, and its plan only while the billing is not known', async () => {
  const did: string[] = [];
  let billing = 'unknown';
  let connected: string[] = [];
  const routing = { account: async (vendor: string) => (did.push(`account ${vendor}`), 'signedIn'), checkPlans: () => (did.push('plans'), new Promise<void>(() => {})), renewModels: () => void did.push('models'), snap: () => ({ billing }), vendors: () => connected, antigravityModels: () => undefined };
  const checks = { now: () => ({ tools: { claude: { version: '2.1.401', fail: { guide: { version: '2.1.401', saw: 'not listed' } }, pass: {} } } }) };
  let fired: (() => void) | undefined;
  const clock = { after: (ms: number, then: () => void) => (did.push(`${ms} ms`), (fired = then), () => void did.push('timer off')) };
  const keys: unknown[] = [];
  let path = { text: '%USERPROFILE%\\bin', kind: 'expand' };
  const native = {
    readUserPath: async (key: string) => (keys.push(key), path),
    changeUserPath: async (key: string, _seen: unknown, value: typeof path) => (keys.push(key, (path = value)), true),
    lockFile: async (file: string) => (keys.push(file), { close: () => void keys.push('let go') }),
  };
  const { accounts, breaks, install } = ownSetup({ routing, clock, version: '1', native, store: { toolChecks: checks } } as unknown as Services);
  const before = { TEMP: process.env.TEMP, LOCALAPPDATA: process.env.LOCALAPPDATA, USERPROFILE: process.env.USERPROFILE };
  const home = temporaryFolder('home');
  const local = join(home, 'moved', 'Local');
  try {
    Object.assign(process.env, { TEMP: 'C:\\another', LOCALAPPDATA: local, USERPROFILE: home });
    await install.register('C:\\new');
    assert.deepEqual(keys, ['Environment', join(local, 'faber-user-path.lock'), 'Environment', 'Environment', { text: '%USERPROFILE%\\bin;C:\\new', kind: 'expand' }, 'Environment', 'let go']);
    assert.ok(existsSync(local), 'the folder is made');
    keys.length = 0;
    process.env.LOCALAPPDATA = 'relative';
    await install.register('C:\\newer');
    assert.equal(keys[1], join(homedir(), 'AppData', 'Local', 'faber-user-path.lock'));
  } finally {
    for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
  assert.equal(await accounts.check('codex', 1), 'signedIn');
  const waited = accounts.signedIn('codex');
  fired!();
  await waited;
  assert.deepEqual(did, ['account codex', 'plans', '5000 ms', 'timer off', 'models'], 'a plan that never comes does not keep the screen');
  did.length = 0;
  await accounts.signedIn('gemini');
  billing = 'subscription';
  await accounts.signedIn('codex');
  accounts.gone('claude');
  assert.deepEqual(did, ['models'], 'a known plan is not read again');
  did.length = 0;
  accounts.gone('gemini');
  accounts.gone('gemini');
  assert.deepEqual(did, ['account gemini'], 'the screen is not told again of what did not change');
  connected = ['gemini'];
  accounts.gone('gemini');
  assert.deepEqual(did, ['account gemini', 'account gemini']);
  assert.deepEqual(breaks('claude').map(({ kind, saw }) => [kind, saw]), [['guide', 'not listed']]);
  assert.deepEqual(breaks('codex'), []);
});
