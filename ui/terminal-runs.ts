import type { BackgroundCommand, Checks, Message, RunAppView } from './api.ts';
import type { Key } from './locales/en.ts';

/** The runs the Terminal tab lists, composed from what Faber already keeps: the dev server, Faber's own checks and the AI's commands. */
export type RunId = 'server' | 'checks' | 'ai';
export type RunState = 'starting' | 'running' | 'passed' | 'failed' | 'stopped' | 'needsYou';

export interface RunRow {
  id: RunId;
  /** The literal command for the server, otherwise empty: the list writes its own name. */
  command: string;
  state: RunState;
  /** Unix milliseconds of the start (server) or the end (checks); none for the AI's commands. */
  at?: number;
  /** The AI's commands: how many this conversation holds. */
  count?: number;
}

export const stateKey = (state: RunState): Key =>
  state === 'starting' ? 'terminal.state.starting' : state === 'running' ? 'terminal.state.running' : state === 'passed' ? 'terminal.state.passed' :
    state === 'failed' ? 'terminal.state.failed' : state === 'needsYou' ? 'run.needsYou' : 'terminal.state.stopped';

/** Faber's newest run of the fast checks on a reply, and when its reply last moved. A pass that found nothing to check ran
 * nothing, so it is no run. */
export function latestChecks(messages: Message[]): { checks: Checks; at: number } | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.checks && (m.checks.state !== 'passed' || m.checks.passed)) return { checks: m.checks, at: m.finishedAt ?? m.movedAt ?? m.at };
  }
  return undefined;
}

/** The dev server's state from the engine's view and what it printed; none when it never ran in this conversation. */
export function serverState(view: RunAppView | undefined, output: string): RunState | undefined {
  if (!view) return undefined;
  if (view.phase === 'running') return 'running';
  if (view.phase === 'starting') return 'starting';
  if (view.phase === 'stopping' || view.phase === 'stopFailed') return 'stopped';
  if (view.phase === 'notice') return output || view.output ? 'stopped' : undefined;
  return output ? 'stopped' : undefined;
}

export function checksState(checks: Checks): RunState {
  return checks.state === 'passed' ? 'passed' : checks.state === 'failed' ? 'failed' : checks.state;
}

/** One row for the AI's commands of a conversation: running if any runs, else how the last one ended. */
export function aiState(items: BackgroundCommand[]): RunState {
  if (items.some((i) => i.state === 'running')) return 'running';
  const last = [...items].sort((a, b) => a.started - b.started).at(-1)!;
  return last.state === 'done' ? 'passed' : last.state === 'failed' ? 'failed' : 'stopped';
}

export function composeRuns(input: { view?: RunAppView; output: string; command: string; since: number; messages: Message[]; background: BackgroundCommand[] }): RunRow[] {
  const rows: RunRow[] = [];
  const server = serverState(input.view, input.output);
  if (server) rows.push({ id: 'server', command: input.command, state: server, at: input.since || undefined });
  const found = latestChecks(input.messages);
  if (found) rows.push({ id: 'checks', command: '', state: checksState(found.checks), at: found.at });
  if (input.background.length) rows.push({ id: 'ai', command: '', state: aiState(input.background), count: input.background.length });
  return rows;
}

/** The name of the shell a Terminal setting opens, as the person knows it: proper names, the same in every language. */
export function shellName(choice: string, windows: boolean): string {
  const names: Record<string, string> = { pwsh: 'PowerShell 7', powershell: 'Windows PowerShell', cmd: 'Command Prompt', bash: 'bash', zsh: 'zsh', fish: 'fish', sh: 'sh' };
  return names[choice] ?? (windows ? 'PowerShell' : 'Shell');
}
