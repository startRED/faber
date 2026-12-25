// Start with Windows: Faber's value in the current user's Run list, the one Faber 2.0 writes and reads ("Faber", with the
// program in quotes and `--autostart`). Never the whole machine's list, and never as an administrator.
import { execFile } from 'node:child_process';
import path from 'node:path';
import { AUTOSTART_FLAG, type AutostartKeeper } from '../host/autostart.ts';

const RUN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const NAME = 'Faber';

/** The arguments of Windows' own `reg.exe` for each step. */
export const regArgs = {
  read: ['query', RUN, '/v', NAME],
  add: (program: string) => ['add', RUN, '/v', NAME, '/t', 'REG_SZ', '/d', `"${program}" ${AUTOSTART_FLAG}`, '/f'],
  remove: ['delete', RUN, '/v', NAME, '/f'],
};

/** Runs the system's own program, never one found on the path, and answers its exit code. */
function reg(args: string[], heard: (text: string) => void = () => {}): Promise<number> {
  const program = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
  return new Promise((resolve, reject) => {
    execFile(program, args, { windowsHide: true, timeout: 10_000 }, (error, said) => {
      heard(said);
      if (error === null) resolve(0);
      else if (typeof error.code === 'number') resolve(error.code);
      else reject(error);
    });
  });
}

/** Whether the value `reg` showed starts another Faber than `program`, such as a 2.0 left in another folder. */
export function startsAnother(said: string, program: string): boolean {
  const other = /REG_SZ\s+"([^"]+\\faber\.exe)"/i.exec(said)?.[1];
  return other !== undefined && path.win32.relative(other, program) !== '';
}

/** Makes a start with Windows that names another Faber start this one: two cannot be open, and that one would always win. */
export async function adoptAutostart(program: string): Promise<void> {
  let said = '';
  await reg(regArgs.read, (text) => { said = text; });
  if (startsAnother(said, program)) await reg(regArgs.add(program));
}

export function windowsAutostart(program: string, run = reg): AutostartKeeper {
  const registered = async (): Promise<boolean> => {
    if ((await run(regArgs.read)) === 0) return true;
    // reg returns 1 for both absence and denial, with localized error text.
    let listed = '';
    const code = await run(['query', RUN], (text) => { listed = text; });
    if (code === 0 && !/^[ \t]*Faber[ \t]+REG_/im.test(listed)) return false;
    if (code === 1) {
      const parent = RUN.slice(0, RUN.lastIndexOf('\\'));
      const keys = await run(['query', parent, '/f', '*', '/k'], (text) => { listed = text; });
      if (keys === 0 && !/\\CurrentVersion\\Run\s*$/im.test(listed)) return false;
    }
    throw new Error('could not read the Run value');
  };
  return {
    registered,
    async set(on) {
      const code = await run(on ? regArgs.add(program) : regArgs.remove);
      if (on && code !== 0) throw new Error('could not write the Run value');
      if ((await registered()) !== on) throw new Error('the Run list did not change');
    },
  };
}
