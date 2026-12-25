// The person's own MCP servers: saved, read back without their values, and handed to sessions (`projects/own_launch.ts`).
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { HandlersOf } from '../contract/handlers.ts';
import type { Services } from '../contract/ports.ts';
import { FOLDER, fullName, save, view } from '../core/own_servers.ts';
import { trim } from '../lib/text.ts';
import { resolve } from '../projects/own_launch.ts';
import { Fail } from '../shared/failure.ts';

export type OwnServers = Pick<HandlersOf<'tools'>, 'own_mcp_servers' | 'save_own_mcp_server' | 'remove_own_mcp_server'>;

export function ownServers(s: Services, find: typeof resolve = resolve): OwnServers {
  // Files a crash left behind: each holds the person's keys, and no session of this run reads one yet.
  try {
    rmSync(join(s.dataDir, FOLDER, 'launch'), { recursive: true, force: true });
  } catch {
    s.log('the settings an earlier run left for its tool servers could not be removed');
  }
  return handlers(s, find);
}
const handlers = (s: Services, find: typeof resolve): OwnServers => ({
  /** Never with the values of variables and headers; `off` is the switch of the project. */
  own_mcp_servers({ projectId }) {
    const off = (projectId ? s.projects.get(projectId)?.disabledMcpServers : undefined) ?? [];
    return s.store.ownServers.now().map((server) => ({ ...view(server), off: off.includes(fullName(server)) }));
  },
  /** Looks the program up first: a command that names nothing is told now, not at the next message. */
  async save_own_mcp_server({ server, edit }) {
    const command = trim(server.command ?? '');
    if (trim(server.url ?? '') === '' && command !== '' && find(command) === null) throw new Fail('error.ownServer.command');
    await s.store.ownServers.change((saved) => {
      const next = save(saved, server, edit, s.newId());
      if (!next.ok) throw new Fail(next.error);
      return next.servers;
    });
    // Drawn apps of a changed server are asked about again.
    s.tell({ type: 'catalog' });
  },
  /** Also forgets that projects had switched it off, so a new server of the same name starts on. */
  async remove_own_mcp_server({ name }) {
    const gone = s.store.ownServers.now().find((server) => server.name === name);
    if (!gone) return;
    await s.store.ownServers.change((saved) => saved.filter((server) => server.name !== name));
    s.tell({ type: 'catalog' });
    const switched = fullName(gone);
    for (const { id, disabledMcpServers = [] } of s.store.projects.now()) {
      if (disabledMcpServers.includes(switched)) await s.projects.edit(id, (project) => ({ ...project, disabledMcpServers: (project.disabledMcpServers ?? []).filter((one) => one !== switched) }));
    }
  },
});
