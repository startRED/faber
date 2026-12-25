// The engine's entry, for the desktop's utility process and for `node src/host/main.ts` alike.
import './heap.ts';

// Loaded after it, whatever the order the package joins the scripts in.
const [{ serve }, { definitions }] = await Promise.all([import('./serve.ts'), import('./tools.ts')]);

await serve({ claude: { definitions } });
