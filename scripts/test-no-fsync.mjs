// Loaded before each test file by `npm test`: a flush to the disk proves nothing in a test, and on Windows it was about half
// the time of the tests that write many files (2026-12-25). `npm run test:node` and CI keep the real flush.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const handle = await fs.promises.open(process.execPath, 'r');
const prototype = Object.getPrototypeOf(handle);
await handle.close();
prototype.sync = prototype.datasync = async () => {};
fs.fsyncSync = fs.fdatasyncSync = () => {};
fs.fsync = fs.fdatasync = (fd, done) => done(null);
syncBuiltinESMExports();
