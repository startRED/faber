import type { CommandResults } from '../../../../src/engine/siblings/reading.ts';

/** One failed background command of this conversation, as waits/background.ts keeps it. */
export const parkedCommand = (conversation: string): CommandResults => ({
  results: (id, tool) =>
    id !== conversation || (tool !== null && tool !== 'run')
      ? []
      : [{ id: 'run', conversationId: id, vendor: 'claude', command: 'TOKEN=example-label\nbuild', started: 1, ended: 2, state: 'failed', output: 'TOKEN=example-value\nMissing input', outputTruncated: false, terminalOutput: false }],
  running: () => [],
});
