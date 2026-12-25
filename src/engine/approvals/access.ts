// The level a conversation runs, and what "Always allow" still means in it. A conversation the person set has a level of its
// own; every other follows the default in the settings. Only the person sets one: an agent can never raise it.
//
// Each level carries two tokens. A remembered grant counts only under the epoch it was made in, which every stricter level
// replaces; a plan card approves only under the revision it was shown with, which every pick replaces.
import { strictness, webStrictness } from '../../core/model.ts';
import { newEpoch } from '../../lib/ids.ts';
import type { Services } from '../../contract/ports.ts';
import { Fail } from '../../shared/failure.ts';
import type { Access, PermissionMode, Settings, WebSearch } from '../../shared/model.ts';
import { stopTurn } from './stop.ts';

const defaultOf = (settings: Settings): PermissionMode => settings.permissions ?? 'dontAsk';
/** A guarded project needs a native mode that sends its command approvals to Faber. */
export const publicationMode = (mode: PermissionMode, required: boolean): PermissionMode => (required && mode !== 'plan' ? 'ask' : mode);

/** One change of level, already in the record. */
interface Change {
  readonly level: PermissionMode;
  readonly stricter: boolean;
  /** Puts back what was there, unless something else changed it since. */
  undo(): void;
}
export interface Levels {
  /** The conversation's own level, or the default. Throws when it is not in memory: a guess could be looser than the truth. */
  level(id: string): PermissionMode;
  /** What its next turn runs: a project where publishing waits for the person never runs without asking. */
  mode(id: string): PermissionMode;
  epoch(id: string): string | undefined;
  revision(id: string): string | undefined;
  /** The person's "Always allow" for this tool, made under the epoch that still stands. */
  stands(id: string, tool: string): boolean;
  remember(id: string, tool: string): void;
  forget(id: string, tool: string): Promise<void>;
  /** How often this grant was taken back: an "Always" on its way when it moves is not kept. */
  forgets(id: string, tool: string): number;
  /** The mode before the person chose Plan, once: the next plan card offers it. */
  takeBeforePlan(id: string): PermissionMode | undefined;
  /** `undefined` follows the default again. It only changes the record. */
  put(id: string, own: PermissionMode | undefined): Change;
  /** What a stricter level ends, once it is on the disk: the turn under way (unless `keepTurn`), helpers, and what the conversation started. */
  applied(id: string, change: Change, keepTurn?: boolean): Promise<void>;
  set(id: string, own: PermissionMode): Promise<PermissionMode>;
  /** The default became stricter, or the web did. */
  settingsChanged(before: Settings, after: Settings): void;
}

/** Stops the helpers looser than their conversation. A failure of it never keeps a stricter level from reaching everybody else. */
export const stopLooserHelpers = (s: Services, web: WebSearch): void => {
  try {
    s.helpers.stopLooser(web);
  } catch (e) {
    s.log(`the helpers of a looser level were not stopped: ${e instanceof Fail ? e.key : 'unknown'}`);
  }
};
export const levels = (s: Services): Levels => {
  /** The last request to take back each grant: an earlier one that failed does not give it again. */
  const takingBack = new Map<string, symbol>();
  const forgets = new Map<string, number>();
  let consumed: string | null | undefined;
  const record = (id: string) => {
    const c = s.conversations.get(id);
    if (!c) throw new Fail('error.conversationGone');
    return c;
  };
  const level = (id: string): PermissionMode => record(id).access?.level ?? defaultOf(s.store.settings.now());
  const epoch = (id: string): string | undefined => {
    const { access } = record(id);
    return access ? access.epoch : s.store.settings.now().grantsEpoch;
  };
  const stands = (id: string, tool: string): boolean => {
    const { allowAlways, allowAlwaysEpochs } = record(id);
    if (!allowAlways?.includes(tool)) return false;
    const made = allowAlwaysEpochs && Object.hasOwn(allowAlwaysEpochs, tool) ? allowAlwaysEpochs[tool] : undefined;
    return made === epoch(id);
  };
  /** The screen's access chip and its list of what is always allowed. */
  const tell = (id: string): void => {
    const c = s.conversations.get(id);
    if (c) s.tell({ type: 'access', conversationId: id, level: level(id), own: c.access !== undefined, always: (c.allowAlways ?? []).filter((tool) => stands(id, tool)) });
  };
  const restore = (id: string, { access, allowAlways, allowAlwaysEpochs }: ReturnType<typeof record>, changed: Access | undefined, stricter: boolean): void => {
    const now = s.conversations.get(id);
    if (now?.access !== changed) return;
    // The change took the grants away. Whatever was granted or taken back since then stands instead of them.
    const untouched = now?.allowAlways === undefined && now?.allowAlwaysEpochs === undefined;
    s.conversations.edit(id, 'approvals', (c) => {
      if (access) c.access = access;
      else delete c.access;
      if (!stricter || !untouched) return;
      if (allowAlways) c.allowAlways = allowAlways;
      else delete c.allowAlways;
      if (allowAlwaysEpochs) c.allowAlwaysEpochs = allowAlwaysEpochs;
      else delete c.allowAlwaysEpochs;
    });
  };

  const put: Levels['put'] = (id, own) => {
    const c = record(id);
    const before = { ...c };
    const was = level(id);
    const next = own ?? defaultOf(s.store.settings.now());
    const stricter = strictness(next) > strictness(was);
    const toPlan = next === 'plan' && was !== 'plan';
    const followed = c.access === undefined || (c.access.wasDefault === true && c.access.level === 'plan');
    // A looser pick keeps the grants: the token they carry, the default's while it followed the default.
    const kept = stricter ? undefined : epoch(id);
    const access: Access | undefined = own && { level: own, epoch: kept ?? newEpoch(), revision: newEpoch(), ...(toPlan ? { beforePlan: was } : {}), ...(toPlan && followed ? { wasDefault: true } : {}) };
    s.conversations.edit(id, 'approvals', (r) => {
      if (access) r.access = access;
      else delete r.access;
      if (!stricter) return;
      delete r.allowAlways;
      delete r.allowAlwaysEpochs;
    });
    return { level: next, stricter, undo: () => restore(id, before, access, stricter) };
  };
  /** One conversation that cannot be stopped never keeps the others at work. */
  const stopSafely = (id: string): void => {
    try {
      stopTurn(s, id);
    } catch (e) {
      s.log(`a turn could not be stopped for a stricter level: ${e instanceof Fail ? e.key : 'unknown'}`);
    }
  };
  /** What a conversation started is never looser than it. Only a loaded one can run, and an agent never drives a looser one. */
  const lowerChildren = async (id: string, now: PermissionMode): Promise<void> => {
    const looser = [...s.conversations.loaded()].filter((c) => c.startedBy === id && c.id !== id && strictness(level(c.id)) < strictness(now)).map((c) => c.id);
    await Promise.all(looser.map((child) => set(child, now).catch(() => s.log('a conversation started by another kept a looser level: it could not be saved'))));
  };
  const applied: Levels['applied'] = async (id, { level: now, stricter }, keepTurn = false) => {
    tell(id);
    if (!stricter) return;
    if (!keepTurn) stopSafely(id);
    // Its helpers first: the children wait for the disk. Each of those ends its own.
    stopLooserHelpers(s, s.store.settings.now().webSearch ?? 'live');
    await lowerChildren(id, now);
  };
  const set: Levels['set'] = async (id, own) => {
    await s.conversations.open(id);
    const change = put(id, own);
    try {
      await s.conversations.saved(id);
    } catch {
      change.undo();
      tell(id);
      throw new Fail('error.settings.saveFailed');
    }
    await applied(id, change);
    return change.level;
  };

  return {
    level,
    mode(id) {
      const { projectId } = record(id);
      return publicationMode(level(id), projectId !== undefined && s.projects.asksToPublish(projectId));
    },
    epoch,
    revision(id) {
      const { access } = record(id);
      return access ? access.revision : s.store.settings.now().permissionsRevision;
    },
    stands,
    remember(id, tool) {
      const made = epoch(id);
      s.conversations.edit(id, 'approvals', (c) => {
        if (!c.allowAlways?.includes(tool)) c.allowAlways = [...(c.allowAlways ?? []), tool];
        const { [tool]: _, ...others } = c.allowAlwaysEpochs ?? {};
        // The epoch is renewed on every grant, so one made after a revocation counts again.
        c.allowAlwaysEpochs = made === undefined ? others : { ...others, [tool]: made };
      });
      tell(id);
    },
    forgets: (id, tool) => forgets.get(JSON.stringify([id, tool])) ?? 0,
    async forget(id, tool) {
      const { access, allowAlways, allowAlwaysEpochs } = await s.conversations.open(id);
      const [had, made] = [allowAlways?.includes(tool) ?? false, allowAlwaysEpochs && Object.hasOwn(allowAlwaysEpochs, tool) ? allowAlwaysEpochs[tool] : undefined];
      const [key, mine] = [JSON.stringify([id, tool]), Symbol('taking back')];
      takingBack.set(key, mine);
      forgets.set(key, (forgets.get(key) ?? 0) + 1);
      s.conversations.edit(id, 'approvals', (c) => {
        const left = (c.allowAlways ?? []).filter((t) => t !== tool);
        if (left.length) c.allowAlways = left;
        else delete c.allowAlways;
        const { [tool]: _, ...others } = c.allowAlwaysEpochs ?? {};
        c.allowAlwaysEpochs = others;
      });
      try {
        await s.conversations.saved(id);
      } catch {
        // Only what this call removed comes back, and only while nothing else was said about it.
        const now = s.conversations.get(id);
        if (had && takingBack.get(key) === mine && now?.access === access && !now?.allowAlways?.includes(tool)) {
          s.conversations.edit(id, 'approvals', (c) => {
            c.allowAlways = [...(c.allowAlways ?? []), tool];
            if (made !== undefined) c.allowAlwaysEpochs = { ...c.allowAlwaysEpochs, [tool]: made };
          });
        }
        tell(id);
        throw new Fail('error.settings.saveFailed');
      } finally {
        if (takingBack.get(key) === mine) takingBack.delete(key);
      }
      tell(id);
    },
    takeBeforePlan(id) {
      const { access } = record(id);
      // A conversation with its own level keeps its own history; the others keep the default's.
      const settings = s.store.settings.now();
      const saved = access ? access.beforePlan : settings.beforePlan;
      if (saved === undefined) return undefined;
      if (access) s.conversations.edit(id, 'approvals', (c) => void (c.access = without(c.access as Access)));
      else {
        const revision = settings.permissionsRevision;
        if (consumed === (revision ?? null)) return undefined;
        consumed = revision ?? null;
        void s.store.settings.change((now) => now.permissionsRevision === revision ? without(now) : now).catch(() => s.log('the mode before Plan could not be cleared'));
      }
      return saved === 'plan' ? undefined : saved;
    },
    put,
    applied,
    set,
    settingsChanged(before, after) {
      const stricter = strictness(defaultOf(after)) > strictness(defaultOf(before));
      const web = after.webSearch ?? 'live';
      const lessWeb = webStrictness(web) > webStrictness(before.webSearch ?? 'live');
      if (!stricter && !lessWeb) return;
      for (const c of s.conversations.loaded()) {
        const follows = c.access === undefined;
        // A stricter mode never inherits what a looser one was told. The new epoch already voids the ones not in memory.
        if (stricter && follows && c.allowAlways) {
          s.conversations.edit(c.id, 'approvals', (r) => {
            delete r.allowAlways;
            delete r.allowAlwaysEpochs;
          });
        }
        if (lessWeb || follows) stopSafely(c.id);
        if (stricter && follows) void lowerChildren(c.id, defaultOf(after));
      }
      stopLooserHelpers(s, web);
    },
  };
};
/** The mode before Plan was used: it is offered once. */
const without = <T extends { beforePlan?: PermissionMode }>(kept: T): T => {
  const next = { ...kept };
  delete next.beforePlan;
  return next;
};
