// Loaded ahead of the engine by break.mjs (`node --import`): one file operation fails as on a full disk, or the whole process
// ends in the middle of it, as when the power goes. `<world>/fake/fault.json` says which, read again at every write:
//
//   {"at": "<a pattern of the path>", "how": "full" | "half" | "beforeMove" | "afterMove", "skip": 2, "times": 1}
//
// full        nothing more fits: half of the bytes are written, then ENOSPC
// half        half of the bytes are written, then the process is gone
// beforeMove  the new file is whole beside the old one, then the process is gone
// afterMove   the new file took the old one's place, then the process is gone
//
// Every operation it hits is a line of `<world>/fake/hits.txt`.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';

const fake = path.join(process.env.FABER_DATA_DIR ?? '.', '..', 'fake');
// The CLIs of the case inherit the variable that loads this.
const engine = !/fake-cli\.mjs$/.test(process.argv[1] ?? '');

const own = { read: fs.readFileSync, append: fs.appendFileSync, exists: fs.existsSync, write: fs.writeFileSync };
/** Hits so far are counted on the disk, as the threads of one engine count together. */
const seen = () => (own.exists(path.join(fake, 'seen.txt')) ? own.read(path.join(fake, 'seen.txt'), 'utf8').length : 0);

function hit(name, hows) {
  let fault;
  try { fault = JSON.parse(own.read(path.join(fake, 'fault.json'), 'utf8')); } catch { return undefined; }
  const place = String(name).replaceAll('\\', '/');
  if (!hows.includes(fault.how) || !new RegExp(fault.at).test(place)) return undefined;
  const before = seen();
  own.append(path.join(fake, 'seen.txt'), '.');
  if (before < (fault.skip ?? 0) || before >= (fault.skip ?? 0) + (fault.times ?? Infinity)) return undefined;
  own.append(path.join(fake, 'hits.txt'), `${fault.how} ${place}\n`);
  return fault.how;
}
const gone = () => process.kill(process.pid, 'SIGKILL');
const full = (name) => Object.assign(new Error(`ENOSPC: no space left on device, write '${name}'`), { code: 'ENOSPC', errno: -4055, syscall: 'write', path: String(name) });
const halfOf = (data) => (typeof data === 'string' ? data.slice(0, data.length >> 1) : data.subarray(0, data.length >> 1));
const writes = (flags) => (typeof flags === 'string' ? /[wa+]/.test(flags) : typeof flags === 'number' && (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR)) !== 0);

if (engine) {
  const { promises } = fs;
  const { open, rename, writeFile, appendFile } = promises;
  promises.open = async (name, flags, mode) => {
    const handle = await open(name, flags, mode);
    if (!writes(flags)) return handle;
    for (const how of ['writeFile', 'write', 'appendFile']) {
      const real = handle[how].bind(handle);
      handle[how] = async (data, ...rest) => {
        const fault = hit(name, ['full', 'half']);
        if (!fault) return real(data, ...rest);
        await real(halfOf(data));
        if (fault === 'half') gone();
        throw full(name);
      };
    }
    return handle;
  };
  const whole = (real) => async (name, data, options) => {
    const fault = typeof data === 'string' || ArrayBuffer.isView(data) ? hit(name, ['full', 'half']) : undefined;
    if (!fault) return real(name, data, options);
    await real(name, halfOf(data), options);
    if (fault === 'half') gone();
    throw full(name);
  };
  promises.writeFile = whole(writeFile);
  promises.appendFile = whole(appendFile);
  promises.rename = async (from, to) => {
    if (hit(to, ['beforeMove'])) gone();
    await rename(from, to);
    if (hit(to, ['afterMove'])) gone();
  };
  const sync = (real) => (name, data, options) => {
    const fault = typeof name !== 'number' && (typeof data === 'string' || ArrayBuffer.isView(data)) ? hit(name, ['full', 'half']) : undefined;
    if (!fault) return real(name, data, options);
    real(name, halfOf(data), options);
    if (fault === 'half') gone();
    throw full(name);
  };
  fs.writeFileSync = sync(fs.writeFileSync);
  fs.appendFileSync = sync(fs.appendFileSync);
  syncBuiltinESMExports();
}
