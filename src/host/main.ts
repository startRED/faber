// The engine's entry, for the desktop's utility process and for `node src/host/main.ts` alike.
import { Fail } from '../shared/failure.ts';
import { serve } from './serve.ts';

await serve({
  // The store behind the contract comes with its lane: until then this program opens no data at all.
  store: async () => {
    throw new Fail('error.host.notPorted', 'store');
  },
  claude: { definitions: () => [], shorten: async () => undefined, originalSkills: [] },
});
