// How a runtime is started, and what a session reads about it.
import { join } from 'node:path';
import type { ServerLaunch } from '../../../contract/driver.ts';
import type { ToolItem, ToolRuntime } from '../../../shared/projects.ts';
import { isComputer, launchName } from '../kits/store.ts';
import { bundleOf } from './bundles.ts';

const windows = process.platform === 'win32';
export const runtimeOf = ({ runtime }: ToolItem): ToolRuntime => {
  if (!runtime) throw new Error('Not a runtime item');
  return runtime;
};
/** The program itself: the environment's own interpreter, or the release's file. */
export const commandOf = (root: string, { kind, command }: ToolRuntime): string => join(root, kind === 'python' && windows ? '.venv/Scripts/python.exe' : command);

/** The skill file a runtime installs, whose digest its catalog row carries. */
export function instructionsOf(item: ToolItem): string {
  const { id, license } = item;
  const { capability, weights_license } = runtimeOf(item);
  if (isComputer(item)) return `---\nname: ${id}\ndescription: See and operate Windows apps through the computer control tools.\n---\nLicence: ${license}.\n`;
  return `---\nname: ${id}\ndescription: Use the installed ${id} audio runtime.\n---\nUse the installed one first. Capability: ${capability}. Licence: ${license} (weights: ${weights_license}).\n`;
}
/** The line that tells a session it is there. */
export function lineOf(item: ToolItem, root: string): string {
  const runtime = runtimeOf(item);
  const { kind, capability, weights_license, source } = runtime;
  const command = JSON.stringify(commandOf(root, runtime));
  const invocation = kind === 'python' ? `${command} -I -B ${JSON.stringify(join(root, 'run.py'))}` : command;
  const attribution = weights_license.startsWith('CC-BY-') ? `; attribution: ${item.repo} (${bundleOf(item)?.assets[0]?.source ?? source})` : '';
  return `Installed audio runtime ${item.id}: ${capability}; command ${invocation}; licence ${item.license} (weights: ${weights_license})${attribution}. Use the installed one.\n`;
}
/** How the CLIs start the control of the computer. */
export const launchOf = (item: ToolItem, root: string): ServerLaunch => ({ name: launchName(item), command: commandOf(root, runtimeOf(item)), args: ['-I', '-B', join(root, 'run.py')], env: {} });
