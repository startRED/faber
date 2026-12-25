// The engine as `src/host/main.ts` starts it, with stand-ins for what is not ported: the slice test and the comparator run it
// (`FABER_TS_HOST=<this file>`).
import { serve } from '../../../../src/host/serve.ts';
import { standInHandlers, standIns } from './modules.ts';
import { standInStore } from './store.ts';

await serve({
  store: standInStore,
  claude: { definitions: () => [], shorten: async () => undefined, originalSkills: [] },
  replaced: standIns,
  handlers: standInHandlers,
});
