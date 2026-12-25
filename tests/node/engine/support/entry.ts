// The engine as `src/host/main.ts` starts it, with stand-ins for what is not ported: the slice test and the comparator run it
// (`FABER_TS_HOST=<this file>`).
import { serve } from '../../../../src/host/serve.ts';
import { standInHandlers, standIns } from './modules.ts';

await serve({
  claude: { definitions: () => [], shorten: async () => undefined, originalSkills: [] },
  replaced: standIns,
  handlers: standInHandlers,
});
