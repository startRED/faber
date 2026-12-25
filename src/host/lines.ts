// The engine with no window: one JSON request in each line of the standard input, and answers, events and what a shell would
// be asked, one in each line of the output (channel/examples/reference.rs speaks the same). The input's end closes Faber.
import { COMMANDS } from '../contract/commands.ts';
import type { ShellCalls } from '../contract/events.ts';
import type { Shell } from '../contract/ports.ts';
import { lineCutter } from '../lib/jsonl.ts';
import { Fail, failureOnWire } from '../shared/failure.ts';
import { awakePolicy, keepInStep } from './awake.ts';
import type { Host, HostParts, HostStart } from './run.ts';
import { startHost } from './run.ts';
import { brief, createWatch, shellTexts, spoken, stoppedText, tooltip } from './tray/decide.ts';
import { loadTexts, saveTexts } from './tray/texts.ts';

type Order = { readonly kind: 'tray' | 'notify' | 'awake' | 'pick' | 'relaunch' | 'autostart' | 'showConversation' | 'reveal' | 'openLink' } & Record<string, unknown>;

/** Answers as a shell without a window would: it does nothing, and says what it was asked. */
const shellOf = (dataDir: string, order: (order: Order) => void): Shell => {
  let texts = loadTexts(dataDir);
  let autostart = false;
  let shown = { running: 0, needsYou: 0 };
  const watch = createWatch();
  const awake = keepInStep(awakePolicy(true), (on) => order({ kind: 'awake', on }));
  const pick = (mode: string, filter: unknown = null, name: unknown = null): { path: null } => {
    order({ kind: 'pick', mode, filter, name });
    return { path: null };
  };
  const calls: { [N in keyof ShellCalls]?: (args: ShellCalls[N]['args']) => ShellCalls[N]['answer'] | Promise<ShellCalls[N]['answer']> } = {
    running({ revision, items }) {
      awake.syncRuns(items.map((item) => item.turnId));
      const update = watch.take(revision, items.map(brief), false);
      if (!update) return;
      const { running, needsYou } = update.counts;
      if (running !== shown.running || needsYou !== shown.needsYou) {
        shown = { running, needsYou };
        order({ kind: 'tray', running, needsYou, tooltip: tooltip(texts, shown) });
      }
      for (const { text, conversationId } of spoken(texts, update)) order({ kind: 'notify', title: text, conversationId });
    },
    halted: ({ title, why, vendor }) => order({ kind: 'notify', title: stoppedText(texts, title, why, vendor) }),
    settings: (settings) => awake.setEnabled(settings.keepAwake ?? true),
    autostartRegistered: () => autostart,
    autostartSet({ on }) {
      if (on !== autostart) order({ kind: 'autostart', on });
      autostart = on;
    },
    pickFolder: () => pick('folder'),
    pickFile: ({ filter }) => pick('file', filter),
    pickSave: ({ filter, name }) => pick('save', filter, name),
    showConversation: ({ id }) => order({ kind: 'showConversation', id }),
    reveal: ({ path }) => order({ kind: 'reveal', path }),
    openLink: ({ url }) => order({ kind: 'openLink', url }),
    async setTexts({ texts: sent }) {
      const known = shellTexts(sent);
      if (known === null) throw new Fail('error.host.badArgs');
      await saveTexts(dataDir, known);
      texts = known;
    },
    relaunch: () => order({ kind: 'relaunch' }),
    draftDirty: () => {},
    gameInFront: () => false,
    holdInstall: () => {},
    releaseInstall: () => {},
  };
  return async (name, args) => {
    const call = calls[name] as ((args: unknown) => never) | undefined;
    if (!call) throw new Fail('error.host.noWindow');
    return call(args);
  };
};

const failureOf = (e: unknown): unknown => (e instanceof Fail ? failureOnWire(e) : 'error.host.badReply');

/** The pane's commands that move or read its views: with no window there are none, as the first engine answered. */
const PANE = Object.entries(COMMANDS)
  .filter(([name, spec]) => (spec.kind === 'window' && spec.module === 'browser' && name !== 'site_errors' && name !== 'site_extensions') || name === 'test_site_probe' || name === 'test_site_refuse_once')
  .map(([name]) => name);
const noWindow = (): never => {
  throw new Fail('error.host.noWindow');
};
const windowless = (parts: HostParts): HostParts => ({
  ...parts,
  handlers: (engine) => ({ ...parts.handlers?.(engine), ...Object.fromEntries(PANE.map((name) => [name, noWindow])) }),
});

/** Far above the largest message with its files. */
const MAX_REQUEST = 256 * 1024 * 1024;

export const serveLines = async (start: HostStart, parts: HostParts): Promise<void> => {
  const say = (line: unknown): void => void process.stdout.write(`${JSON.stringify(line)}\n`);
  // A reader that went away takes no answer, and the input's end follows.
  process.stdout.on('error', () => {});
  const host: Host = await startHost(start, windowless(parts), { shell: shellOf(start.dataDir, (order) => say({ order })), tell: (event) => say({ event }), show: () => {} });
  say({ ready: true });
  const answer = async (line: string): Promise<void> => {
    let request: { id?: unknown; command?: unknown; args?: unknown; by?: unknown };
    try {
      request = JSON.parse(line) as typeof request;
    } catch {
      return say({ id: null, error: 'error.host.badRequest' });
    }
    const { id = null, command, args, by } = request ?? {};
    try {
      const caller = typeof by === 'string' ? ({ kind: 'agent', conversation: by } as const) : ({ kind: 'screen' } as const);
      say({ id, ok: (await host.dispatch(caller, typeof command === 'string' ? command : '', args)) ?? null });
    } catch (e) {
      say({ id, error: failureOf(e) });
    }
  };
  // Not Node's readline: it also cuts at U+2028, which JSON allows inside a message.
  const cutter = lineCutter(MAX_REQUEST, () => say({ id: null, error: 'error.host.badRequest' }));
  const hear = (lines: string[]): void => lines.forEach((line) => void (line.trim() !== '' && answer(line)));
  process.stdin.on('data', (chunk: Buffer) => hear(cutter.push(chunk)));
  await new Promise<void>((closed) => process.stdin.once('end', closed).once('close', closed));
  hear(cutter.end());
  await host.stop();
  await new Promise<void>((written) => process.stdout.write('', () => written()));
};
