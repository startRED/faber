import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { type SessionCommand, sessionFrom, type UserTurn } from '../../../src/contract/driver.ts';
import { outOfMemory, speedOf, stateOf } from '../../../src/engine/local/log.ts';
import { unlisted } from '../../../src/engine/local/found.ts';
import { LOCAL_JOBS } from '../../../src/engine/local/look.ts';
import { listenersIn } from '../../../src/engine/local/port.ts';
import { BASALT } from '../../../src/store/local_models/basalt.ts';
import { SERVER } from '../../../src/store/local_models/pc.ts';
import { askedOf, modelOf } from '../../../src/store/local_models.ts';
import { temporaryFolder } from '../temp.ts';
import { gguf, keyOf, PID, until, withDesk } from './support/local_desk.ts';

const plain = withDesk.bind(null, {});
// What Basalt 0.12.0 said on 2026-12-31 while other programs filled the PC.
const NO_ROOM = '[server] error: engine reported RAM critical (510 MiB free < 1024 MiB hard floor): request stopped; other programs took 4864 MiB since the engine was ready';
const turn = (text: string): UserTurn => ({ text }) as UserTurn;

test('new model files are told by name four folders deep, and a folder that holds a whole disk is left to the worker', async () => {
  const root = temporaryFolder('unlisted');
  const [near, far] = [path.join(root, '1/2/3/4'), path.join(root, '1/2/3/4/5')];
  mkdirSync(far, { recursive: true });
  for (const at of [near, far]) writeFileSync(path.join(at, 'm.gguf'), 'x');
  assert.deepEqual((await unlisted([root], []))?.map(({ file }) => file), [path.join(near, 'm.gguf')]);
  assert.deepEqual([(await unlisted([root], [], 6))?.length, await unlisted([root], [], 5)], [1, undefined]);
});

// Lines `llama-server` 2.89.0 wrote on 2026-12-22, paths cut.
test('the log of the engine says what it is doing', () => {
  const reading = '1.07.113.427 I slot print_timing: id  0 | task 0 | prompt processing, n_tokens =   2048, progress = 0.40, t =  39.80 s / 51.45 tokens per second';
  assert.deepEqual(stateOf(reading), { state: 'reading', progress: 0.4, speed: 51.45 });
  assert.deepEqual(stateOf('5.52.996.866 I slot print_timing: id  0 | task 871 | n_gen =    591, tg =  30.76 t/s, tg_3s =  32.34 t/s'), { state: 'writing', speed: 32.34 });
  assert.deepEqual(stateOf("0.00.373.062 I srv    load_model: loading model 'E:/m.gguf'"), { state: 'loading' });
  assert.deepEqual(stateOf('0.24.428.961 I srv  server_run_i: model loaded'), { state: 'ready' });
  assert.deepEqual(stateOf('2.40.191.076 I slot      release: id  0 | task 0 | stop processing: n_tokens = 5202'), { state: 'ready' });
  assert.deepEqual(stateOf('0.54.086.923 I srv  handle_sleep: server is entering sleeping state'), { state: 'off' });
  assert.equal(stateOf('0.27.000.000 I srv    init: using 19 threads for HTTP server'), undefined);

  const read = '2.40.190.900 I slot print_timing: id  0 | task 0 | prompt eval time =   50307.20 ms / 17607 tokens (    2.86 ms per token,   350.00 tokens per second)';
  assert.deepEqual([stateOf(read), speedOf(read)], [undefined, { state: 'reading', speed: 350 }]);
  const wrote = '2.40.190.950 I slot print_timing: id  0 | task 0 |        eval time =   17375.60 ms /   242 tokens (   71.80 ms per token,    13.93 tokens per second)';
  assert.deepEqual([stateOf(wrote), speedOf(wrote)], [undefined, { state: 'writing', speed: 13.93 }]);
  assert.equal(speedOf(wrote.replace('242', '7')), undefined, 'a few tokens say nothing about the speed');
});

// Lines Basalt 0.12.0 wrote on 2026-12-30.
test('the log of the other engine says it too', () => {
  assert.deepEqual(stateOf('[server] s1 read  pp=2048/8192 410t/s 5s'), { state: 'reading', progress: 0.25, speed: 410 });
  assert.deepEqual(stateOf('[server] live | s1 tg=120/20000 61.5t/s | total 62t/s'), { state: 'writing', speed: 61.5 });
  assert.deepEqual(stateOf('[server] s1 done  pp=8192/0c 4.0s 2048t/s  tg=242 58.3t/s acc=70% dl=3.1  ttft=4.1s  end=stop'), { state: 'ready', read: 2048, write: 58.3 });
  assert.deepEqual(stateOf('[server] s1 done  pp=246/0c  tg=7 24396.8t/s  ttft=0.0s  end=length'), { state: 'ready' }, 'a few tokens say nothing about the speed');
  assert.deepEqual(stateOf('[server] model unloaded after 600 s idle, the next request loads it'), { state: 'off' });
  assert.equal(stateOf('[server] ready    http://127.0.0.1:18099/v1  openai+anthropic'), undefined, 'it listens before the model is loaded');
  assert.deepEqual(stateOf('[server] engine running again'), { state: 'ready', again: true });
  assert.ok(outOfMemory(NO_ROOM));
  assert.ok(outOfMemory('[server] error: engine reported RAM low (1371 MiB free < 2048 MiB guard): request stopped'));
  assert.ok(!outOfMemory('[server] error: engine reported a CUDA error'));
});

test('a .basalt file runs on the program chosen for it, beside the engine of the others', plain(async (desk) => {
  mkdirSync(path.join(desk.dir, 'data'), { recursive: true });
  const file = desk.write('Big.basalt');
  const { model } = (await desk.call('add_local_model', { path: file }))!;
  assert.equal(await keyOf(desk.port.serve('a', model.id)), 'error.localModel.engine', 'the other engine cannot read it');
  desk.dialogs.file = desk.write(`second/${BASALT}`);
  assert.equal(await desk.call('choose_local_engine', { found: false }), true);
  const view = await desk.call('local_models', {});
  assert.deepEqual([view.basalt, view.engine], [desk.dialogs.file, desk.program], 'each keeps its own files');

  let kept = '';
  desk.script.starts = ({ args }) => void (kept = readFileSync(args[args.indexOf('--api-key-file') + 1]!, 'utf8'));
  const run = await desk.port.serve('a', model.id);
  assert.equal(kept, desk.port.environment(run)['ANTHROPIC_AUTH_TOKEN']);
  assert.ok(!desk.starts[0]!.args.includes(kept), 'a list of processes would show it');
  await until('the key left the disk', () => !readdirSync(path.join(desk.dir, 'data')).some((name) => name.endsWith('.key')));

  assert.deepEqual([run.effort, 'pictures' in run], ['high', false], 'nobody chose, and the file holds no part for pictures');
  await desk.call('save_local_model', { model: { ...model, effort: 'xhigh' } });
  const harder = await desk.port.serve('a', model.id);
  assert.deepEqual([harder.effort, harder.server], ['xhigh', run.server], 'the next message has it, and the model does not load again');
  assert.equal((await desk.port.serve('a', model.id, 'low')).effort, 'low', 'the conversation chose');
  assert.equal((await desk.port.serve('a', model.id, 'medium')).effort, 'xhigh', 'it has no such level');
}));

test('the other engine keeps on the disk what it read, and a removed conversation leaves nothing there', async () => {
  const asked: string[] = [];
  await withDesk({ parts: { ask: async ({ path: at }) => (asked.push(at), { status: 200, text: '{}' }) } }, async (desk) => {
    mkdirSync(path.join(desk.dir, 'data'), { recursive: true });
    const { model } = (await desk.call('add_local_model', { path: desk.write('models/Big.basalt') }))!;
    desk.dialogs.file = desk.write(`second/${BASALT}`);
    await desk.call('choose_local_engine', { found: false });
    const folder = path.join(desk.dir, 'models/faber-conversations');
    await desk.port.serve('a', model.id);
    const { args } = desk.starts[0]!;
    assert.equal(args[args.indexOf('--conversation-cache-dir') + 1], folder);
    writeFileSync(path.join(folder, 'words.bin'), 'x');
    const gone = async (conversation: string): Promise<void> => {
      desk.services.news.say('gone', { conversation, removed: true });
      await new Promise((done) => setTimeout(done, 20));
    };
    desk.starts[0]!.log('[server] engine running again');
    await until('it is loaded', () => desk.states().at(-1) === 'ready');
    asked.length = 0;
    await gone('another');
    assert.deepEqual(asked, [], 'one it never answered');
    await gone('a');
    assert.deepEqual(asked, ['/v1/cache/clear']);
    assert.ok(existsSync(folder), 'the running engine still uses it');
    await desk.call('stop_local_model', {});
    assert.ok(!existsSync(folder), 'what it wrote after that went with it');

    const words = async (conversation: string): Promise<string> => {
      await desk.port.serve(conversation, model.id);
      const file = path.join(folder, 'words.bin');
      writeFileSync(file, 'x');
      await desk.call('stop_local_model', {});
      assert.ok(existsSync(file), 'it waits for the conversation to come back');
      return file;
    };
    await words('b');
    await gone('b');
    assert.ok(!existsSync(folder), 'nothing runs: it goes at once');
    const old = (desk.clock.now() - 8 * 86_400_000) / 1000;
    for (const file of [await words('c'), path.join(folder, 'whose.json')]) utimesSync(file, old, old);
    await desk.start();
    assert.ok(!existsSync(folder), 'a week without use');
    await words('d');
    await desk.call('add_local_model', { path: desk.write('models/Second.basalt') });
    await desk.call('remove_local_model', { id: model.id });
    assert.ok(!existsSync(folder), 'nothing would empty it once the model left the list');

    // A folder of that name with the person's own files is not Faber's, and one that cannot be made holds up no reply.
    const again = (await desk.call('add_local_model', { path: model.file }))!.model;
    mkdirSync(folder);
    writeFileSync(path.join(folder, 'notes.txt'), 'mine');
    await desk.port.serve('e', again.id);
    assert.ok(!desk.starts.at(-1)!.args.includes('--conversation-cache-dir'));
    await desk.call('stop_local_model', {});
    await desk.call('remove_local_model', { id: again.id });
    assert.ok(existsSync(path.join(folder, 'notes.txt')));
  })();
});

test('a model found here joins the list by itself, and one taken off stays off', plain(async (desk) => {
  desk.model('first');
  const large = gguf({ 'big.context_length': 1_048_576, 'big.expert_count': 64, 'big.nextn_predict_layers': 1 });
  const at = 'data/local-models/maker/Big-GGUF/';
  const file = desk.write(`${at}Big-Q4_K_S-00001-of-00002.gguf`, large);
  desk.write(`${at}Big-Q4_K_S-00002-of-00002.gguf`, new Uint8Array(1000));
  desk.write(`${at}words-to-numbers.gguf`, gguf({ 'big.pooling_type': 1 }));
  desk.write(`${at}half-copied.gguf`, 'GG');

  await desk.call('local_models', {});
  const view = await desk.call('local_models', {});
  assert.deepEqual(view.models.map((m) => m.name), ['first', 'Big']);
  const model = view.models[1]!;
  assert.deepEqual([model.context, model.draft, model.file], [65_536, 3, file]);
  assert.deepEqual([...new Set(desk.jobs)].sort(), ['localAbout', 'localModels'], 'folders and files are read off the main loop');
  assert.deepEqual([view.about[model.id], view.found], [{ size: large.length + 1000, context: 1_048_576, experts: true }, []]);

  await desk.call('remove_local_model', { id: model.id });
  const after = await desk.call('local_models', {});
  assert.deepEqual([after.models.length, after.found], [1, [file]]);
  assert.ok(existsSync(file), "the person's file stays");
  const added = await desk.call('add_local_model', { path: file });
  assert.deepEqual([added?.model.name, added?.imported], ['Big', false]);
  assert.deepEqual((await desk.call('local_models', {})).found, []);
  assert.equal(await keyOf(Promise.resolve(desk.call('add_local_model', { path: file }))), 'error.localModel.already');
  assert.equal(await keyOf(Promise.resolve(desk.call('add_local_model', { path: desk.write('x.txt') }))), 'error.localModel.file');
  assert.deepEqual(LOCAL_JOBS.localTwins([path.join(desk.dir, 'data')], 1000), [path.join(path.dirname(file), 'Big-Q4_K_S-00002-of-00002.gguf')], 'only a file of that size may be the same one');

  rmSync(file);
  assert.equal((await desk.call('local_models', {})).about[added!.model.id], undefined, 'nothing is known of a file that left');
}));

test('a start opens the worker only for a model file that is not on the list, which is on it before anybody looks', plain(async (desk) => {
  await desk.start();
  assert.deepEqual(desk.jobs, [], 'no folder of models: nothing is asked');
  const file = desk.write('data/local-models/maker/Big/Big.gguf', gguf({ 'big.context_length': 65_536 }));
  desk.write('data/local-models/maker/Big/mmproj-Big.gguf', gguf());
  desk.write('data/local-models/maker/Big/notes.txt');
  await desk.start();
  await until('it joins the list', () => desk.saved().models.length > 0);
  assert.deepEqual([desk.jobs, desk.saved().models.map((m) => m.file)], [['localModels'], [file]]);
  await desk.start();
  assert.deepEqual([desk.jobs, desk.saved().passed], [['localModels'], undefined], 'nothing new, and a file that is no model of its own is not remembered');
  await desk.call('remove_local_model', { id: desk.saved().models[0]!.id });
  await desk.start();
  assert.deepEqual([desk.jobs, desk.saved().models], [['localModels'], []], 'one taken off is no news');
  // The folder of models may be a link to where the files are.
  const real = path.dirname(desk.write('elsewhere/Other.gguf', gguf({ 'big.context_length': 65_536 })));
  desk.keep({ models: [modelOf(path.join(real, 'Other.gguf'), 'local-other')] });
  symlinkSync(real, path.join(desk.dir, 'data/local-models/linked'), 'junction');
  await desk.start();
  assert.deepEqual(desk.jobs, ['localModels'], 'the same file by another way');
  desk.write('elsewhere/Third.gguf', gguf({ 'big.context_length': 65_536 }));
  await desk.start();
  await until('it joins the list', () => desk.saved().models.length > 1);
  assert.deepEqual([desk.jobs.length, desk.saved().models.map((m) => m.name)], [2, ['Other', 'Third']]);
}));

test('a file that leads no conversation is read once, and again when it is another one or the list is opened', plain(async (desk) => {
  const words = desk.write('data/local-models/maker/words.gguf', gguf({ 'big.pooling_type': 1 }));
  await desk.start();
  await until('it is passed over', () => desk.saved().passed?.length === 1);
  assert.deepEqual([desk.jobs, desk.saved().models, desk.saved().passed?.[0]?.file, desk.said], [['localModels'], [], words, []]);
  await desk.start();
  assert.deepEqual(desk.jobs, ['localModels']);
  // Its copy ended meanwhile, or a newer Faber can read it.
  desk.write('data/local-models/maker/words.gguf', gguf({ 'big.context_length': 65_536 }));
  await desk.start();
  await until('it joins the list', () => desk.saved().models.length === 1);
  assert.deepEqual([desk.jobs.length, desk.saved().passed], [2, []]);
  desk.write('data/local-models/maker/others.gguf', gguf({ 'big.pooling_type': 1 }));
  await desk.call('local_models', {});
  desk.jobs.length = 0;
  await desk.start();
  assert.deepEqual(desk.jobs, []);
  await desk.call('local_models', {});
  assert.equal(desk.jobs.filter((job) => job === 'localModels').length, 2, 'the page looks at every file');
}));

test('models with the settings LM Studio keeps join the list each under its own name inside Faber', async () => {
  const home = temporaryFolder('lm-studio');
  await withDesk({ parts: { home } }, async (desk) => {
    for (const name of ['One', 'Two']) {
      const settings = path.join(home, '.lmstudio/.internal/user-concrete-model-default-config/maker', name);
      mkdirSync(settings, { recursive: true });
      desk.write(`data/local-models/maker/${name}/${name}.gguf`, gguf({ 'big.context_length': 65_536 }));
      writeFileSync(path.join(settings, `${name}.gguf.json`), JSON.stringify({ load: { fields: [{ key: 'llm.load.contextLength', value: 20_000 }] } }));
    }
    const { models } = await desk.call('local_models', {});
    assert.deepEqual(models.map((m) => [m.name, m.context]), [['One', 20_000], ['Two', 20_000]]);
    assert.equal(new Set(models.map((m) => m.id).filter(Boolean)).size, 2);
  })();
});

test('the choice is in the picker only while a model is saved and something here can drive it', plain(async (desk) => {
  assert.deepEqual(desk.port.choices(), []);
  assert.equal(desk.port.whyMissing('local-first'), 'error.localModel.gone');
  desk.dialogs.file = desk.write('first.gguf', gguf());
  const { model } = (await desk.call('add_local_model', {}))!;
  assert.deepEqual(desk.said, ['clis local']);
  assert.deepEqual(desk.port.choices(), [{ id: model.id, name: 'first', context: model.context }]);
  assert.equal(desk.port.whyMissing(model.id), null);
  desk.installed.clear();
  assert.deepEqual([desk.port.choices(), desk.port.whyMissing(model.id)], [[], 'error.localModel.driver']);
  await desk.call('remove_local_model', { id: model.id });
  assert.deepEqual(desk.said, ['clis local', 'clis local']);
  desk.dialogs.file = null;
  assert.equal(await desk.call('add_local_model', {}), null, 'a dialog that was closed adds nothing');
}));

test('the engine and the folder are the ones the person picked', plain(async (desk) => {
  assert.equal(await desk.call('choose_local_engine', { found: false }), false);
  desk.dialogs.file = desk.write('other.exe');
  assert.equal(await keyOf(Promise.resolve(desk.call('choose_local_engine', { found: false }))), 'error.localModel.engineFile');
  desk.dialogs.file = desk.write(`mine/${SERVER}`);
  assert.equal(await desk.call('choose_local_engine', { found: false }), true);
  const view = await desk.call('local_models', {});
  assert.deepEqual([view.chosen, view.engine], [desk.dialogs.file, desk.dialogs.file]);
  assert.equal(await desk.call('choose_local_engine', { found: true }), true);
  assert.deepEqual([desk.saved().engine, (await desk.call('local_models', {})).engine], [undefined, null]);

  assert.equal(await desk.call('choose_local_folder', {}), false);
  desk.dialogs.folder = path.join(desk.dir, 'models');
  mkdirSync(desk.dialogs.folder);
  assert.equal(await desk.call('choose_local_folder', {}), true);
  assert.equal((await desk.call('local_models', {})).folder, desk.dialogs.folder);
}));

test('one server runs at a time, and a changed setting starts it again', plain(async (desk) => {
  const { port, starts } = desk;
  const [model, other] = [desk.model('first'), desk.model('second')];
  assert.equal(await keyOf(port.serve('a', 'local-none')), 'error.localModel.gone');
  assert.equal(port.status(), undefined);
  const [run, same] = await Promise.all([port.serve('a', model.id), port.serve('b', model.id)]);
  assert.deepEqual(run, same, 'conversations share the one that runs');
  assert.deepEqual([starts.length, port.status()?.state], [1, 'loading']);
  assert.ok(starts[0]!.belowNormal, 'it uses every core, and the screen comes first');
  const args = starts[0]!.args.join(' ');
  const key = starts[0]!.env['LLAMA_API_KEY']!;
  assert.ok(args.includes(`--port ${run.port}`) && args.includes('--host 127.0.0.1'), args);
  assert.ok(key.length >= 32 && !args.includes(key), 'a list of processes never shows the key');
  const agent = port.environment(run);
  assert.deepEqual([agent['ANTHROPIC_BASE_URL'], agent['ANTHROPIC_AUTH_TOKEN'], agent['ANTHROPIC_API_KEY']], [`http://127.0.0.1:${run.port}`, key, key]);

  await desk.call('save_local_model', { model: { ...model, name: 'Another name' } });
  assert.equal((await port.serve('a', model.id)).port, run.port, 'a new name reads nothing again');
  await desk.call('save_local_model', { model: { ...model, context: 16_384 } });
  assert.equal((await port.serve('a', model.id)).context, 16_384);
  assert.throws(() => port.environment(run), { key: 'error.localModel.stopped' }, 'the server of an earlier run is not the one that answers now');
  assert.deepEqual(starts.map((s) => s.ended), [true, false]);

  // A reply under way in another conversation keeps the memory it is using.
  desk.conversation('busy', true);
  assert.equal(await keyOf(port.serve('a', other.id)), 'error.localModel.busy');
  assert.equal(await keyOf(Promise.resolve(desk.call('stop_local_model', {}))), 'error.localModel.busy');
  assert.equal(await keyOf(Promise.resolve(desk.call('remove_local_model', { id: model.id }))), 'error.localModel.busy');
  desk.working.clear();
  desk.records.get('busy')!.compacting = true;
  assert.equal(await keyOf(Promise.resolve(desk.call('stop_local_model', {}))), 'error.localModel.busy', 'a summary needs it too');
  assert.equal(starts.length, 2);
  desk.records.get('busy')!.compacting = false;
  await port.serve('a', other.id);
  assert.deepEqual([starts.length, desk.retired], [3, ['busy']], 'its agent only knew the address that closed');
  await port.stop();
  assert.ok(starts.every((s) => s.ended), 'nothing outlives Faber');
  assert.throws(() => port.environment(run), { key: 'error.localModel.stopped' }, 'an agent never starts without the address of a server');
}));

test('a server stopped while it starts is ended as soon as it is up, and the next waits for that', async () => {
  const up: (() => void)[] = [];
  await withDesk({ starts: () => new Promise<void>((resolve) => void up.push(resolve)) }, async (desk) => {
    const [first, second] = [desk.model('first'), desk.model('second')];
    const serving = keyOf(desk.port.serve('a', first.id));
    await until('the first one starts', () => up.length === 1);
    const next = desk.port.serve('a', second.id);
    await new Promise((done) => setTimeout(done, 20));
    assert.equal(up.length, 1, 'two models never sit in the memory together');
    up[0]!();
    assert.equal(await serving, 'error.localModel.stopped');
    await until('the second one starts', () => up.length === 2);
    up[1]!();
    assert.equal((await next).name, 'second');
    assert.deepEqual(desk.starts.map((s) => s.ended), [true, false]);
  })();
});

test('an idle server ends with its agents, and a reply under way keeps it', plain(async (desk) => {
  await desk.port.serve('a', desk.model('first').id);
  desk.conversation('c', true);
  const [server] = desk.starts;
  server!.log('x server is entering sleeping state');
  server!.log('x prompt processing, n_tokens = 5, progress = 0.50, t = 1 s / 9.0 tokens per second');
  await until('the reading shows', () => desk.states().at(-1) === 'reading');
  assert.equal(server!.ended, false, 'a long command of the reply is no idle time');
  assert.ok(desk.heard.some(({ id, event }) => id === 'c' && event.type === 'signals'), 'reading is a sign of life for the reply that waits');

  server!.log('x server is entering sleeping state');
  await new Promise((done) => setTimeout(done, 20));
  desk.working.clear();
  // It says nothing more: the reply ended without asking it again.
  desk.clock.tick(60_000);
  assert.deepEqual([desk.states().at(-1), server!.ended, desk.retired], ['off', true, ['c']]);
}));

test('a model loads while the person types, answers the message that comes, and goes when none does', plain(async (desk) => {
  const id = desk.model('first').id;
  const minutes = async (n: number): Promise<void> => {
    for (let i = 0; i < n; i += 1) {
      desk.clock.tick(60_000);
      await new Promise((done) => setTimeout(done, 5));
    }
  };
  desk.pc.game = true;
  await desk.port.loadAhead(id);
  assert.equal(desk.starts.length, 0, 'never under a game');
  desk.pc.game = false;
  await Promise.all([desk.port.loadAhead(id), desk.port.loadAhead(id)]);
  await desk.port.serve('a', id);
  assert.equal(desk.starts.length, 1, 'the message finds it there');
  await desk.port.loadAhead(id);
  await minutes(6);
  assert.deepEqual([desk.starts.length, desk.starts[0]!.ended], [1, false], 'used, it stays for its own idle minutes');

  await desk.call('stop_local_model', {});
  await desk.port.loadAhead(id);
  await minutes(4);
  assert.deepEqual([desk.starts.length, desk.starts[1]!.ended], [2, false]);
  await minutes(1);
  assert.deepEqual([desk.starts[1]!.ended, desk.states().at(-1)], [true, 'off'], 'no message came');
  assert.equal(await keyOf(desk.port.loadAhead('gone')), 'error.localModel.gone');

  await desk.port.loadAhead(id);
  await minutes(1);
  desk.pc.game = true;
  await minutes(2);
  assert.deepEqual([desk.starts.length, desk.starts[2]!.ended], [3, true], 'a game that opens while it loads ends it');
  desk.pc.game = false;

  await desk.port.loadAhead(id);
  assert.equal(await keyOf((async () => desk.call('test_local_model', { id: 'gone' }))()), 'error.localModel.gone');
  await minutes(5);
  assert.equal(desk.starts[3]!.ended, true, 'a test that was refused does not');

  await desk.port.loadAhead(id);
  const test = keyOf(Promise.resolve(desk.call('test_local_model', { id })));
  await minutes(6);
  assert.deepEqual([desk.starts.length, desk.starts[4]!.ended], [5, false], 'a test uses it too');
  await desk.call('stop_local_model', {});
  await test;
}));

test('a model that waits gives its memory back while a game is in front, and one at work keeps it', plain(async (desk) => {
  await desk.port.serve('a', desk.model('first').id);
  desk.conversation('c', true);
  const [server] = desk.starts;
  const minute = async (): Promise<void> => {
    desk.clock.tick(60_000);
    await new Promise((done) => setTimeout(done, 5));
  };
  server!.log('x model loaded');
  await until('it is loaded', () => desk.states().at(-1) === 'ready');
  desk.pc.game = true;
  for (let i = 0; i < 3; i += 1) await minute();
  assert.equal(server!.ended, false, 'a reply still needs it');
  desk.working.clear();
  await minute();
  desk.pc.game = false;
  await minute();
  desk.pc.game = true;
  await minute();
  assert.equal(server!.ended, false, 'a full screen seen once is no game');
  await minute();
  assert.deepEqual([server!.ended, desk.states().at(-1), desk.retired], [true, 'off', ['c']]);
  await desk.port.serve('a', desk.saved().models[0]!.id);
  assert.equal(desk.starts.length, 2, 'the next message loads it again');
}));

test('a helper asked for by an agent of this PC keeps its server after the reply ended', plain(async (desk) => {
  await desk.port.serve('a', desk.model('first').id);
  desk.conversation('c', false);
  const [server] = desk.starts;
  desk.helped.add('c');
  assert.equal(await keyOf(desk.port.serve('other', desk.model('second').id)), 'error.localModel.busy', 'its report comes back to this very model');
  server!.log('x server is entering sleeping state');
  await new Promise((done) => setTimeout(done, 20));
  assert.deepEqual([server!.ended, desk.retired], [false, []]);
  desk.helped.clear();
  desk.clock.tick(60_000);
  assert.deepEqual([server!.ended, desk.retired], [true, ['c']]);
}));

test('a model left without memory is loaded again at the size that fits, under the same reply', async () => {
  const asked: { path: string; key?: string }[] = [];
  const lowered: number[] = [];
  let status = 409;
  const parts = { lower: (pid: number) => void lowered.push(pid), ask: async ({ path: at, key }: { path: string; key?: string }) => (asked.push({ path: at, ...(key !== undefined && { key }) }), { status, text: '{}' }) };
  await withDesk({ parts }, async (desk) => {
    const run = await desk.port.serve('a', desk.model('first').id);
    desk.conversation('c', true);
    const [server] = desk.starts;
    server!.log('x model loaded');
    await until('it is loaded', () => desk.states().at(-1) === 'ready');
    asked.length = 0;
    server!.log(NO_ROOM);
    server!.log('[server] s1 done  input=246  pp=?/?c  tg=0  end=error');
    server!.log(NO_ROOM);
    await until('it is asked to let go', () => asked.length > 0);
    await new Promise((done) => setTimeout(done, 5));
    assert.deepEqual(asked, [{ path: '/v1/unload', key: desk.port.environment(run)['ANTHROPIC_AUTH_TOKEN'] }], 'once, however often the reply knocks');
    status = 200;
    desk.clock.tick(500);
    await until('one that was still busy is asked again', () => asked.length === 2);
    server!.log('[server] model unloaded, the next request loads it');
    await until('the screen says why it waits', () => desk.states().at(-1) === 'loading');
    desk.clock.tick(60_000);
    assert.deepEqual([server!.ended, desk.retired], [false, []], 'the reply goes on in the same server');
    server!.log('[server] engine running again');
    await until('it is back', () => desk.states().at(-1) === 'ready');
    assert.deepEqual([lowered, desk.starts.length], [[PID, PID], 1], 'the new process came at normal priority too');
    desk.clock.tick(5_000);
    assert.equal(asked.length, 2);
    // Its process died before it was asked: nothing is said to be let go of, only that another one runs.
    server!.log(NO_ROOM);
    await until('the next time it lets go again', () => asked.length === 3);
    server!.log('[server] engine running again');
    await until('that one is put below normal too', () => lowered.length === 3);
    server!.log(NO_ROOM);
    await until('and one that finds no room is asked again', () => asked.length === 4);
    server!.log('[server] model unloaded, the next request loads it');
    await until('it waits for the reply', () => desk.states().at(-1) === 'loading');
    desk.working.clear();
    desk.clock.tick(60_000);
    assert.deepEqual([server!.ended, desk.states().at(-1)], [true, 'off'], 'the reply ended meanwhile: nobody will load it');
  })();
});

test('a server that dies ends the reply that waited, and says what it said', plain(async (desk) => {
  const model = desk.model('first');
  await desk.port.serve('a', model.id);
  desk.conversation('waits', true);
  desk.conversation('idle', false);
  desk.starts[0]!.log('ggml: failed to allocate the buffer');
  desk.starts[0]!.dies();
  await until('the reply ends', () => desk.retired.length === 2);
  assert.deepEqual(desk.heard, [{ id: 'waits', event: { type: 'error', message: 'error.localModel.stopped', fatal: true } }]);
  const { status } = await desk.call('local_models', {});
  assert.equal(status?.state, 'failed');
  assert.match(status?.detail ?? '', /failed to allocate/);
  assert.ok(!desk.said.some((line) => line.includes('allocate')), 'its words may hold paths of the person');
  await desk.port.serve('a', model.id);
  assert.equal(desk.port.status()?.state, 'loading', 'the next message tries again');
}));

test('an engine that found no memory to load in says so to the reply that waited', plain(async (desk) => {
  const model = desk.model('first');
  await desk.port.serve('a', model.id);
  desk.conversation('waits', true);
  // Basalt 0.12.0, 2027-01-01, with a game open.
  desk.starts[0]!.log('[server] error: first did not load: RAM ran out loading (914 MiB free); the resident copy is only 0 MiB, so something else is holding the memory (other programs, or file pages read while loading)');
  desk.starts[0]!.log('[server] stopped');
  desk.starts[0]!.dies();
  await until('the reply ends', () => desk.heard.length === 1);
  assert.deepEqual(desk.heard, [{ id: 'waits', event: { type: 'error', message: 'error.localModel.memory', fatal: true } }]);
}));

test('an engine whose log says it another way is asked whether the model is loaded', async () => {
  let said = '';
  const lowered: number[] = [];
  await withDesk({ parts: { lower: (pid) => { lowered.push(pid); throw new Error('the list of processes is closed'); }, ask: async ({ path: at }) => (at === '/health' ? { status: said === '' ? 503 : 200, text: said } : { status: 503, text: '' }) } }, async (desk) => {
    await desk.port.serve('a', desk.model('first').id);
    const look = async (): Promise<string | undefined> => {
      desk.clock.tick(500);
      await new Promise((done) => setImmediate(done));
      return desk.port.status()?.state;
    };
    assert.equal(await look(), 'loading');
    said = '{"status": "ok", "loaded": false}';
    assert.equal(await look(), 'loading', 'Basalt says so before it begins to load');
    assert.deepEqual(lowered, []);
    said = '{"status": "ok", "loaded": true}';
    assert.equal(await look(), 'ready');
    assert.deepEqual(lowered, [PID], 'the process that does the work came at normal priority');
  })();
});

test('what the agent is told waits until the model is loaded', plain(async (desk) => {
  const run = await desk.port.serve('a', desk.model('first').id);
  const heard: string[] = [];
  const revoked: string[] = [];
  const agent = () => sessionFrom((c: SessionCommand) => void heard.push(c.kind === 'send' ? c.turn.text : c.kind), { id: 'a', revoke: () => void revoked.push('a') });
  const held = desk.port.untilLoaded(agent(), run);
  held.send(turn('first words'));
  assert.deepEqual(heard, [], 'the CLI would knock on a closed door');
  // Stopped before the model is there: it has a turn to end.
  const stopped = desk.port.untilLoaded(agent(), run);
  stopped.send(turn('other words'));
  stopped.interrupt();
  assert.deepEqual(heard.splice(0), ['other words', 'interrupt']);
  stopped.send(turn('words after the stop'));
  assert.deepEqual(heard, [], 'the model is still loading');
  const closed = desk.port.untilLoaded(agent(), run);
  closed.send(turn('never said'));
  closed.close();
  assert.deepEqual([heard.splice(0), revoked], [['close'], ['a']], 'what its tools were allowed ends with it');

  desk.starts[0]!.log('main: model loaded');
  await until('the agent hears it', () => heard.length > 0);
  held.send(turn('more words'));
  assert.deepEqual(heard, ['first words', 'words after the stop', 'more words']);
  const after = agent();
  assert.equal(desk.port.untilLoaded(after, run), after);
}));

// `netstat -ano -p TCP` on a Windows in Portuguese, 2026-12-24.
test('only who listens on the port of this PC counts, in whatever language the system says it', () => {
  const table = [
    'Conexoes ativas', '', '  Proto  Endereco local         Endereco externo       Estado           PID',
    '  TCP    127.0.0.1:40000        0.0.0.0:0              LISTENING       4242',
    '  TCP    0.0.0.0:40000          0.0.0.0:0              A ESCUTA        77',
    '  TCP    127.0.0.1:40000        127.0.0.1:51000        ESTABLISHED     4242',
    '  TCP    127.0.0.1:51000        127.0.0.1:40000        ESTABLISHED     99',
    '  TCP    127.0.0.1:4000         0.0.0.0:0              LISTENING       5',
    '  TCP    192.168.0.2:40000      0.0.0.0:0              LISTENING       6',
  ].join('\r\n');
  assert.deepEqual([listenersIn(table, 40_000), listenersIn(table, 4000), listenersIn(table, 1)], [[4242, 77], [5], []]);
});

test('a model taken off the list and put back is the same model, so what names it still finds it', plain(async (desk) => {
  desk.dialogs.file = desk.write('first.gguf', gguf());
  const { model } = (await desk.call('add_local_model', {}))!;
  await desk.call('remove_local_model', { id: model.id });
  assert.equal((await desk.call('add_local_model', {}))!.model.id, model.id);
  desk.dialogs.file = desk.write('second.gguf', gguf());
  assert.notEqual((await desk.call('add_local_model', {}))!.model.id, model.id);
}));

test('a conversation asks a level of a model on this PC only when the person picked one there', () => {
  assert.deepEqual([askedOf({ vendor: 'local', model: 'a' }, 'medium'), askedOf({ vendor: 'local', model: 'a', effort: 'low' }, 'medium'), askedOf(undefined, 'high')], [undefined, 'low', 'high']);
});

test('an engine of .gguf files says which levels its model has, and they are kept for the person to choose from', async () => {
  const asked: string[] = [];
  const ask = async ({ path: at }: { path: string }) => (asked.push(at), { status: 200, text: JSON.stringify({ chat_template_caps: { reasoning_effort_levels: ['none', 'low', 'medium', 'high'] } }) });
  await withDesk({ parts: { ask }, starts: (start) => void setImmediate(() => start.log('0.24.428.961 I srv  server_run_i: model loaded')) }, async (desk) => {
    const model = desk.model('first');
    assert.equal((await desk.port.serve('a', model.id, 'low')).effort, undefined, 'nobody knows its levels yet');
    await until('the levels are kept', () => desk.port.choices()[0]?.efforts !== undefined);
    assert.deepEqual(desk.port.choices(), [{ id: model.id, name: model.name, context: model.context, efforts: ['low', 'medium', 'high'], effort: 'high' }]);
    assert.equal((await desk.port.serve('a', model.id, 'low')).effort, 'low');
    await desk.call('save_local_model', { model: { ...model, name: 'Renamed' } });
    assert.equal(desk.port.choices()[0]?.efforts?.length, 3, 'a save from a screen that did not know them keeps them');
    assert.deepEqual(asked.filter((at) => at === '/props').length, 1);
  })();
});

test('nothing is said to another program that took the port', async () => {
  const asked: string[] = [];
  // The log says that the model is loaded before the system answers.
  const holders = async (): Promise<number[]> => (await new Promise((later) => setTimeout(later, 30)), [PID, 77]);
  const parts = { holders, ask: async ({ path: at }: { path: string }) => (asked.push(at), { status: 200, text: '{}' }) };
  await withDesk({ parts, starts: (start) => void setImmediate(() => start.log('0.24.428.961 I srv  server_run_i: model loaded')) }, async (desk) => {
    const model = desk.model('first');
    assert.equal(await keyOf(desk.port.serve('a', model.id)), 'error.localModel.start');
    assert.equal(await keyOf(Promise.resolve(desk.call('test_local_model', { id: model.id }))), 'error.localModel.testLoad');
    desk.clock.tick(5_000);
    assert.deepEqual([asked, desk.starts.every(({ ended }) => ended), desk.port.status()?.state], [[], true, 'failed']);
  })();
});

test('an agent gets the address only once the engine itself listens there', async () => {
  let holders: number[] = [];
  let looks = 0;
  await withDesk({ parts: { holders: async () => ((looks += 1), holders) } }, async (desk) => {
    const model = desk.model('first');
    let served = false;
    const serving = desk.port.serve('a', model.id).then((run) => ((served = true), run));
    await until('the system was asked', () => looks === 1);
    assert.throws(() => desk.port.environment({ server: 1, port: 40_000, context: 1, name: '' }), { key: 'error.localModel.stopped' });
    holders = [PID];
    await until('it is asked again', () => (desk.clock.tick(150), looks === 2));
    const run = await serving;
    assert.ok(served && desk.port.environment(run)['ANTHROPIC_AUTH_TOKEN']);
  })();
  await withDesk({ parts: { holders: () => Promise.reject(new Error('the system does not say')) } }, async (desk) => {
    assert.equal(await keyOf(desk.port.serve('a', desk.model('first').id)), 'error.localModel.start', 'not knowing is a no');
    assert.ok(desk.starts[0]!.ended);
  })();
});

test("the names set in Faber's environment are taken from both programs", withDesk({ parts: { names: () => ['LLAMA_ARG_TOOLS', 'OTEL_LOG_USER_PROMPTS'] } }, async (desk) => {
  const run = await desk.port.serve('a', desk.model('first').id);
  assert.deepEqual([desk.starts[0]!.env['LLAMA_ARG_TOOLS'], desk.port.environment(run)['OTEL_LOG_USER_PROMPTS']], [null, null]);
  // The server is a program Faber starts like any other: it gets no word of who may command Faber.
  assert.deepEqual([desk.starts[0]!.env['FABER_AGENT_TOKEN'], desk.starts[0]!.env['FABER_AGENT_DEPTH']], [null, '1']);
}));

test('another server on the same port is not the one an agent was started for', withDesk({ parts: { freePort: async () => 40_000 } }, async (desk) => {
  const [first, second] = [desk.model('first'), desk.model('second')];
  const before = await desk.port.serve('a', first.id);
  const now = await desk.port.serve('b', second.id);
  assert.equal(before.port, now.port);
  assert.throws(() => desk.port.environment(before), { key: 'error.localModel.stopped' });
  let closed = false;
  const agent = sessionFrom((c) => void (closed ||= c.kind === 'close'));
  assert.throws(() => desk.port.untilLoaded(agent, before), { key: 'error.localModel.stopped' });
  assert.ok(closed, 'its words would go to the other model');
  assert.ok(desk.port.environment(now)['ANTHROPIC_BASE_URL']);
}));

test('the processes of an agent that waits for its model show once it runs', plain(async (desk) => {
  const run = await desk.port.serve('a', desk.model('first').id);
  let tree: object | undefined;
  const agent = Object.defineProperty(sessionFrom(() => {}), 'tree', { get: () => tree });
  const held = desk.port.untilLoaded(agent, run);
  assert.equal(held.tree, undefined);
  tree = {};
  assert.equal(held.tree, tree);
}));
