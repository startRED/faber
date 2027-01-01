// Loaded before each test file by `npm test`: a flush to the disk proves nothing in a test, and on Windows it was about half
// the time of the tests that write many files (2026-12-25). CI loads it too. The tests of `durability.mjs`, `npm run test:node` and the
// nightly run keep the real flush.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { DURABILITY } from './durability.mjs';

const file = path.relative(path.resolve(import.meta.dirname, '../..'), path.resolve(process.argv[1] ?? '')).replaceAll('\\', '/');
if (!DURABILITY.has(file) && process.env.GITHUB_EVENT_NAME !== 'schedule') {
  const handle = await fs.promises.open(process.execPath, 'r');
  const prototype = Object.getPrototypeOf(handle);
  await handle.close();
  prototype.sync = prototype.datasync = async () => {};
  fs.fsyncSync = fs.fdatasyncSync = () => {};
  fs.fsync = fs.fdatasync = (fd, done) => done(null);
  syncBuiltinESMExports();
}
