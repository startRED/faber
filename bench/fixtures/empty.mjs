// A new project's folder, with nothing in it.
import { mkdirSync } from 'node:fs';

mkdirSync(process.argv[2], { recursive: true });
