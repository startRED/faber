// Makes a tool ready in a folder of its own and checks it whole. Nothing of it is in the store until this answers.
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ToolItem } from '../../shared/projects.ts';
import { standaloneSkill } from '../project_skills/front.ts';
import type { Depot } from './depot.ts';
import type { Sources } from './download.ts';
import { type TemporaryCopy, temporaryCopy } from './kits/files.ts';
import { checkRoot } from './location.ts';
import { extractTree } from './npm.ts';
import { checkAliases } from './plugins.ts';
import { extractPlugin } from './plugins/check.ts';
import { extractRuntime } from './runtime.ts';
import { pluginOf, strictText, verifyItem } from './stock.ts';
import { extractSkill } from './unpack.ts';

async function unpack(depot: Depot, item: ToolItem, { archive, packages }: Sources, folder: string): Promise<void> {
  const plugin = pluginOf(depot, item.id);
  if (plugin) {
    checkAliases(plugin, depot.resources, depot.plugins);
    return extractPlugin(plugin, archive, packages, folder);
  }
  if (item.runtime) return extractRuntime(item, { archive, packages }, folder, depot.runtimes);
  if (item.server) return extractTree(item.server, archive, packages, folder);
  await extractSkill(archive, item.path, folder);
}
/** What a skill says of itself, read only once its bytes are the pinned ones. */
async function checkSkill(depot: Depot, item: ToolItem, folder: string): Promise<void> {
  if (item.runtime || item.server || pluginOf(depot, item.id)) return;
  const skill = await readFile(join(folder, 'SKILL.md')).then(strictText).catch(() => {
    throw new Error(`${item.id} has no SKILL.md`);
  });
  try {
    standaloneSkill(skill);
  } catch (e) {
    throw new Error(`${item.id} ${e instanceof Error ? e.message : String(e)}`, { cause: e });
  }
}
/** The checked files, on the drive they will stay on. The caller moves them or drops them, and always calls `done`. */
export async function stage(depot: Depot, root: string, item: ToolItem, sources: Sources): Promise<TemporaryCopy> {
  await checkRoot(depot, root);
  await mkdir(root, { recursive: true });
  await depot.fault?.('stage');
  const made = await temporaryCopy(root, '.staging-');
  try {
    await unpack(depot, item, sources, made.path);
    if (!(await verifyItem(depot, made.path, item))) throw new Error(`The files of ${item.id} do not match the catalog`);
    await checkSkill(depot, item, made.path);
    return made;
  } catch (e) {
    await made.done();
    throw e;
  }
}
