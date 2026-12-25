// The tools of Faber's own that a session is offered, in the words of the modules that answer them.
// contract-request: src/drivers/show_view.ts brings its own. Until then Claude Code is not offered them.
import * as browser from '../core/browser.ts';
import * as map from '../core/map.ts';
import * as review from '../core/review.ts';
import type { Definition, Definitions } from '../drivers/claude/faber_server.ts';
import * as faberTool from '../drivers/faber_tool.ts';
import * as helper from '../drivers/helper.ts';
import * as progress from '../drivers/progress.ts';
import * as sibling from '../drivers/sibling.ts';
import * as toolbox from '../projects/toolbox.ts';
import * as verify from '../projects/verify.ts';

/** What Faber's server lists to Claude Code, in the order it always had: a list that moves is read again from the start. */
export const definitions: Definitions = (tools, tuning) =>
  [
    ...(tools.team ? [helper.teamTool()] : []),
    ...(tools.helper ? [tuning.local ? helper.localTool() : helper.mcpTool()] : []),
    ...(tools.progress ? [review.mcpTool()] : []),
    ...(tools.browse ? [browser.mcpTool()] : []),
    ...(tools.conversation ? [sibling.mcpTool()] : []),
    ...(tools.verify ? [verify.mcpTool()] : []),
    ...(tools.map ? [map.mcpTool()] : []),
    ...(tools.progress ? [...progress.mcpTools(), ...toolbox.mcpTools()] : []),
    ...(tools.faber ? [faberTool.mcpTool()] : []),
  ] as Definition[];
