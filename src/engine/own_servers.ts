// The person's own MCP servers: saved, read back without their values, and handed to sessions (`projects/own_launch.ts`).
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { HandlersOf } from '../contract/handlers.ts';
import type { Services } from '../contract/ports.ts';
import { FOLDER, fullName, PREFIX, save, view } from '../core/own_servers.ts';
import { trim } from '../lib/text.ts';
import { resolve } from '../projects/own_launch.ts';
import { OWN_SERVER } from '../projects/tools/kits.ts';
import { Fail } from '../shared/failure.ts';
import type { OwnServer } from '../shared/model.ts';
import type { Shop } from './toolbox.ts';
import { modeRows, unruled } from './tools/skills.ts';

export type OwnServers = Pick<HandlersOf<'tools'>, 'own_mcp_servers' | 'save_own_mcp_server' | 'remove_own_mcp_server'>;

interface Parts {
  readonly find?: typeof resolve;
  /** Where the choice of how the AI uses each one is kept. */
  readonly shop?: Pick<Shop, 'kits'> | undefined;
  /** Writes a first line of use for one saved without it. */
  readonly propose?: (name: string) => Promise<void>;
}
export function ownServers(s: Services, parts: Parts = {}): OwnServers {
  // Files a crash left behind: each holds the person's keys, and no session of this run reads one yet.
  try {
    rmSync(join(s.dataDir, FOLDER, 'launch'), { recursive: true, force: true });
  } catch {
    s.log('the settings an earlier run left for its tool servers could not be removed');
  }
  return handlers(s, parts);
}
/** A session that was given it still has it as it was. */
const gone = (s: Services, name: string): void => s.sessions.serverGone(name);
const handlers = (s: Services, { find = resolve, shop, propose }: Parts): OwnServers => ({
  /** Never with the values of variables and headers; `off` is the switch of the project. */
  async own_mcp_servers({ projectId }) {
    const off = (projectId ? s.projects.get(projectId)?.disabledMcpServers : undefined) ?? [];
    const modeHere = shop && (await modeRows(shop.kits));
    return s.store.ownServers.now().map((server) => ({ ...view(server), off: off.includes(fullName(server)), ...modeHere?.ofId(OWN_SERVER + server.name) }));
  },
  /** Looks the program up first: a command that names nothing is told now, not at the next message. */
  async save_own_mcp_server({ server, edit }) {
    const command = trim(server.command ?? '');
    if (trim(server.url ?? '') === '' && command !== '' && find(command) === null) throw new Fail('error.ownServer.command');
    const name = trim(server.name);
    let other = false;
    await s.store.ownServers.change((saved) => {
      const next = save(saved, server, edit, s.newId());
      if (!next.ok) throw new Fail(next.error);
      const its = (all: readonly OwnServer[]) => ({ ...all.find((one) => one.name === name), revision: '', use: '' });
      other = !isDeepStrictEqual(its(saved), its(next.servers));
      // With only its line of use changed it is the same server to whoever has it open.
      const before = saved.find((one) => one.name === name);
      return other || !before ? next.servers : next.servers.map((one) => (one.name === name ? { ...one, revision: before.revision } : one));
    });
    // Drawn apps of a changed server are asked about again.
    s.tell({ type: 'catalog' });
    // Saved again as it was, it is the same server: nobody has anything to lose.
    if (edit && other) gone(s, `${PREFIX}${name}`);
    // Not waited for: it may take the server a while to start.
    void propose?.(name).catch(() => s.log('a first line of use could not be written'));
  },
  /** Also forgets that projects had switched it off, so a new server of the same name starts on. */
  async remove_own_mcp_server({ name }) {
    const server = s.store.ownServers.now().find((one) => one.name === name);
    if (!server) return;
    await s.store.ownServers.change((saved) => saved.filter((server) => server.name !== name));
    if (shop) await unruled(shop.kits, OWN_SERVER + name).catch(() => s.log('the choice of a removed tool server stays written'));
    s.tell({ type: 'catalog' });
    const switched = fullName(server);
    gone(s, switched);
    for (const { id, disabledMcpServers = [] } of s.store.projects.now()) {
      if (disabledMcpServers.includes(switched)) await s.projects.edit(id, (project) => ({ ...project, disabledMcpServers: (project.disabledMcpServers ?? []).filter((one) => one !== switched) }));
    }
  },
});
