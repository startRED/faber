// What Faber gives Claude Code at a start, read back from the very arguments its process is started with.
import { readFile } from 'node:fs/promises';
import type { GivenAtStart, Launch } from '../../contract/driver.ts';
import { isBlank, trim } from '../../lib/text.ts';

export const givenAtStart = async (args: readonly string[], { tools, groupInstructions, modelInstructions: mine }: Launch): Promise<GivenAtStart[]> => {
  const after = (flag: string): string | undefined => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  let words = after('--append-system-prompt') ?? '';
  const parts: GivenAtStart[] = [];
  for (const [kind, own] of [['card', tools.startCard], ['group', groupInstructions], ['modelInstructions', mine?.text]] as const) {
    if (!own || !words.includes(own)) continue;
    words = words.replace(own, () => '');
    parts.push({ kind, text: own });
  }
  if (!isBlank(words)) parts.unshift({ kind: 'instructions', text: trim(words) });
  const file = after('--append-system-prompt-file');
  const read = file === undefined ? undefined : await readFile(file, 'utf8').catch(() => undefined);
  const project = mine ? read?.replace(mine.text, () => '') : read;
  if (project !== undefined && !isBlank(project)) parts.push({ kind: 'projectFile', text: project });
  if (mine && read !== undefined) parts.push({ kind: 'modelInstructions', text: mine.text });
  // Guides and skills are told by the plugin folders the process is really started with.
  const loaded = new Set(args.filter((_, at) => args[at - 1] === '--plugin-dir'));
  const has = (dir: string | undefined): boolean => dir !== undefined && loaded.has(dir);
  const skills = [...(has(tools.plugin) ? (tools.skillIds ?? []) : []), ...(has(tools.projectSkills?.plugin) ? (tools.projectSkills?.inUse ?? []) : [])];
  if (skills.length > 0) parts.push({ kind: 'skills', name: skills.join(', ') });
  if (tools.guide.kind === 'plugin' && has(tools.guide.dir)) parts.push({ kind: 'guide', name: 'Faber' });
  return parts;
};
