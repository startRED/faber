// What the Codex driver needs of this computer and of the rest of Faber.
import { homedir } from 'node:os';
import * as faberTool from '../drivers/faber_tool.ts';
import * as helper from '../drivers/helper.ts';
import type { DriverParts } from '../drivers/index.ts';
import * as sibling from '../drivers/sibling.ts';
import * as native from '../native/index.ts';
import { codexFolders } from '../projects/project_settings.ts';
import * as toolbox from '../projects/toolbox.ts';
import * as verify from '../projects/verify.ts';

type CodexParts = NonNullable<DriverParts['codex']>;
type Offered = CodexParts['tools'];

const VIEWS: Readonly<Record<string, string>> = { show_view: 'ShowView', view_guide: 'ViewGuide' };

/** contract-request: the words of `showView`, from src/drivers/show_view.ts. */
const tools: Offered = {
  helper,
  sibling,
  verify,
  faberTool,
  toolbox,
  // A chat starts without them: it only draws nothing.
  showView: { codexTools: () => [], toolOf: (name) => (Object.hasOwn(VIEWS, name) ? VIEWS[name] : undefined) },
};

/** `apps`: whether the person lets the window draw the apps of tool servers. */
export const codexParts = (apps: () => boolean): CodexParts => ({
  spawn: native.spawn,
  apps,
  codexFolders: (folder) => codexFolders(folder, homedir()),
  tools,
});
