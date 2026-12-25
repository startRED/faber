// The command line of the install proof: says how it was started, and stays while asked to, like a tool server does.
import { readFileSync } from 'node:fs';

delete process.env.ELECTRON_RUN_AS_NODE;
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
process.stdout.write(`${JSON.stringify({ version, args: process.argv.slice(2) })}\n`);
if (process.argv[2] === 'wait') process.stdin.resume();
process.exitCode = process.argv[2] === 'fail' ? 7 : 0;
