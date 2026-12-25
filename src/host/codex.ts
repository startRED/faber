// What the Codex driver needs of this computer and of the rest of Faber.
import { homedir } from 'node:os';
import * as faberTool from '../drivers/faber_tool.ts';
import type { DriverParts } from '../drivers/index.ts';
import * as native from '../native/index.ts';
import { codexFolders } from '../projects/project_settings.ts';
import { Fail } from '../shared/failure.ts';

type CodexParts = NonNullable<DriverParts['codex']>;
type Offered = CodexParts['tools'];

/** Its name is known, so that a call of it reads right, but its words are not here: a session that needs it does not start. */
const waiting = (NAME: string, TOOL: string) => ({
  NAME,
  TOOL,
  codexTool: (): never => {
    throw new Fail('error.host.notPorted', `the tool ${NAME}`);
  },
});
const TOOLBOX: Readonly<Record<string, string>> = { judge_creative: 'CreativeJudge', settings: 'Settings', quota: 'Quota', catalog: 'Catalog', memory_search: 'MemorySearch', offer_bigger: 'OfferBigger' };
const VIEWS: Readonly<Record<string, string>> = { show_view: 'ShowView', view_guide: 'ViewGuide' };
const named = (tools: Readonly<Record<string, string>>) => (name: string): string | undefined => (Object.hasOwn(tools, name) ? tools[name] : undefined);

/** contract-request: the words of these tools, from src/drivers/{helper,sibling,show_view}.ts and src/projects/{verify,toolbox}.ts. */
const tools: Offered = {
  helper: { ...waiting('helper', 'Helper'), TEAM_NAME: 'team', teamCodexTool: waiting('team', 'Team').codexTool },
  sibling: waiting('conversation', 'Conversation'),
  verify: waiting('verify', 'Verify'),
  faberTool,
  toolbox: { CREATIVE: 'judge_creative', codexTools: waiting('settings', 'Settings').codexTool, toolOf: named(TOOLBOX) },
  // A chat starts without them: it only draws nothing.
  showView: { codexTools: () => [], toolOf: named(VIEWS) },
};

/** `apps`: whether the person lets the window draw the apps of tool servers. */
export const codexParts = (apps: () => boolean): CodexParts => ({
  spawn: native.spawn,
  apps,
  codexFolders: (folder) => codexFolders(folder, homedir()),
  tools,
});
