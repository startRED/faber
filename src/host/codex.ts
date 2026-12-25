// What the Codex driver needs of this computer and of the rest of Faber.
import { homedir } from 'node:os';
import * as faberTool from '../drivers/faber_tool.ts';
import * as helper from '../drivers/helper.ts';
import type { DriverParts } from '../drivers/index.ts';
import * as showView from '../drivers/show_view.ts';
import * as sibling from '../drivers/sibling.ts';
import * as native from '../native/index.ts';
import { codexFolders } from '../projects/project_settings.ts';
import { onBudget } from '../projects/verify/budget.ts';
import * as toolbox from '../projects/toolbox.ts';
import * as verify from '../projects/verify.ts';

type CodexParts = NonNullable<DriverParts['codex']>;
type Offered = CodexParts['tools'];

const tools: Offered = { helper, sibling, verify, faberTool, toolbox, showView };

/** `apps`: whether the person lets the window draw the apps of tool servers. */
export const codexParts = (apps: () => boolean): CodexParts => ({
  spawn: onBudget(native.spawn),
  apps,
  codexFolders: (folder) => codexFolders(folder, homedir()),
  tools,
});
