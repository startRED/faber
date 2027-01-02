// A safe preview of the hooks in the projects' settings files. Only the first word of a command is kept: the rest may hold a
// secret, and none of it is needed to show that a hook is there.
import { readFile } from 'node:fs/promises';
import type { HookPreview } from '../../shared/engine.ts';
import { isObject, type Json } from '../json.ts';
import { splitWhitespace } from '../text.ts';

const MOST = 30;
interface Hook {
  readonly event: string;
  readonly command: string;
}

/** The command hooks of a settings file; throws when its shape is not one. Nothing else in it is looked at. */
const hooksOf = (settings: unknown): Hook[] => {
  const bad = (): never => {
    throw new TypeError('not a settings file');
  };
  const { hooks = {} } = isObject(settings) ? settings : bad();
  const events = isObject(hooks) ? hooks : bad();
  return Object.keys(events)
    .sort()
    .flatMap((event) => {
      const groups = Array.isArray(events[event]) ? (events[event] as unknown[]) : bad();
      const inside = groups.flatMap((group) => {
        const own = isObject(group) ? (group.hooks === undefined ? [] : group.hooks) : bad();
        return Array.isArray(own) ? (own as unknown[]) : bad();
      });
      return inside.flatMap((hook) => {
        const { type, command } = isObject(hook) ? hook : (bad() as Json);
        if (typeof type !== 'string' || (command !== undefined && command !== null && typeof command !== 'string')) return bad();
        return type === 'command' && typeof command === 'string' ? [{ event, command }] : [];
      });
    });
};

export const listHooks = async (files: readonly string[]): Promise<HookPreview[]> => {
  const result: HookPreview[] = [];
  let left = MOST;
  for (const file of files) {
    try {
      const hooks = hooksOf(JSON.parse(await readFile(file, 'utf8'))).slice(0, left);
      left -= hooks.length;
      for (const { event, command } of hooks) {
        result.push({ file, event, command: splitWhitespace(command)[0] ?? '', length: [...command].length, unreadable: false });
      }
    } catch (error) {
      if (isObject(error) && error.code === 'ENOENT') continue;
      result.push({ file, event: '', command: '', length: 0, unreadable: true });
    }
  }
  return result;
};
