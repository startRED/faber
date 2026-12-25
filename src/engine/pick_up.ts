// Picking up a session the person started with a CLI in a terminal (parity F5): the CLI lists its own sessions of the project
// folder, and one becomes a project conversation whose next message resumes that session with the CLI's own resume.
import { familyOf } from '../core/budget.ts';
import { markedEnv } from '../core/proc.ts';
import { listCodexThreads } from '../drivers/codex/control.ts';
import type { ReaderRules } from '../drivers/codex/notifications.ts';
import { configDir, listClaudeSessions } from '../store/claude_sessions.ts';
import type { HandlersOf } from '../contract/handlers.ts';
import type { Services } from '../contract/ports.ts';
import type { Read } from '../contract/state.ts';
import { Fail } from '../shared/failure.ts';
import type { SendRequest } from '../shared/engine.ts';
import type { CliSession } from '../shared/model.ts';

/** One deadline for both lists, which are read side by side. */
const WITHIN_MS = 20_000;

/**
 * The first message of a picked-up session goes on with that session's CLI: Auto would start the other one, which knows
 * nothing of it. For the turn that sends (answer.rs); wired by the lane of turns.
 */
export function ownCli(s: Services, request: SendRequest): SendRequest {
  const { conversationId, choice } = request;
  const c = conversationId == null ? undefined : s.conversations.get(conversationId);
  if (choice.vendor !== 'auto' || !c || c.messages.length > 0) return request;
  const vendor = (['claude', 'codex', 'gemini', 'local'] as const).find((v) => c.sessions[v] !== undefined && s.launcher.cli(v) !== undefined);
  if (vendor === undefined) return request;
  const own = c.choice?.vendor === vendor ? c.choice : { vendor };
  return { ...request, choice: own };
}

const usable = async (s: Services, projectId: string): Promise<string> => {
  if (!s.store.projects.now().some((p) => p.id === projectId)) throw new Fail('error.projectGone');
  if (s.projects.paused(projectId)) throw new Fail('reason.project.paused');
  return s.projects.folder(projectId);
};

export function pickUpPart(s: Services): { handlers: Pick<HandlersOf<'library'>, 'cli_sessions' | 'pick_up'> } {
  /** A read still stuck on a stalled network folder is not joined by another: each would hold a thread. */
  let reading = false;

  const codex = async (folder: string): Promise<CliSession[]> => {
    const cli = s.launcher.cli('codex');
    if (!cli) return [];
    // contract-request: `Driver.threads(folder)`; `rules` read only the account's answers, which this does not ask.
    return listCodexThreads({
      command: '',
      cwd: folder,
      windows: process.platform === 'win32',
      spawn: async (_command, args, cwd) => (await s.launcher.open({ cli, args, cwd, env: markedEnv() })).process,
      timeoutMs: WITHIN_MS,
      rules: {} as ReaderRules,
      clock: s.clock,
    });
  };
  const claude = async (folder: string): Promise<CliSession[]> => {
    const config = s.launcher.cli('claude') && configDir((name) => process.env[name]);
    if (!config || reading) return [];
    reading = true;
    const list = listClaudeSessions(config, folder, 30)
      .catch(() => [])
      .finally(() => (reading = false));
    let stop = (): void => {};
    const late = new Promise<CliSession[]>((done) => (stop = s.clock.after(WITHIN_MS, () => done([]))));
    return Promise.race([list, late]).finally(() => stop());
  };

  const holds = (c: Pick<Read, 'projectId' | 'sessions'>, projectId: string, session: CliSession): boolean =>
    c.projectId === projectId && c.sessions[session.vendor] === session.id;

  return {
    handlers: {
      async cli_sessions({ projectId }) {
        const folder = await usable(s, projectId);
        const [one, other] = await Promise.all([codex(folder), claude(folder)]);
        return [...one, ...other].sort((a, b) => b.updatedAt - a.updatedAt);
      },
      async pick_up({ projectId, session }) {
        await usable(s, projectId);
        for (const c of s.conversations.loaded()) if (holds(c, projectId, session)) return c.id;
        // contract-request: `conversations.mentioning`.
        const mentioning = (s.store as unknown as { readonly archive: { mentioning(text: string): Promise<string[]> } }).archive;
        for (const id of await mentioning.mentioning(session.id)) {
          const c = (await s.store.conversations.read(id).catch(() => null))?.conversation;
          if (c && holds(c, projectId, session)) return id;
        }
        const { id } = s.conversations.create({ area: 'project', projectId });
        const known = s.routing.codexModels();
        const listed = (model: string): boolean => known.length === 0 || known.some((m) => m.id === model);
        // The model the session used while the account still offers it, else the account's default: never Auto, which could
        // send the next message to the other CLI. The picker names Claude's models by family.
        const model =
          session.vendor === 'codex'
            ? ((session.model !== undefined && listed(session.model) ? session.model : undefined) ?? known.find((m) => m.isDefault)?.id ?? known[0]?.id)
            : session.vendor === 'claude' && session.model !== undefined
              ? (familyOf(session.model) ?? undefined)
              : undefined;
        s.conversations.edit(id, 'conversations', (c) => {
          c.title = [...session.title].slice(0, 60).join('');
          c.sessions = { ...c.sessions, [session.vendor]: session.id };
          c.choice = { vendor: session.vendor, ...(model === undefined ? {} : { model }) };
        });
        await s.conversations.saved(id);
        s.news.say('listed', {});
        return id;
      },
    },
  };
}
