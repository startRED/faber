import type { Executor, Invocation, Output } from '../../../src/projects/project/git.ts';
import { executorOver } from '../../../src/projects/project/git.ts';
import { maintenanceCall } from '../../../src/projects/project/maintenance.ts';

/** Text is what git printed; false and null are a refusal. */
export type Says = string | Buffer | false | null;
export interface Scripted extends Executor {
  /** Every call, without the fixed `-c` options. */
  readonly calls: { readonly cwd: string; readonly args: readonly string[]; readonly whole: Invocation }[];
}
/** The arguments after the `-c` pairs every call starts with. */
export const bare = (args: readonly string[]): string[] => {
  let at = 0;
  while (args[at] === '-c') at += 2;
  return args.slice(at);
};
/** Git answered from a script: nothing is ever started. */
export const scripted = (says: (args: readonly string[], cwd: string, call: Invocation) => Says | Promise<Says>): Scripted => {
  const calls: Scripted['calls'] = [];
  const execute = async (call: Invocation): Promise<Output> => {
    const args = bare(call.args);
    calls.push({ cwd: call.cwd, args, whole: call });
    const said = await says(args, call.cwd, call);
    return typeof said === 'string' || Buffer.isBuffer(said) ? { success: true, stdout: Buffer.from(said) } : { success: false, stdout: Buffer.alloc(0) };
  };
  return { ...executorOver(execute, maintenanceCall), calls };
};
/** Works in the folder as a program would: Windows then removes what is in it but not the folder. Ends with what is returned. */
export const workIn = (folder: string): (() => void) => {
  const before = process.cwd();
  process.chdir(folder);
  return () => process.chdir(before);
};
