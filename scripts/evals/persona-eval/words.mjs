// The words each CLI gets from Faber for a new conversation, as its drivers build them now:
// `{version, claude, codex, languages: {"<code>": {claude, codex}}, lead}`. The top level is Chat on a screen that follows
// the system; `languages` has one entry per language chosen for the screen. `lead` is what a project's own lead gets (task
// 454): `{claude, codex, agy, index, guides: {"<name>": "<SKILL.md>"}}`, where `index` is the line that points Codex and
// Antigravity to the guide folder, with `@GUIDE@` standing for that folder; its `views` are the drawing tools and their guide.
//
//   node scripts/evals/persona-eval/words.mjs > scripts/evals/persona-eval/persona-v<version>.json   (freezes them for a later comparison)
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { firstTurnText } from '../../../src/drivers/agy/first_turn.ts';
import { claudeArgs } from '../../../src/drivers/claude/args.ts';
import { NO_TOOLS } from '../../../src/drivers/claude/launch.ts';
import { developerWords } from '../../../src/drivers/codex/params.ts';
import { VERSION, WORDS } from '../../../src/drivers/persona.ts';
import { GUIDE, mcpTools } from '../../../src/drivers/show_view.ts';
import * as persona from '../../../src/drivers/persona.ts';
import { note, ORIGINAL_SKILLS, originalSkill, skillFile } from '../../../src/projects/guide.ts';

const LANGUAGES = ['en', 'pt-BR', 'es', 'fr', 'de'];
/** Only the words of a start are read here, so the rules of its settings are left empty. */
const WORLD = {
  env: () => undefined, windows: process.platform === 'win32', words: WORDS, dataRoots: [], originalSkills: ORIGINAL_SKILLS, defaultModel: 'any',
  paths: { relocatedCredentials: () => [], relocatedSignIns: () => [], claudeRulePath: (path) => path, storeEditRules: () => [], childEnv: () => ({}) },
};
const CHAT = {
  permissions: 'ask', tuning: {}, helper: 'off', temporary: false, userHooks: false, browse: false, conversations: false, leads: false,
  verify: false, progress: false, faber: false,
};
/** The team, helper, offer and closing-box rules, with no verify tool: the evaluation runs the CLIs without Faber's tools. */
const LEAD = { ...CHAT, helper: 'offers', conversations: true, leads: true, progress: true };

function wordsOf(area, start) {
  const args = claudeArgs({ ...start, area, flags: {}, tools: NO_TOOLS }, WORLD);
  return { claude: args[args.indexOf('--append-system-prompt') + 1], codex: developerWords(area, { ...start, cwd: '.' }, WORDS) };
}

async function lead() {
  const tools = { helper: true, progress: true, conversation: true };
  const whole = firstTurnText({ persona: WORDS.personaWith({ tuning: {} }, false), server: 'faber', tools, leads: true, resumed: false }, persona, '');
  const index = await note({ kind: 'index', dir: '@GUIDE@', language: 'en' });
  // The guide to Faber itself sits in the same folder, so the folder of the evaluation matches what a session is handed.
  const guides = await Promise.all(ORIGINAL_SKILLS.map(async (name) => [name, await originalSkill(name)]));
  return {
    ...wordsOf('project', LEAD), agy: whole.slice(0, whole.lastIndexOf('\n\nUser request:\n')), index,
    guides: { ...Object.fromEntries(guides), guide: await skillFile('en') },
    views: { tools: mcpTools(), guide: GUIDE },
  };
}

export async function currentWords() {
  const languages = LANGUAGES.map((language) => [language, wordsOf('chat', { ...CHAT, tuning: { language } })]);
  return { ...wordsOf('chat', CHAT), version: VERSION, languages: Object.fromEntries(languages), lead: await lead() };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(JSON.stringify(await currentWords()));
