import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { type Conversing, History, gitNames, type Restored } from '../../../../src/projects/rewind.ts';
import { taken } from '../../../../src/projects/rewind/restore.ts';
import { executorOver, type Invocation } from '../../../../src/projects/project/git.ts';
import type { Message, RewindPoint } from '../../../../src/shared/model.ts';
import type { RewindMode, RewindRequest, RewindResult, RewindSavedConversation } from '../../../../src/shared/projects.ts';
import { temporaryFolder } from '../../temp.ts';

export const CONVERSATION = '3611dcb7-6387-47c6-8b25-1b6f20903171';
const opened = new Set<Desk>();
// Before the folder's own hook: Windows keeps a folder that is still held open.
after(() => opened.forEach((desk) => desk.history.close()));
const base = temporaryFolder('rewind');
let folders = 0;
export const newFolder = (name = 'folder'): string => {
  const folder = join(base, `${folders++}-${name}`);
  mkdirSync(folder);
  return realpathSync.native(folder);
};

export const message = (id: string, more: Partial<Message> = {}): Message => ({ id, role: 'user', text: 'Change the files', at: 1, ...more });
/** Git as the history uses it: scripted names, and every call checked. */
export class Listing {
  names: string[] = [];
  ignored: string[] = [];
  calls: Invocation[] = [];
  noRepository = false;
  /** Where the project is in its repository. */
  prefix = '\n';
  leftOut: string[] = [];
  /** Git never answers while this is not left out. */
  lostWithout = '';
  /** Milliseconds that the names take while nothing is left out. */
  takes = 0;
  fail: boolean | Error = false;
  readonly executor = executorOver(async (call) => {
    let args = [...call.args];
    while (args[0] === '-c') args = args.slice(2);
    assert.ok(call.deadline !== undefined, 'history scans need a bounded deadline');
    assert.ok(call.args.some((arg) => arg.startsWith('core.hooksPath=')));
    this.calls.push(call);
    const own = args[0]?.startsWith('--git-dir=') ?? false;
    if (own) {
      assert.ok(args[1]?.startsWith('--work-tree='));
      args = args.slice(2);
    }
    if (args[0] === 'rev-parse') return { success: !this.noRepository, stdout: Buffer.from(this.prefix) };
    const ignored = args.includes('--ignored');
    this.leftOut = args.filter((arg) => arg.startsWith('--exclude='));
    args = args.filter((arg) => !arg.startsWith('--exclude='));
    assert.deepEqual(args, ['ls-files', ...(ignored || own ? [] : ['--cached']), '--others', ...(ignored ? ['--ignored'] : []), '--exclude-standard', ...(ignored ? ['--directory'] : []), '-z', '--']);
    if (this.leftOut.length === 0 && !ignored) await delay(this.takes);
    if (this.lostWithout && !this.leftOut.includes(this.lostWithout)) return new Promise(() => {});
    if (this.fail) throw this.fail === true ? new Error('git failed') : this.fail;
    return { success: !this.noRepository || own, stdout: Buffer.from((ignored ? this.ignored : this.names).map((name) => `${name}\0`).join('')) };
  }, () => assert.fail('the history never asks for maintenance'));
}

export const emptySaved = (): RewindSavedConversation => ({ messages: [], piece_values: [], sessions: {}, tentative: {}, choice: null, plan: null, context: null, summary: null, queued: [] });
/** One project folder with its history, and a conversation that a restore changes as the engine would. */
export class Desk {
  readonly folder = newFolder('project');
  readonly data = newFolder('data');
  readonly git = new Listing();
  history!: History;
  /** Puts back what a test took from the disk's calls. */
  onEnd: () => void = () => {};
  saved: RewindSavedConversation = emptySaved();

  static async start(): Promise<Desk> {
    const desk = new Desk();
    await desk.reopen(1);
    return desk;
  }
  async reopen(at: number): Promise<History> {
    this.history?.close();
    opened.delete(this);
    this.history = await History.open(this.data, at, gitNames(this.git.executor));
    opened.add(this);
    return this.history;
  }
  get conversation(): Conversing {
    return { id: CONVERSATION, saved: this.saved };
  }
  path(name: string): string {
    return join(this.folder, name);
  }
  write(name: string, text: string | Uint8Array): void {
    mkdirSync(dirname(this.path(name)), { recursive: true });
    writeFileSync(this.path(name), text);
  }
  read(name: string): string {
    return readFileSync(this.path(name), 'latin1');
  }
  has(name: string): boolean {
    return existsSync(this.path(name));
  }
  async capture(id: string, at: number, more: { unknownAuthor?: boolean; turn?: string; root?: string; conversation?: string } = {}): Promise<RewindPoint> {
    this.saved.messages.push(message(id, { at }));
    const { messages: _messages, piece_values: _values, queued: _queued, ...saved } = this.saved;
    return this.history.capture({ root: more.root ?? this.folder, conversation: more.conversation ?? CONVERSATION, saved, message: id, turn: more.turn ?? `turn-${id}`, at, unknownAuthor: more.unknownAuthor ?? false });
  }
  async seal(at: number): Promise<void> {
    await this.history.seal(await this.history.scanSeal(this.folder), at);
  }
  request(messageId: string, mode: RewindMode, savedVersions: string[] = []): RewindRequest {
    return { conversationId: CONVERSATION, messageId, mode, savedVersions };
  }
  applied({ result, conversation }: Restored): RewindResult {
    if (conversation) this.saved = taken(conversation);
    return result;
  }
  async restore(messageId: string, mode: RewindMode, at: number, savedVersions: string[] = []): Promise<RewindResult> {
    return this.applied(await this.history.restore(this.request(messageId, mode, savedVersions), this.conversation, at));
  }
  async redo(id: string, at: number, savedVersions: string[] = []): Promise<RewindResult> {
    return this.applied(await this.history.redo({ conversationId: CONVERSATION, id, savedVersions }, this.conversation, at));
  }
  /** Answers whether only some of the files went back. */
  async recover(at = 0): Promise<boolean> {
    const { conversation, mixed } = await this.history.recoverConversation(this.conversation, at);
    if (conversation) this.saved = taken(conversation);
    return mixed;
  }
  /** The one folder of the history. */
  get store(): string {
    const [name] = readdirSync(join(this.data, 'rewind')).filter((entry) => /^[0-9a-f]{64}$/.test(entry));
    assert.ok(name);
    return join(this.data, 'rewind', name);
  }
  packs(): string[] {
    return readdirSync(join(this.store, 'objects/pack')).sort();
  }
}
export const json = (path: string): any => JSON.parse(readFileSync(path, 'utf8'));
export const key = (name: string) => (error: unknown): boolean => (error as { key?: string }).key === `error.rewind.${name}`;
