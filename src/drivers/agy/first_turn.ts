// What the first turn of a process sends ahead of the person's request. A new native session gets the persona and, with
// Faber's tools, their instructions. A resumed one already holds them in its history, so it only hears the tool server's new
// name: repeating 7 to 9 KB on every restart after an idle close grew the history for nothing.
import type { Tuning } from '../contract.ts';
import type { Tools } from '../claude/faber_server.ts';

/** contract-request: src/drivers/persona.ts and src/drivers/helper.ts (`HELPERS`), under the same names. */
export interface AgyWords {
  projectDetails(tuning: Tuning, verify: boolean, helper: boolean): string;
  readonly HELPERS: string;
  readonly BIGGER_OFFER: string;
  readonly VIEWS: string;
  readonly LEADS: string;
}
export interface FirstTurn {
  readonly persona?: string;
  /** The name Faber's tool server has in this process, when it has one. */
  readonly server?: string;
  readonly tools: Tools;
  readonly leads: boolean;
  readonly resumed: boolean;
}

const toolWords = ({ server, tools, leads, resumed }: FirstTurn, words: AgyWords): string => {
  if (server === undefined) return '';
  if (resumed) {
    return `Faber's tools are now registered under mcp_${server}_; tool names from earlier in this conversation no longer exist. The instructions from the start of this conversation still apply.`;
  }
  return [
    `Use the tools registered under mcp_${server}_ whenever these instructions refer to a Faber tool.`,
    // Verify is named only when this session has it (Ask mode offers none).
    tools.progress ? words.projectDetails({}, tools.verify, false) + words.BIGGER_OFFER : '',
    tools.views ? words.VIEWS : '',
    tools.helper ? words.HELPERS : '',
    leads ? words.LEADS : '',
  ].join('');
};

export const firstTurnText = (turn: FirstTurn, words: AgyWords, request: string): string => {
  const instructions = [turn.resumed ? '' : (turn.persona ?? ''), toolWords(turn, words)].filter((part) => part !== '').join('\n\n');
  return instructions === '' ? request : `${instructions}\n\nUser request:\n${request}`;
};
