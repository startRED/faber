// The processes Codex's threads share. A thread that is still loaded there keeps the settings it was loaded with, so a changed
// setting needs a new process, not only a new session.
import { isDeepStrictEqual } from 'node:util';
import type { ServerKey } from '../../contract/driver.ts';
import { tuningOf } from '../../core/model.ts';
import type { PermissionMode, Settings } from '../../shared/model.ts';

const MODES: Readonly<Record<PermissionMode, true>> = { ask: true, acceptEdits: true, plan: true, auto: true, dontAsk: true };
const keysOf = (modes: readonly ServerKey['permissions'][]): readonly ServerKey[] =>
  (['chat', 'project'] as const).flatMap((area) => [false, true].flatMap((userHooks) => modes.map((permissions) => ({ area, userHooks, permissions }))));
/** The servers that follow the settings. */
const EVERY = keysOf(Object.keys(MODES) as PermissionMode[]);
/** Those and the ones of Faber's own questions, which no setting changes: another program takes the place of all. */
export const EVERY_SERVER = [...EVERY, ...keysOf(['isolated'])];

/** The areas whose sessions and shared processes this change of the settings leaves behind. The person's hooks run only in Projects. */
export const staleAreas = (before: Settings, after: Settings): readonly ServerKey['area'][] => {
  if (before.permissions !== after.permissions || !isDeepStrictEqual(tuningOf(before), tuningOf(after))) return ['chat', 'project'];
  return (before.userHooks ?? false) === (after.userHooks ?? false) ? [] : ['project'];
};
export const serversIn = (areas: readonly ServerKey['area'][]): readonly ServerKey[] => EVERY.filter(({ area }) => areas.includes(area));
