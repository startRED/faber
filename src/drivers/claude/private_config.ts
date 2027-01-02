// The values of the person's own servers never go on a command line, which other programs can read: their config goes in a
// file of its own, removed with the session. Should that file not be written, the session starts without them.
import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { serversIn } from './args.ts';
import type { ToolDelivery } from './launch.ts';

export interface PrivateConfig {
  readonly args: readonly string[];
  readonly remove: () => Promise<void>;
}

export const privateConfig = async (args: readonly string[], own: ToolDelivery['own']): Promise<PrivateConfig> => {
  const asIs = { args, remove: async () => {} };
  const at = args.lastIndexOf('--mcp-config') + 1;
  const config = at > 0 ? args[at] : undefined;
  if (config === undefined) return asIs;
  const servers = serversIn(config);
  const names = own.servers.map((server) => server.name);
  if (!names.some((name) => Object.hasOwn(servers, name))) return asIs;
  const folder = join(own.folder, 'launch');
  const file = join(folder, `${randomUUID()}.json`);
  const remove = (): Promise<void> => rm(file, { force: true }).catch(() => {});
  try {
    await mkdir(folder, { recursive: true });
    await writeFile(file, config, { flag: 'wx', mode: 0o600 });
    return { args: args.with(at, file), remove };
  } catch {
    await remove();
    const rest = Object.fromEntries(Object.entries(servers).filter(([name]) => !names.includes(name)));
    return { args: args.with(at, JSON.stringify({ mcpServers: rest })), remove: asIs.remove };
  }
};
