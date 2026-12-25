// Ported from testkit/src/screen/projects.rs: the real git, as Faber starts it, over a repository whose own settings name
// programs. No window: the throwaway repository is in the run's own folder, and nothing of the person's git reaches it.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gitService } from '../../../src/host/git.ts';
import { invocation } from '../../../src/projects/project/git.ts';
import { ensure, type Scenario } from '../driver/helpers.ts';

export const scenarios: Scenario[] = [
  {
    name: 'projects git: the filters a repository configures never run through the git executor',
    async run(ctx) {
      const repo = path.join(ctx.sandbox.data, 'repo');
      mkdirSync(repo, { recursive: true });
      // Its home is the repository's folder, so no setting or attribute of the person's applies.
      const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: repo, XDG_CONFIG_HOME: repo, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: 'NUL' };
      const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, env, windowsHide: true });
      const put = (name: string, words: string) => writeFileSync(path.join(repo, name), words);
      git('init', '--initial-branch=owner');
      put('a.txt', 'base');
      put('b.txt', 'base');
      put('.gitattributes', 'a.txt filter=trap\nb.txt filter=include\n');
      // A required filter that fails when it runs: the repository's own settings and a file they include both name one.
      for (const part of ['clean', 'smudge', 'process']) git('config', `filter.trap.${part}`, 'exit 99');
      git('config', 'filter.trap.required', 'true');
      put('.git/extra-config', '[filter "include"]\n process = exit 99\n clean = exit 99\n smudge = exit 99\n required = true\n');
      git('config', 'include.path', 'extra-config');
      const staged = await gitService({ env }).execute(invocation(repo, ['add', '--', 'a.txt', 'b.txt']));
      ensure(staged.success, "a repository's filter ran through the git executor");
    },
  },
];
