// One run of the command line, from its arguments to its exit code. main.ts gives it the real streams.
import type { Clock } from '../lib/clock.ts';
import { parseArgs } from './args.ts';
import { type Io, output, Stop, usage } from './out.ts';
import { runVerb } from './verbs.ts';

export const run = async (raw: readonly string[], io: Io, clock?: Clock): Promise<number> => {
  const end = raw.indexOf('--');
  // Read before the rest, so a wrong flag is still told in the mode that was asked for.
  const flags = end < 0 ? raw : raw.slice(0, end);
  const out = output(io, !flags.includes('--human') && (flags.includes('--json') || !io.terminal));
  try {
    const args = parseArgs(raw);
    if (!args) throw usage();
    if (args.words[0] === 'mcp' && !args.on('help')) {
      if (args.words.length !== 1 || !args.only([])) throw usage();
      return await (await import('./mcp.ts')).serveMcp(args, io);
    }
    return await runVerb(args, io, out, clock);
  } catch (e) {
    if (e instanceof Stop) return out.stopped(e);
    throw e;
  }
};
