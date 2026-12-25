// The engine as `src/host/main.ts` starts it, with a catalog that has the control of the computer and nothing else:
// computer_turn.test.ts runs it (`FABER_TS_HOST=<this file>`). The process that owns the windows is this one's parent.
import { computerUse, SERVER } from '../../../../src/engine/computer.ts';
import { NO_CATALOG } from '../../../../src/engine/mcp_servers.ts';
import { buildTools } from '../../../../src/engine/tools.ts';
import { serve } from '../../../../src/host/serve.ts';
import { standIns } from './modules.ts';

await serve({
  claude: { definitions: () => [], shorten: async () => undefined },
  replaced: {
    // contract-request: the rewind point of a turn (lane rewind) still stands in.
    changes: standIns.changes!,
    tools: (s) => {
      const computer = computerUse(s, { on: async () => true, windowsPid: process.ppid });
      const server = { name: SERVER, command: process.execPath, args: ['-e', ''], env: {} };
      const kit = async ({ conversation, vendor }: { conversation: string; vendor: 'claude' | 'codex' | 'gemini' | 'local' }) => ({ ...(await NO_CATALOG.kit({} as never)), servers: [computer.launch(conversation, server, vendor) ?? []].flat() });
      return buildTools(s, { computer, catalog: () => ({ ...NO_CATALOG, kit }) });
    },
  },
});
