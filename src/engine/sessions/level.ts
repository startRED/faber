// What a session may be when it opens, whoever it is for: a conversation or a helper of one. It is read before the tools are made
// ready, which can take long, and read again right before the session opens: what the person took back meanwhile (the level, the
// trust in the project's settings, a server, a switch) is never handed over.
import { isDeepStrictEqual } from 'node:util';
import { guarded, type Permissions, type Tuning } from '../../contract/driver.ts';
import type { LiveSession, Services, Tools } from '../../contract/ports.ts';
import { strictness, tuningOf, webStrictness } from '../../core/model.ts';
import { Fail } from '../../shared/failure.ts';
import type { PermissionMode, Vendor } from '../../shared/model.ts';
import type { Standing, WithStanding } from '../mcp_servers.ts';
import { unlessMissing } from '../not_ported.ts';

export interface Level {
  readonly permissions: PermissionMode;
  /** Publishing in this project waits for the person. */
  readonly toPublish: boolean;
  readonly userHooks: boolean;
}
/** The level a session of this conversation runs at now. `at`: a helper's own, from the conversation's. Throws why nothing may start. */
export const levelOf = (s: Services, conversation: string, at: (mode: PermissionMode) => PermissionMode = (mode) => mode): Level => {
  const record = s.conversations.get(conversation);
  if (!record) throw new Fail('error.conversationGone');
  const { projectId } = record;
  if (projectId !== undefined && s.projects.paused(projectId)) throw new Fail('reason.project.paused');
  if (unlessMissing(() => s.changes.blocked(conversation), false)) throw new Fail('error.rewind.busy');
  const toPublish = projectId !== undefined && s.projects.asksToPublish(projectId);
  const permissions = at(s.approvals.mode(conversation));
  // With full access the person's hooks always run, as in the CLI itself; the switch matters only while asking.
  return { permissions, toPublish, userHooks: (s.store.settings.now().userHooks ?? false) && guarded(permissions) && !toPublish };
};

/** It has a path or a tool server the person took back, or may have: whether it does is being looked at. */
export const hasTakenBack = (live: LiveSession & { readonly narrowed?: boolean; readonly looks?: number }): boolean => live.narrowed === true || (live.looks ?? 0) > 0;
/** Only the second: the end of the look says so to the turns (`looked`). */
export const lookedAt = (live: LiveSession & { readonly narrowed?: boolean }): boolean => hasTakenBack(live) && live.narrowed !== true;

/**
 * The person narrowed something since this session opened (its level, publishing, the web, their hooks, the project itself): no
 * turn may begin in it by itself. What is read from the disk (servers, protected paths) it only knows from who changed it
 * (`WithTakenBack` of sessions.ts); the trust in a project's settings has no way back.
 */
export const widerThanNow = (s: Services, conversation: string, live: LiveSession & { readonly tuning?: Tuning; readonly userHooks?: boolean }): boolean => {
  if (hasTakenBack(live)) return true;
  try {
    const now = levelOf(s, conversation);
    const hooks = live.userHooks === true && !now.userHooks && guarded(now.permissions);
    return hooks || strictness(live.permissions) < strictness(now.permissions) || webStrictness(live.tuning?.web ?? 'live') < webStrictness(s.store.settings.now().webSearch ?? 'live');
  } catch {
    // Nothing may start in it at all now.
    return true;
  }
};

export interface Seen {
  readonly level: Level;
  readonly tuning: Tuning;
  /** `Standing.all`. */
  readonly standing: string;
}
export interface Looked {
  readonly conversation: string;
  readonly vendor: Vendor;
  readonly folder: string;
  readonly level: () => Level;
}
export const looking = (s: Services, { conversation, vendor, folder, level }: Looked) => {
  /** The person's settings as the last answer of `tuning` had them. */
  let settings = tuningOf(s.store.settings.now());
  const tuning = (): Promise<Tuning> => {
    settings = tuningOf(s.store.settings.now());
    return s.tools.tuning(conversation, vendor, folder);
  };
  const tools = s.tools as Tools & WithStanding;
  const standing = (permissions: Permissions): Promise<Standing> => tools.standing({ conversation, vendor, permissions, folder });
  const moved = (before: Level): boolean => !isDeepStrictEqual(level(), before) || !isDeepStrictEqual(tuningOf(s.store.settings.now()), settings);
  return {
    tuning,
    standing,
    /** `Standing.own` alone, which is all an open session is compared by. */
    own: (permissions: Permissions): Promise<Standing['own']> => tools.own({ conversation, vendor, permissions }),
    /** The level or a setting is another one now. Throws when nothing may start any more. */
    moved,
    /** Anything read before is another thing now. Nothing may wait between this answer and the opening. */
    async changed(before: Seen): Promise<boolean> {
      const [tuned, now] = [await tuning(), await standing(before.level.permissions)];
      return moved(before.level) || now.all !== before.standing || !isDeepStrictEqual(tuned, before.tuning);
    },
  };
};
