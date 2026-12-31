// The disk as it is. Inside Electron the usual `fs` shows an `.asar` file as a folder, so whoever copies, measures or deletes a
// tree that may hold one asks here.
import * as usual from 'node:fs';
import { createRequire } from 'node:module';

export const plainFs: typeof usual = process.versions.electron ? (createRequire(import.meta.url)('original-fs') as typeof usual) : usual;
