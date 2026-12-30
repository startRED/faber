import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { describe, test } from 'node:test';
import { testClock } from '../../../src/lib/clock.ts';
import { NativeError } from '../../../src/native/index.ts';
import { Fail } from '../../../src/shared/failure.ts';
import { connectStoreRoots } from '../../../src/store/permissions.ts';
import { externalRootName, measure, ownsExternalRoot } from '../../../src/store/storage.ts';
import { MAX_ATTACHMENTS_BYTES, holdDataFolder, insideFolder, newFiles, saveFiles, validateAttachments } from '../../../src/store/workspace.ts';
import { type Stage, open as openChat, relocate } from '../../../src/store/workspace/relocation.ts';
import { open as openUnixChat } from '../../../src/store/workspace/unix_chat.ts';
import { temporaryFolder } from '../temp.ts';

connectStoreRoots({ dataRoots: () => [], profileDataRoots: () => [], externalDataRoots: () => [] });
const base = realpathSync.native(temporaryFolder('store-workspace'));
let folders = 0;
const root = (): string => {
  const dir = join(base, String(folders++));
  mkdirSync(dir);
  return dir;
};
const put = (dir: string, name: string, text: string | Buffer = 'synthetic'): void => {
  mkdirSync(join(dir, name, '..'), { recursive: true });
  writeFileSync(join(dir, name), text);
};
const link = (to: string, at: string): void => symlinkSync(to, at, 'junction');
const windows = process.platform === 'win32';

describe('attachments', () => {
  const encoded = (bytes: number): string => Buffer.alloc(bytes).toString('base64');
  const file = (bytes: number) => ({ name: 'example.pdf', base64: encoded(bytes) });
  const pdf = (name: string) => ({ name, base64: 'JVBERi0xLjQ=' });

  test('a duplicate can use just its number when the extension leaves one character', async () => {
    const dir = root();
    const extension = '.' + 'x'.repeat(253);
    const file = pdf('a' + extension);
    const saved = await saveFiles(dir, join(dir, 'attachments'), [file, file]);
    assert.equal(saved[1], join(dir, 'attachments', '1' + extension));
  });

  test('numbering a duplicate never cuts a Unicode character in half', async () => {
    const dir = root();
    const prefix = 'a'.repeat(windows ? 248 : 246);
    const file = pdf(prefix + '🙂b.pdf');
    const saved = await saveFiles(dir, join(dir, 'attachments'), [file, file]);
    assert.equal(saved[1], join(dir, 'attachments', prefix + '-1.pdf'));
  });

  test('two attachments with the same maximum-length name keep both contents and the extension', async () => {
    const dir = root();
    const name = 'a'.repeat(251) + '.pdf';
    const saved = await saveFiles(dir, join(dir, 'attachments'), [pdf(name), { name, base64: 'QQ==' }]);
    assert.equal(saved.length, 2);
    assert.equal(saved[0], join(dir, 'attachments', name));
    assert.ok(saved[1]!.endsWith('-1.pdf'));
    assert.deepEqual(saved.map((path) => readFileSync(path, 'utf8')), ['%PDF-1.4', 'A']);
  });

  test('are at most eight megabytes, pictures and files together, before anything is made', async () => {
    const tooLarge = (e: unknown): boolean => e instanceof Fail && e.key === 'error.attachmentsTooLarge';
    for (const bytes of [0, 1, 2, 3, MAX_ATTACHMENTS_BYTES]) validateAttachments([], [file(bytes)]);
    for (const more of [1, 2]) assert.throws(() => validateAttachments([], [file(MAX_ATTACHMENTS_BYTES + more)]), tooLarge);
    const image = { mediaType: 'image/png', base64: encoded(MAX_ATTACHMENTS_BYTES / 2) };
    validateAttachments([image], [file(MAX_ATTACHMENTS_BYTES / 2)]);
    assert.throws(() => validateAttachments([image], [file(MAX_ATTACHMENTS_BYTES / 2), file(1)]), tooLarge);
    const dir = root();
    assert.deepEqual(await saveFiles(dir, join(dir, 'attachments'), [file(MAX_ATTACHMENTS_BYTES + 1)]), []);
    assert.ok(!existsSync(join(dir, 'attachments')));
  });

  test('get safe names of their own and are not what the answer made', async () => {
    const dir = root();
    const since = Date.now();
    const saved = await saveFiles(dir, join(dir, 'attachments'), [pdf('report.pdf'), pdf('report.pdf'), pdf('..\\..\\evil:name?.txt'), { name: 'broken.txt', base64: 'a' }, pdf('..')]);
    assert.deepEqual(saved.map((p) => p.slice(dir.length + 1).replaceAll('\\', '/')), ['attachments/report.pdf', 'attachments/report-1.pdf', 'attachments/evil_name_.txt', 'attachments/file']);
    assert.equal(readFileSync(saved[1]!, 'latin1'), '%PDF-1.4');
    assert.deepEqual(await newFiles(dir, since), []);
  });

  test('stay inside the folder, whatever its own name, and never go through a link', async () => {
    const parent = root();
    const dir = join(parent, 'working~1');
    mkdirSync(dir);
    assert.deepEqual(await saveFiles(dir, join(dir, 'attachments'), [pdf('notes.pdf'), pdf('notes.pdf')]), [join(dir, 'attachments', 'notes.pdf'), join(dir, 'attachments', 'notes-1.pdf')]);
    for (const other of [join(parent, 'outside'), join(dir, '.git'), `${dir}/../outside`]) assert.deepEqual(await saveFiles(dir, other, [pdf('a.pdf')]), []);
    assert.ok(!existsSync(join(parent, 'outside')) && !existsSync(join(dir, '.git')));
    const [linked, outside] = [root(), root()];
    link(outside, join(linked, 'attachments'));
    assert.deepEqual(await saveFiles(linked, join(linked, 'attachments'), [pdf('output.txt')]), []);
    assert.deepEqual(readdirSync(outside), []);
  });
});

describe('the files of a chat', () => {
  test('only the attachments directory is hidden', async () => {
    const dir = root();
    put(dir, 'attachments', 'ok');
    assert.deepEqual(await newFiles(dir, 0), [{ path: 'attachments', size: 2 }]);
    const uploads = root();
    put(uploads, 'attachments/a.txt');
    assert.deepEqual(await newFiles(uploads, 0), []);
  });

  test('are listed when they changed since the turn started, without what Faber keeps to itself', async () => {
    const dir = root();
    put(dir, 'old.txt');
    utimesSync(join(dir, 'old.txt'), Date.now() / 1000 - 60, Date.now() / 1000 - 60);
    const began = Date.now();
    put(dir, 'out/chart.png', 'png');
    assert.deepEqual(await newFiles(dir, began), [{ path: 'out/chart.png', size: 3 }]);
    const secrets = root();
    for (const name of ['.npmrc', 'updater.key', '.env', '.git/config', '.faber/tmp/cache', 'answer.txt']) put(secrets, name);
    assert.deepEqual(await newFiles(secrets, 0), [{ path: 'answer.txt', size: 9 }]);
    for (const name of ['.npmrc', 'updater.key', '.env']) assert.equal(await insideFolder(secrets, name), undefined, name);
    for (let i = 0; i < 60; i++) put(secrets, `many/${i}`);
    assert.equal((await newFiles(secrets, 0)).length, 50);
  });

  test('are opened by paths inside the folder alone, and never through a link', async () => {
    const [dir, outside] = [root(), root()];
    assert.equal(await insideFolder(dir, 'a.txt'), join(dir, 'a.txt'));
    for (const path of ['../secret.txt', 'a/../../b', '.', '', './', join(outside, 'x.txt'), '/etc/x', ...(windows ? ['\\x', 'C:x', 'C:\\x', '\\\\server\\share'] : [])]) assert.equal(await insideFolder(dir, path), undefined, path);
    put(outside, 'secret.txt');
    link(outside, join(dir, 'link'));
    assert.deepEqual(await newFiles(dir, 0), []);
    assert.equal(await insideFolder(dir, 'link/secret.txt'), undefined);
  });
});

describe('the room the data folder takes', () => {
  test('by kind and by project, without following a link', async () => {
    const [data, outside] = [root(), root()];
    const sizes = { 'copies/c1/file': 3, 'copies/c2/file': 5, 'copies/c3/nested/file': 7, 'copies/orphan/file': 11, 'reports/report': 13, 'tools/tool': 17, 'rewind/point': 19, 'child-transcripts/page': 23, 'conversations/c1.json': 29, rest: 31 };
    for (const [name, size] of Object.entries(sizes)) put(data, name, Buffer.alloc(size));
    const record = '{"id":"c3","projectId":"second","messages":[{}]}';
    put(data, 'conversations/c3.json', record);
    put(outside, 'target', Buffer.alloc(100));
    link(outside, join(data, 'copies/c1/outside'));
    const usage = await measure(data, (id) => (['c1', 'c2'].includes(id) ? 'first' : undefined));
    assert.deepEqual(usage.byKind, { copies: 26, reports: 13, tools: 17, rewind: 19, helperTranscripts: 23, conversations: 29 + record.length, rest: 31 });
    assert.equal(usage.totalBytes, 158 + record.length);
    assert.ok(usage.freeBytes! > 0);
    assert.deepEqual([usage.copiesByProject, usage.unassignedCopyBytes, usage.partial], [{ first: 8, second: 7 }, 11, false]);
  });

  test('is partial at either limit and unknown when it cannot be asked', async () => {
    const data = root();
    put(data, 'file', 'abc');
    put(data, 'another', 'def');
    const some = await measure(data, () => undefined, { entries: 1 });
    assert.deepEqual([some.partial, some.totalBytes], [true, 3]);
    const late = await measure(data, () => undefined, { timeMs: 0, clock: testClock() });
    assert.deepEqual([late.partial, late.totalBytes], [true, 0]);
    const none = await measure(join(data, 'none'), () => undefined);
    assert.deepEqual([none.totalBytes, none.freeBytes, none.byKind.rest], [null, null, null]);
  });

  test('another drive is this folder\'s only by its name and its marker', { skip: !windows && 'drive letters' }, async () => {
    assert.ok(externalRootName('D:\\Faber-storage') && externalRootName('\\\\?\\D:\\x\\Faber-storage'));
    for (const name of ['Faber-storage', '\\Faber-storage', 'D:Faber-storage', 'D:\\x\\..\\Faber-storage', '\\\\server\\share\\Faber-storage', 'D:\\other']) assert.ok(!externalRootName(name), name);
    const [data, external] = [root(), root()];
    assert.ok(!(await ownsExternalRoot(data, external)));
    put(external, '.faber-owner', data);
    assert.ok(await ownsExternalRoot(data, external));
    assert.ok(!(await ownsExternalRoot(`${data}x`, external)));
    put(external, '.faber-owner', data.replace(/.$/, '!'));
    assert.ok(!(await ownsExternalRoot(data, external)));
  });
});

const RECORD = 'chat-workspace.json';
describe('the chats\' folder outside the data folder', { skip: !windows && 'held folders are Windows' }, () => {
  const fixture = () => {
    const dir = root();
    const [data, work] = [join(dir, 'data'), join(dir, 'work')];
    put(data, 'chat/answer.txt', 'saved work');
    mkdirSync(work);
    return { dir, data, work, place: join(work, 'private') };
  };
  const text = (path: string): string => readFileSync(path, 'utf8');
  const plain = (path: string): string => path.replace(/^\\\\\?\\/, '');
  const why = async (data: string, work: string): Promise<[string, string]> => {
    const e = await relocate(data, work, 'private').then(() => assert.fail('it opened'), (e: unknown) => e as NativeError);
    assert.equal(e.code, 'PermissionDenied');
    assert.ok(e.refusal, String(e));
    return [e.refusal.why, e.refusal.path];
  };
  const stop = (at: Stage) => (stage: Stage): void => {
    if (stage === at) throw new Error('cut');
  };

  test('is made the first time, with the data folder and its parents, and kept from then on', async () => {
    const dir = root();
    const work = join(dir, 'work');
    mkdirSync(work);
    const data = join(dir, 'custom/nested/data');
    const place = await relocate(data, work, 'private');
    assert.equal(plain(place), join(work, 'private'));
    put(place, 'answer.txt', 'kept');
    const record = text(join(data, RECORD));
    assert.match(record, /^\{"version":1,"data_parent":"[^"]+","workspace_parent":"[^"]+","workspace_leaf":"private","root":"[^"]+"\}$/);
    assert.equal(await relocate(data, work, 'private'), place);
    assert.deepEqual([text(join(place, 'answer.txt')), text(join(data, RECORD)), existsSync(join(data, 'chat'))], ['kept', record, false]);
    const { path, held } = await openChat(data, place);
    try {
      assert.equal(path, place);
      assert.throws(() => renameSync(place, join(work, 'moved')), 'nobody moves it while it is held');
    } finally {
      held.close();
    }
  });

  test('a start cut at any step goes on without copying or replacing work', async () => {
    for (const at of ['beforeRecord', 'recorded', 'moved'] as const) {
      const { data, work, place } = fixture();
      await assert.rejects(relocate(data, work, 'private', stop(at)), /cut/);
      await relocate(data, work, 'private');
      assert.equal(text(join(place, 'answer.txt')), 'saved work', at);
      assert.deepEqual(readdirSync(data), [RECORD]);
    }
  });

  test('its parents cannot be swapped while it is made', async () => {
    const { dir, work } = fixture();
    let checked = false;
    await relocate(join(dir, 'custom/nested/data'), work, 'private', (stage) => {
      if (stage !== 'beforeRecord') return;
      assert.throws(() => renameSync(join(dir, 'custom'), join(dir, 'replaced')));
      checked = true;
    });
    assert.ok(checked);
  });

  test('a folder nobody recorded and a record nobody can read are left alone', async () => {
    const { data, work, place } = fixture();
    put(place, 'answer.txt', 'other work');
    assert.deepEqual(await why(data, work), ['leftover', place]);
    assert.ok(!existsSync(join(data, RECORD)));
    for (const broken of ['broken', '', '{}', '{"version":2,"data_parent":"a","workspace_parent":"b","workspace_leaf":"private","root":"c"}', '{"version":1,"data_parent":"a","workspace_parent":"b","workspace_leaf":"private","root":"c","more":1}', ' '.repeat(5000)]) {
      put(data, RECORD, broken);
      assert.deepEqual(await why(data, work), ['damaged', join(data, RECORD)]);
      assert.equal(text(join(data, RECORD)), broken);
    }
    assert.deepEqual([text(join(place, 'answer.txt')), text(join(data, 'chat/answer.txt'))], ['other work', 'saved work']);
  });

  test('another name, another folder in its place or one beside it is refused and nothing is lost', async () => {
    const { data, work, place } = fixture();
    await assert.rejects(relocate(data, work, 'private', stop('recorded')));
    await assert.rejects(relocate(data, work, 'changed'), NativeError);
    renameSync(join(data, 'chat'), join(data, 'original'));
    mkdirSync(join(data, 'chat'));
    assert.deepEqual(await why(data, work), ['copied', join(data, 'chat')]);
    assert.ok(!existsSync(place));
    assert.equal(text(join(data, 'original/answer.txt')), 'saved work');

    const second = fixture();
    await assert.rejects(relocate(second.data, second.work, 'private', (stage) => stage === 'recorded' ? put(second.place, 'other.txt', 'other work') : undefined), NativeError);
    assert.deepEqual([text(join(second.data, 'chat/answer.txt')), text(join(second.place, 'other.txt'))], ['saved work', 'other work']);
    assert.deepEqual(await why(second.data, second.work), ['leftover', second.place]);
  });

  test('places that are no workspace are refused and nothing is made', async () => {
    const { dir, data, work } = fixture();
    for (const leaf of ['', '.', '..', '../elsewhere', 'nested/leaf', 'nested\\leaf', 'C:leaf']) await assert.rejects(relocate(data, work, leaf), NativeError, leaf);
    await assert.rejects(relocate(data, data, 'nested'), NativeError);
    await assert.rejects(relocate(data, dir, 'DATA'), NativeError);
    await assert.rejects(relocate('relative-data', work, 'private'), NativeError);
    await assert.rejects(relocate(`${dir}\\missing\\..\\data`, work, 'private'), NativeError);
    put(dir, 'file', 'not a folder');
    await assert.rejects(relocate(join(dir, 'file/data'), work, 'private'), NativeError);
    assert.deepEqual([existsSync(join(data, RECORD)), existsSync(join(dir, 'missing')), readdirSync(work)], [false, false, []]);
  });

  test('the steps told to the person open it again after each refusal', async () => {
    // The steps are the ones of ui/locales/startup-refusal.json; here "somewhere else" is `aside`.
    const started = async () => {
      const f = fixture();
      await relocate(f.data, f.work, 'private');
      const aside = join(f.dir, 'aside');
      mkdirSync(aside);
      return { ...f, aside };
    };
    const again = async ({ data, work, place }: Awaited<ReturnType<typeof started>>): Promise<void> => {
      await relocate(data, work, 'private');
      assert.equal(text(join(place, 'answer.txt')), 'saved work');
    };

    // The data folder was deleted: the folder left behind goes away, or the old data folder comes back.
    let f = await started();
    renameSync(f.data, join(f.aside, 'data'));
    assert.deepEqual(await why(f.data, f.work), ['leftover', f.place]);
    renameSync(f.place, join(f.aside, 'private'));
    await relocate(f.data, f.work, 'private');
    rmSync(f.data, { recursive: true });
    rmSync(f.place, { recursive: true });
    renameSync(join(f.aside, 'data'), f.data);
    renameSync(join(f.aside, 'private'), f.place);
    await again(f);

    // The work folder is gone: it comes back, or the record goes away and an empty one is made.
    renameSync(f.place, join(f.aside, 'private'));
    assert.deepEqual(await why(f.data, f.work), ['missing', f.place]);
    renameSync(join(f.aside, 'private'), f.place);
    await again(f);
    renameSync(f.place, join(f.aside, 'private'));
    renameSync(join(f.data, RECORD), join(f.aside, RECORD));
    await relocate(f.data, f.work, 'private');
    assert.deepEqual(readdirSync(f.place), []);

    // The folder is a copy: it and the record go away, and the files can be copied back.
    f = await started();
    renameSync(f.place, join(f.aside, 'original'));
    put(f.place, 'answer.txt', 'saved work');
    assert.deepEqual(await why(f.data, f.work), ['copied', f.place]);
    renameSync(f.place, join(f.aside, 'private'));
    renameSync(join(f.data, RECORD), join(f.aside, RECORD));
    await relocate(f.data, f.work, 'private');
    copyFileSync(join(f.aside, 'private/answer.txt'), join(f.place, 'answer.txt'));
    await again(f);

    // A data folder put back from a backup is not the recorded one, whichever work folder is there.
    f = await started();
    put(f.aside, `data/${RECORD}`, text(join(f.data, RECORD)));
    renameSync(f.data, join(f.aside, 'original'));
    renameSync(join(f.aside, 'data'), f.data);
    assert.deepEqual(await why(f.data, f.work), ['copied', f.place]);
    renameSync(f.place, join(f.aside, 'private'));
    assert.deepEqual(await why(f.data, f.work), ['missing', f.place]);
    mkdirSync(join(f.data, 'chat'));
    assert.deepEqual(await why(f.data, f.work), ['copied', join(f.data, 'chat')]);

    // A second folder beside the recorded one is the one to move.
    f = await started();
    mkdirSync(join(f.data, 'chat'));
    assert.deepEqual(await why(f.data, f.work), ['leftover', join(f.data, 'chat')]);
    renameSync(f.place, join(f.work, 'kept'));
    rmSync(join(f.data, 'chat'), { recursive: true });
    renameSync(join(f.work, 'kept'), join(f.data, 'chat'));
    mkdirSync(f.place);
    assert.deepEqual(await why(f.data, f.work), ['leftover', f.place]);
    rmSync(f.place, { recursive: true });
    await again(f);
  });

  test('a link anywhere on the way is refused by its own place', async () => {
    const { dir, data, work, place } = fixture();
    const real = join(dir, 'real');
    renameSync(data, real);
    link(real, data);
    assert.deepEqual(await why(data, work), ['link', data]);
    assert.deepEqual(await why(join(data, 'nested'), work), ['link', data]);
    await assert.rejects(holdDataFolder(data), (e) => e instanceof NativeError && e.refusal?.why === 'link');
    unlinkSync(data);
    renameSync(real, data);
    link(data, place);
    assert.deepEqual(await why(data, work), ['link', place]);
    assert.equal(text(join(data, 'chat/answer.txt')), 'saved work');
  });
});

describe('the chats\' folder beside the data folder', () => {
  const UNIX = 'chat-workspace-unix.json';
  const fixture = () => {
    const dir = root();
    put(dir, 'data/chat/answer.txt', 'keep');
    return { dir, data: join(dir, 'data'), work: join(dir, 'data-chat-work') };
  };
  test('is moved out once, and opens again before and after the move', async () => {
    const { dir, data, work } = fixture();
    assert.equal(await openUnixChat(data), work);
    assert.equal(readFileSync(join(work, 'answer.txt'), 'utf8'), 'keep');
    assert.match(readFileSync(join(data, UNIX), 'utf8'), /^\{"root":\[\d+,\d+\]\}$/);
    assert.equal(await openUnixChat(data), work);
    // Recorded and not moved yet is what a start cut in between leaves.
    renameSync(work, join(data, 'chat'));
    assert.equal(await openUnixChat(data), work);
    const alias = join(dir, 'alias');
    link(dir, alias);
    assert.equal(await openUnixChat(`${alias}${sep}data`), work);
    const record = readFileSync(join(data, UNIX));
    renameSync(data, join(dir, 'old-data'));
    put(data, UNIX, record);
    assert.equal(await openUnixChat(data), work);
  });

  test('refuses what is in the way, a link, a record that is damaged and a folder that was replaced', async () => {
    for (const what of ['collision', 'link', 'record', 'missing', 'replaced', 'both']) {
      const { dir, data, work } = fixture();
      const preserved = join(dir, 'preserved');
      if (what === 'collision') mkdirSync(work);
      else if (what === 'link') link(join(data, 'chat'), work);
      else {
        await openUnixChat(data);
        if (what === 'record') writeFileSync(join(data, UNIX), 'broken');
        else if (what === 'both') mkdirSync(join(data, 'chat'));
        else renameSync(work, preserved);
        if (what === 'replaced') mkdirSync(work);
      }
      await assert.rejects(openUnixChat(data), NativeError, what);
      assert.ok([join(data, 'chat'), work, preserved].some((at) => existsSync(join(at, 'answer.txt'))), `${what} lost work`);
    }
  });
});
