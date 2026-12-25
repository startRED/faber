// The engine's entry, for the desktop's utility process and for `node src/host/main.ts` alike.
import { serve } from './serve.ts';
import { definitions } from './tools.ts';

await serve({ claude: { definitions, shorten: async () => undefined } });
