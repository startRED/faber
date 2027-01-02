// The tools of Faber's own that a session is offered, in the words of the modules that answer them, and the short form of a
// test run that the AI made in its own shell.
import * as browser from '../core/browser.ts';
import * as map from '../core/map.ts';
import * as review from '../core/review.ts';
import type { Definition, Definitions } from '../drivers/claude/faber_server.ts';
import type { ClaudeParts } from '../drivers/claude/open.ts';
import * as faberTool from '../drivers/faber_tool.ts';
import * as helper from '../drivers/helper.ts';
import * as picture from '../drivers/picture.ts';
import * as progress from '../drivers/progress.ts';
import * as views from '../drivers/show_view.ts';
import * as sibling from '../drivers/sibling.ts';
import * as toolbox from '../projects/toolbox.ts';
import * as verify from '../projects/verify.ts';
import type { RunJobs } from '../projects/verify/clean.ts';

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
    ...(tools.servers ? [toolbox.serverTool()] : []),
    ...(tools.views ? views.mcpTools() : []),
    ...(tools.pictures ? [picture.mcpTool()] : []),
    ...(tools.faber ? [faberTool.mcpTool()] : []),
  ] as Definition[];

/** Claude Code hands over only the runs that ended well. */
export const shortRun = (jobs: RunJobs): ClaudeParts['shorten'] => (command, stdout, folder, millis) =>
  verify.shorten({ command, stdout, exit: 0 }, folder, millis, undefined, jobs);
