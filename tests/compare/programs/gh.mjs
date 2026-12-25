// GitHub's own command line, as far as Faber asks it: one pull request, how its repository merges, and the merge. What it says is
// in `github/` of the world, which the case writes; what it was asked to merge stays there, to be compared.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const world = path.resolve(import.meta.dirname, '../..');
const at = (name) => path.join(world, 'github', name);
const args = process.argv.slice(2);
const fields = args[args.indexOf('--json') + 1]?.split(',') ?? [];
const say = (name) => {
  const held = JSON.parse(readFileSync(at(name), 'utf8'));
  console.log(JSON.stringify(Object.fromEntries(fields.map((field) => [field, held[field]]))));
};
const asked = args.slice(0, 2).join(' ');
if (asked === 'pr view') say('pull.json');
else if (asked === 'repo view') say('repository.json');
else if (asked === 'pr merge') {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(GH_|GCM_|SSH_ASKPASS|NO_COLOR|GIT_(ALLOW|CEILING|NO_LAZY|TERMINAL))/i.test(name)).sort());
  writeFileSync(at('asked.json'), `${JSON.stringify({ args, cwd: process.cwd(), env })}\n`);
  if (existsSync(at('refusal.txt'))) {
    process.stderr.write(readFileSync(at('refusal.txt'), 'utf8'));
    process.exitCode = 1;
  } else writeFileSync(at('pull.json'), JSON.stringify({ ...JSON.parse(readFileSync(at('pull.json'), 'utf8')), state: 'MERGED' }));
} else {
  process.stderr.write(`unknown command ${asked}`);
  process.exitCode = 1;
}
