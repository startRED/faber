// What is installed in the CLIs themselves and not in Faber, and bringing one of them as a copy that Faber keeps. Listed for the
// person; an agent may only name one, and the person's click brings it (`toolbox.ts`).
import type { HandlersOf } from '../../contract/handlers.ts';
import type { Services } from '../../contract/ports.ts';
import { alike, type Outside, outsideTools } from '../../projects/outside_tools.ts';
import { home } from '../../projects/project_settings.ts';
import { serves } from '../../projects/tools/kits.ts';
import { inputHash } from '../../core/model.ts';
import { digest } from '../../projects/project_skills/files.ts';
import { broughtFiles } from './skills.ts';
import { Fail } from '../../shared/failure.ts';
import type { OutsideTool } from '../../shared/projects.ts';
import type { Shop } from '../toolbox.ts';

type Commands = Required<Pick<HandlersOf<'tools'>, 'outside_tools' | 'outside_bring'>>;
type Parts = Pick<HandlersOf<'tools'>, 'save_own_mcp_server'> & Partial<Pick<HandlersOf<'tools'>, 'skill_bring'>>;
export type Row = Outside & { readonly here?: string };

export interface OutsideDesk {
  readonly handlers: Commands;
  rows(): Promise<Row[]>;
  /** What a card was shown for, whole: a yes to one copy is never a yes to another. */
  seal(row: Row): Promise<string>;
}
export function outsideDesk(s: Services, shop: Pick<Shop, 'kits' | 'own'> | undefined, parts: Parts, read: () => Promise<Outside[]> = async () => { const person = home(); return person === undefined ? [] : outsideTools(person); }): OutsideDesk {
  /** What Faber has under the same name: the id of its item in the Catalog, or the saved server's. */
  const known = async (): Promise<(one: Outside) => string | undefined> => {
    const items = shop?.kits.store.items.filter((item) => item.tier !== 'retired') ?? [];
    const own = new Map([...((await shop?.own?.records()) ?? [])].flatMap(([id, one]) => (one.removedAt === undefined ? [[alike(one.name), id] as const] : [])));
    const [servers, skills] = [new Map<string, string>(), new Map<string, string>()];
    for (const item of items) for (const name of [item.id, ...(item.cliName ? [item.cliName] : [])]) (serves(item) ? servers : skills).set(alike(name), item.id);
    for (const { name } of s.store.ownServers.now()) servers.set(alike(name), `own-${name}`);
    return ({ tool }) => (tool.kind === 'server' ? servers.get(alike(tool.name)) : tool.kind === 'skill' || tool.kind === 'command' ? (own.get(alike(tool.name)) ?? skills.get(alike(tool.name))) : undefined);
  };
  const rows = async (): Promise<Row[]> => {
    const [all, here] = await Promise.all([read(), known()]);
    return all.map((one) => {
      const id = here(one);
      return id === undefined ? one : { ...one, here: id };
    });
  };
  return {
    rows,
    async seal({ path, server, tool }) {
      const files = path === undefined ? [] : await broughtFiles(path);
      return inputHash([tool.id, tool.programs, tool.needs, server ?? null, digest(files)]);
    },
    handlers: {
      outside_tools: async () => (await rows()).map(({ tool, here }): OutsideTool => ({ ...tool, ...(here === undefined ? {} : { here }) })),
      /** Found again by its id: the screen never says which file to read. */
      async outside_bring({ id }, call) {
        const one = (await rows()).find(({ tool }) => tool.id === id);
        if (!one) throw new Fail('error.outside.gone');
        if (one.here !== undefined) return { here: one.here };
        if (one.path !== undefined && parts.skill_bring) {
          const skill = await parts.skill_bring({ path: one.path }, call);
          return skill === null ? {} : { skill };
        }
        if (!one.server) throw new Fail('error.outside.gone');
        if (one.tool.needs.length > 0) return { form: one.server };
        await parts.save_own_mcp_server!({ server: one.server, edit: false }, call);
        return { server: one.server.name };
      },
    },
  };
}
