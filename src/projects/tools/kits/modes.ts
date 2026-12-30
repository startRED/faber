// How the AI uses each skill: it chooses, always, or off; for every project, and otherwise in one of them. The rule for every
// project stays in the switches file older versions read (`selection.json`); what differs in a project is a file of its own,
// which they do not know and leave alone.
import { lstat, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { missing, realDisk, replaceFile } from '../../../lib/files.ts';
import { map } from '../../../shared/codec/codec.ts';
import { skillMode } from '../../../shared/codec/host.ts';
import { decode, encodePretty } from '../../../shared/codec/json.ts';
import type { KitSelection } from '../../../shared/projects.ts';
import type { SkillMode } from '../../../shared/host.ts';
import { smallFile } from './files.ts';

/** By project, then by skill. */
export type Modes = Partial<Record<string, Partial<Record<string, SkillMode>>>>;
const FILE = 'modes.json';

const modesFile = map(map(skillMode));

/** What differs in each project; nothing when the file is there and cannot be read. */
export async function readModes(root: string): Promise<Modes | undefined> {
  const path = join(root, FILE);
  const bytes = await smallFile(path);
  if (!bytes) return (await lstat(path).then(() => false, missing)) ? {} : undefined;
  try {
    return decode(modesFile, bytes.toString('utf8'));
  } catch {
    return undefined;
  }
}
export async function writeModes(root: string, modes: Modes): Promise<void> {
  await mkdir(root, { recursive: true });
  const kept = Object.fromEntries(Object.entries(modes).filter(([, own]) => own && Object.keys(own).length > 0));
  await replaceFile(realDisk, join(root, FILE), encodePretty(modesFile, kept));
}
export const modeOf = ({ disabled, always }: KitSelection, id: string): SkillMode => (disabled.includes(id) ? 'off' : always.includes(id) ? 'always' : 'auto');

/** The rules as one project has them. */
export function inProject({ disabled, always }: KitSelection, modes: Modes, project: string | undefined): KitSelection {
  const own = Object.entries((project === undefined ? undefined : modes[project]) ?? {});
  const other = (id: string): boolean => !own.some(([one]) => one === id);
  const said = (mode: SkillMode): string[] => own.filter(([, one]) => one === mode).map(([id]) => id);
  // One switched off keeps its Always for later and holds no place meanwhile.
  return { disabled: [...disabled.filter(other), ...said('off')], always: [...always.filter((id) => other(id) && !disabled.includes(id)), ...said('always')] };
}
/** Off in general and wanted in some project: its files must be in the copy sessions share. */
export const wantedSomewhere = (modes: Modes, id: string): boolean => Object.values(modes).some((own) => own?.[id] !== undefined && own[id] !== 'off');
