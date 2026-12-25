// The server is over: every conversation hears it, and none is told its folder is free before everything that could still
// write there is confirmed gone.
import { refuseOpen } from './commands.ts';
import type { ServerCommand } from './commands.ts';
import { dropCommand } from './inbox.ts';
import type { Inbox } from './inbox.ts';
import { trim } from '../text.ts';
import { treeGone } from './process.ts';
import { settleCommand } from './requests.ts';
import { endProcess, now, ownsProcess, refreshWriters, removeThread, retryCommands, sharedDoubt } from './service.ts';
import type { Service } from './service.ts';
import { failed, nativePending } from './thread.ts';
import type { Thread } from './thread.ts';
import { writerExitDetail } from '../helper.ts';

const EXIT_WAIT = 1000;
const RECHECK = 1000;

type LastWords = Awaited<ReturnType<Service['process']['ended']>>;
const lastWords = async (svc: Service): Promise<LastWords> => {
  let cancel = (): void => {};
  const late = new Promise<LastWords>((resolve) => {
    cancel = svc.options.clock.after(EXIT_WAIT, () => resolve({ code: 'unknown', stderr: '' }));
  });
  const words = await Promise.race([svc.process.ended(), late]);
  cancel();
  return words;
};

/** Codex's output ended. Unless Faber asked for it, every conversation reads why. */
export const wireEnded = async (svc: Service): Promise<void> => {
  svc.life.alive = false;
  svc.life.over = true;
  await endProcess(svc);
  if (svc.life.stopping) return;
  // Its error output was never cleaned of tokens, so it is shown only when there are none.
  const { code, stderr } = await lastWords(svc);
  const message = trim(`Codex stopped (exit ${code}). ${svc.tokens.used ? '' : stderr}`);
  if (sharedDoubt(svc)) refreshWriters(svc);
  for (const t of svc.threads.values()) {
    const { commands, unconfirmed } = t.writers;
    const confirmed = serverGone(svc, t) && commands.size === 0 && unconfirmed.size === 0;
    t.sink({ type: 'writers', active: [], unknown: true });
    failed(t, `${writerExitDetail(t.params.helper, confirmed)}${message}`);
  }
};

/** The server's processes are gone, the ones seen outside its group included. */
const serverGone = (svc: Service, t: Thread): boolean => svc.life.confirmed && (!sharedDoubt(svc) || !t.writers.tree);
const writersGone = (svc: Service, t: Thread): boolean =>
  t.writers.commands.size === 0 &&
  (serverGone(svc, t) || (!ownsProcess(svc) && !t.end.blocked && !nativePending(t, svc.subagents)));

const sayWhatEnded = (svc: Service, announced: Set<number>): void => {
  const { failure } = svc.life;
  for (const t of [...svc.threads.values()]) {
    if (writersGone(svc, t)) {
      removeThread(svc, t.key);
      t.sink({ type: 'writerExit', confirmed: true });
      if (failure !== undefined) t.sink({ type: 'error', message: failure, fatal: true });
    } else if (!announced.has(t.key)) {
      announced.add(t.key);
      t.sink({ type: 'writerExit', confirmed: false });
      if (failure !== undefined) t.sink({ type: 'error', message: 'error.rewind.stopUnconfirmed', fatal: false });
    }
  }
};

/** A conversation asked to stop again: what is left is ended once more. */
const endAgain = async (svc: Service, key: number): Promise<void> => {
  if (svc.process.tree) await endProcess(svc);
  const t = svc.threads.get(key);
  if (t) retryCommands(svc, t);
};
const lateCommand = async (svc: Service, command: ServerCommand): Promise<void> => {
  if (command.kind === 'open') refuseOpen(command.open, 'error.driverStopped');
  else if (command.kind === 'session' && (command.command.kind === 'interrupt' || command.command.kind === 'close')) {
    await endAgain(svc, command.key);
  } else dropCommand(command);
};

/** Asked only, never ended again: an emptied group's number can be reused by another program. */
const checkTree = (svc: Service): void => {
  try {
    if (!svc.life.confirmed && treeGone(svc.process)) svc.life.confirmed = true;
  } catch {
    // Unknown is not gone.
  }
};

export const drain = async (svc: Service, inbox: Inbox): Promise<void> => {
  svc.life.alive = false;
  if (svc.life.failure !== undefined) await endProcess(svc);
  // Faber's own commands have containers of their own: the server's end alone cannot retire them.
  for (const t of svc.threads.values()) for (const command of t.writers.commands.values()) command.cancel?.();
  const announced = new Set<number>();
  let recheck = now(svc) + RECHECK;
  for (;;) {
    if (sharedDoubt(svc)) refreshWriters(svc);
    sayWhatEnded(svc, announced);
    if (svc.threads.size === 0) break;
    // The stop waits a few seconds for the tree to empty; a slow machine can take longer. A fixed time, so messages arriving
    // under a second apart do not keep postponing it.
    const watching = svc.life.confirmed ? sharedDoubt(svc) : svc.process.tree !== undefined;
    if (watching && recheck <= now(svc)) {
      recheck = now(svc) + RECHECK;
      checkTree(svc);
      continue;
    }
    const event = inbox.take(false);
    if (!event) await inbox.wait(watching ? recheck - now(svc) : undefined);
    else if (event.kind === 'tree') event.done();
    else if (event.kind === 'command') await lateCommand(svc, event.command);
    else if (event.kind === 'commandDone') {
      const t = svc.threads.get(event.key);
      if (t) settleCommand(svc, t, event.request, event.output);
    }
  }
  for (const waiting of svc.waiting.values()) if ('reply' in waiting) waiting.reply.drop();
  inbox.close('error.driverStopped');
};
