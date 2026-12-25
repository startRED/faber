// The entries that read text somebody else wrote (a project's file, a CLI, a page, a pasted message), each given a long run of
// one character in the middle of a word or a line. `slow_patterns.test.ts` looks at the patterns; this one at the whole way.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { clean as cleanNote } from '../../src/desktop/update/notes.ts';
import { flagsFromHelp } from '../../src/drivers/claude/launch.ts';
import { briefFiles } from '../../src/drivers/helper.ts';
import { cleanMessage } from '../../src/engine/commit.ts';
import { clean as cleanCrash } from '../../src/projects/crash.ts';
import { literal, parse } from '../../src/projects/fileview.ts';
import { rank } from '../../src/projects/mention.ts';
import { plainWord } from '../../src/projects/open_search.ts';
import { text as instructions, textForCodex } from '../../src/projects/project_instructions.ts';
import { summary } from '../../src/projects/project/proof/output/runs.ts';
import { look } from '../../src/projects/project_skills/found.ts';
import { biggerCard } from '../../src/projects/toolbox/bigger.ts';
import { linkTarget } from '../../src/store/export/links.ts';
import { messageMarkdown } from '../../src/store/export/message.ts';
import { fileName, type Paths } from '../../src/store/export/paths.ts';
import { outward, refusedText } from '../../src/store/lessons/refuse.ts';
import { normal } from '../../src/store/project_memory/folder.ts';
import { facts } from '../../src/store/project_rules.ts';
import { longestHold } from './projects/support/hold.ts';
import { temporaryFolder } from './temp.ts';

const LENGTH = 60_000;
const RUNS = [' ', '\t', '\n', '\r', '.', ',', '/', '\\', "'", '"', '`', '[', ']', ')', '*', '-', '0', '\u00a0'];
const redacting = { redact: (text: string) => text } as Paths;
/** A project whose one file holds the run. */
const inProject = (name: string, body: (run: string) => string, read: (folder: string) => Promise<unknown>) => async (run: string): Promise<void> => {
  const folder = temporaryFolder('long-runs');
  mkdirSync(dirname(join(folder, name)), { recursive: true });
  writeFileSync(join(folder, name), body(run));
  await read(folder);
};

const ENTRIES: Readonly<Record<string, (run: string) => unknown>> = {
  'CLAUDE.md': inProject('CLAUDE.md', (run) => `see @docs${run}y and more`, (folder) => instructions(folder)),
  'AGENTS.md': inProject('AGENTS.md', (run) => `see @docs${run}y and more`, (folder) => textForCodex(folder)),
  'a skill, its key': inProject('.agents/skills/a/SKILL.md', (run) => `---\nname: a\nx${run}y: b\n---\nBody`, (folder) => look(folder, {})),
  'a skill, its value': inProject('.agents/skills/a/SKILL.md', (run) => `---\nname: a\ndescription: x${run}y\n---\nBody`, (folder) => look(folder, {})),
  'a workflow': inProject('.github/workflows/ci.yml', (run) => `jobs:\n  a:\n    steps:\n      - run: |\n          npm test${run}y\n`, facts),
  'a search word': plainWord,
  'a file named in a reply': (run) => [parse(temporaryFolder('long-runs'), run), literal(temporaryFolder('long-runs'), run)],
  'a mention': (run) => rank([run, 'src/a.ts'], run).next(),
  'an offer': (run) => biggerCard({ question: run, asked: run, bigger: run }),
  'a brief': briefFiles,
  "a CLI's help": (run) => flagsFromHelp(`  -a${run}y, --fork-session\n  ${run}--model`),
  'a commit message': cleanMessage,
  'a crash': (run) => cleanCrash(run, 'C:\\Users\\someone', 500),
  'an updater line': cleanNote,
  'the output of a test run': (run) => summary('npx vitest run', `${run}\n ${run}| 1\n FAIL ${run}`, 1, 'C:/project', 'log'),
  'an exported message': (run) => messageMarkdown(`a [link](x) ${run}`, redacting),
  'an exported link': (run) => [linkTarget(run, redacting), fileName(run)],
  'a lesson': (run) => [refusedText(run), outward(run)],
  'a memory path': normal,
};

for (const [name, entry] of Object.entries(ENTRIES)) {
  test(`a long run does not hold the engine: ${name}`, async () => {
    for (const one of RUNS) {
      const hold = await longestHold(async () => {
        try {
          await entry(`x${one.repeat(LENGTH)}y`);
        } catch {
          // Refusing it is an answer too.
        }
      });
      assert.ok(hold < 500, `${JSON.stringify(one)}: ${hold} ms`);
    }
  });
}
