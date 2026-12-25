// Faber's own tools, called by the agent through Codex. Each one is a table row: who may call it, how the engine hears of
// it, and what the agent reads when it may not.
import type { CallType } from '../contract.ts';
import { draws } from './rules.ts';
import type { CodexThread, ToolRules } from './rules.ts';

export interface OfferedTool {
  readonly event: CallType;
  readonly may: (thread: CodexThread) => boolean;
  readonly refusal: string;
  /** The name both drivers give it, for the calls that say which tool it was. */
  readonly tool?: string;
}

const NOT_HERE = 'This tool is not available here.';
const single = (tools: ToolRules): readonly (OfferedTool & { readonly name: string })[] => [
  { name: tools.review.NAME, event: 'reviewCall', may: (t) => t.progress === true, refusal: 'Review is not available here.' },
  { name: tools.helper.TEAM_NAME, event: 'teamCall', may: (t) => t.helper === 'is', refusal: 'Team is available only to helpers.' },
  { name: tools.helper.NAME, event: 'helperCall', may: (t) => t.helper === 'offers', refusal: 'No helper is available here.' },
  {
    name: tools.sibling.NAME,
    event: 'conversationCall',
    may: (t) => t.conversations === true,
    refusal: 'Starting a conversation is not available here.',
  },
  { name: tools.faberTool.NAME, event: 'faberCall', may: (t) => t.faber === true, refusal: "Faber's commands are not available here." },
  { name: tools.map.NAME, event: 'mapCall', may: (t) => t.verify === true, refusal: "Faber's project map is not available here." },
  { name: tools.verify.NAME, event: 'verifyCall', may: (t) => t.verify === true, refusal: "Faber's checks are not available here." },
  { name: tools.browser.NAME, event: 'browseCall', may: (t) => t.browse === true, refusal: "Faber's browser is not available here." },
];

/** The tool behind a name, whoever calls it. Undefined for one that is not Faber's. */
export const offeredTool = (name: string, tools: ToolRules): OfferedTool | undefined => {
  const one = single(tools).find((tool) => tool.name === name);
  if (one) return one;
  const progress = (t: CodexThread): boolean => t.progress === true;
  const box = tools.toolbox.toolOf(name);
  if (box !== undefined) return { event: 'toolboxCall', may: progress, refusal: NOT_HERE, tool: box };
  const view = tools.showView.toolOf(name);
  if (view !== undefined) return { event: 'progressCall', may: draws, refusal: NOT_HERE, tool: view };
  const plan = tools.progress.toolOf(name);
  return plan === undefined ? undefined : { event: 'progressCall', may: progress, refusal: NOT_HERE, tool: plan };
};
/** A reviewer works alone: it is told to decide, not that the tool is missing. */
export const REVIEWER_ALONE = 'Nobody can answer: decide yourself.';
