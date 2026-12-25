import type { BackgroundCommands } from '../../../../src/contract/ports.ts';
import { quietCommands } from './quiet.ts';

/** One failed background command of this conversation, as waits/background.ts keeps it. */
export const parkedCommand = (conversation: string): BackgroundCommands => ({
  ...quietCommands,
  results: (id, tool) =>
    id !== conversation || (tool !== null && tool !== 'run')
      ? []
      : [{ id: 'run', conversationId: id, vendor: 'claude', command: 'TOKEN=example-label\nbuild', started: 1, ended: 2, state: 'failed', output: 'TOKEN=example-value\nMissing input', outputTruncated: false, terminalOutput: false }],
});
