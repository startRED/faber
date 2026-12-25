// What the tests of a whole driver share: a launch as the engine asks for one, and a launcher that starts nothing.
import type { Cli, Launcher } from '../../../src/contract/ports.ts';
import type { ConversationIdentity, Launch, ServerLaunch, ToolDelivery, Vendor } from '../../../src/drivers/contract.ts';
import type { DriverProcess } from '../../../src/drivers/process.ts';
import type { ProcessTree } from '../../../src/native/types.ts';

export const TOKEN = 'token-of-this-session';
export const NOTHING: ToolDelivery = {
  manifestStacks: [],
  catalogReady: true,
  servers: [],
  disabledServers: [],
  own: { servers: [], folder: '' },
  guide: { kind: 'off' },
  agentOverrides: [],
  ownConfig: true,
  release: () => {},
};
export const toolServer = (name: string): ServerLaunch => ({ name, command: `${name}.exe`, args: [], env: {} });
export const launchOf = (more: Partial<Launch> = {}): Launch => ({
  area: 'project',
  cwd: process.cwd(),
  permissions: 'dontAsk',
  tuning: {},
  tools: NOTHING,
  helper: 'offers',
  temporary: false,
  userHooks: false,
  browse: false,
  conversations: false,
  leads: false,
  verify: false,
  progress: false,
  faber: false,
  ...more,
});

export interface Identity extends ConversationIdentity {
  revoked: number;
}
export const identityOf = (): Identity => {
  const identity: Identity = { id: 'conversation', token: TOKEN, revoked: 0, revoke: () => void (identity.revoked += 1) };
  return identity;
};

type Start = Parameters<Launcher['open']>[0];
export interface PlayedLauncher extends Launcher {
  readonly starts: Start[];
}
/** `next` gives the process of each start. Only the CLIs in `installed` are there. */
export const launcherOf = (next: () => DriverProcess, installed: readonly Vendor[] = ['claude', 'codex', 'gemini', 'local']): PlayedLauncher => {
  const starts: Start[] = [];
  const cli = (vendor: Vendor): Cli | undefined => (installed.includes(vendor) ? { command: `C:/${vendor}.exe`, prefix: [] } : undefined);
  return {
    starts,
    cli,
    refresh: async () => {},
    open: async (start) => {
      starts.push(start);
      const process = next();
      return { process, tree: process.tree as ProcessTree };
    },
  };
};
