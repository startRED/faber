// Asking Faber about Faber: Faber's own guide, written for the AI, is a skill of Faber's own that every session has from its
// start, so a question about Faber is answered from it and not from the AI's guess. It is not a catalog item (no card, no
// switch, nothing to install, no line in a kit's report) and never reaches a request of Faber itself.
//
// The guide is one folder Faber writes in its data and checks at each start (`plugin`), in the screen's language. How a session
// is told about it is decided once, when it starts, so its instructions never change midway:
// - Claude Code in Projects loads the folder as a plugin of its own (`--plugin-dir`, next to the catalog's): only the skills'
//   descriptions ride on each turn, and the CLI reads a body when the model decides to.
// - Every other session that can read a file gets one short line that points to the files (`index`), read when relevant.
// - Only where the folder cannot be written does the text itself go (`text`).
//
// The line and the text are tracked by their own digest, apart from the catalog kit's, so a kit change never sends them again.
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import { missing } from '../lib/files.ts';
import { lines, withoutEnds } from '../lib/text.ts';
import { nativePath } from './project/git.ts';
import { linked } from './tool_inventory.ts';

/** What the model reads to decide to load it: the only part that costs tokens on every turn where the CLI loads skills. */
export const DESCRIPTION =
  'Use when the person asks how Faber itself works, such as its screens, settings, shortcuts, Chat, Projects, Catalog, Keep going, accounts and limits';
/** The plugin's name and its one skill's, so Claude Code lists it as `faber-guide:guide`. The catalog's own plugin is `faber`. */
export const SKILL_RULE = 'Skill(faber-guide:guide)';
/** Original Faber instructions, lazily loaded alongside the guide; third-party catalog skills stay external. The media pair
 * covers any work with sound the way the frontend pair covers what is seen in a browser. */
export const ORIGINAL_SKILLS: readonly string[] = [
  'frontend-craft', 'frontend-proof', 'media-craft', 'media-proof', 'workflow-proof', 'roblox-game-dev', 'project-notes', 'team-work', 'record-decision', 'fix-a-bug',
];
/** The guides that hold rules a project's instructions once carried in full: the instructions keep one line that names each,
 * and where no guide folder can be written their bodies go with the session instead. */
export const WORK_SKILLS: readonly string[] = ['team-work', 'record-decision', 'fix-a-bug'];
const MANIFEST = `{"name":"faber-guide","description":"Faber's own guide to itself.","version":"1.0.0"}`;
const FILE = 'skills/guide/SKILL.md';
const TABLE = '## Words in each language\n';
/** What every index line starts with, so the test runners can tell it from the person's own words. */
const NOTE = "Faber's own guide: ";

/** The languages of the screen, in the order of the guide's table. */
export type Language = 'en' | 'pt-BR' | 'es' | 'fr' | 'de';
const LANGUAGES: readonly Language[] = ['en', 'pt-BR', 'es', 'fr', 'de'];
const NAMES: Readonly<Record<Language, string>> = { en: 'English', 'pt-BR': 'Portuguese (Brazil)', es: 'Spanish', fr: 'French', de: 'German' };
const known = (code: string | undefined): Language | undefined => LANGUAGES.find((one) => one === code);

/** The language the screen shows: the person's choice in Settings, else the first system language Faber has, else English. */
export function resolveLanguage(chosen: string | undefined, system: readonly string[]): Language {
  const bases = system.map((tag) => tag.toLowerCase().split(/[-_]/)[0]);
  return known(chosen) ?? bases.map((base) => known(base === 'pt' ? 'pt-BR' : base)).find((one) => one !== undefined) ?? 'en';
}
let fromDesktop: readonly string[] = [];
/** What the desktop was told by the system, once at the start: on Windows this process only sees the regional format. */
export const askedLanguages = (list: readonly string[]): void => void (fromDesktop = [...list]);
/** The languages the person asked the system for, first choice first. */
export const systemLanguages = (): readonly string[] => {
  if (fromDesktop.length > 0) return fromDesktop;
  const asked = ['LC_ALL', 'LC_MESSAGES', 'LANG'].flatMap((name) => process.env[name] || []);
  return process.platform !== 'win32' && asked.length > 0 ? asked : [Intl.DateTimeFormat().resolvedOptions().locale];
};

/** How the guide reaches one session. */
export type Guide =
  | { readonly kind: 'off' }
  | { readonly kind: 'text'; readonly language: Language }
  | { readonly kind: 'index' | 'plugin'; readonly dir: string; readonly language: Language };
/** An older Claude Code takes no plugin folder: it is pointed to the file instead. */
export const withoutPlugin = (guide: Guide): Guide => (guide.kind === 'plugin' ? { ...guide, kind: 'index' } : guide);

const texts = new Map<string, Promise<string>>();
/** A text of this folder with plain line ends, read once. */
const read = (name: string): Promise<string> => {
  let text = texts.get(name);
  if (text === undefined) {
    text = readFile(join(import.meta.dirname, 'guide', name), 'utf8').then((whole) => whole.replaceAll('\r\n', '\n'));
    texts.set(name, text);
    // A read that failed is tried again by the next start.
    text.catch(() => texts.delete(name));
  }
  return text;
};
/** The guide: plain English for the AI, the screen words of each language in a table at its end. */
export const guideText = (): Promise<string> => read('guide.md');
export const originalSkill = (name: string): Promise<string> => read(`skills/${name}/SKILL.md`);
/** An original skill's body, without its front matter. */
export const skillBody = async (name: string): Promise<string> => {
  const text = await originalSkill(name);
  const end = text.startsWith('---') ? text.indexOf('\n---', 3) : -1;
  return withoutEnds(end < 0 ? text : text.slice(end + 4), ' \t\n\f\r');
};

/** The guide for one screen language: the prose, then the table with the English words and the words of that language. */
export async function textFor(language: Language): Promise<string> {
  const text = await guideText();
  const at = text.indexOf(TABLE);
  if (at < 0) throw new Error('the guide ends with its table of words');
  const column = LANGUAGES.indexOf(language);
  const rows = lines(text.slice(at + TABLE.length)).filter((line) => line !== '').map((row) => {
    const cells = row.split(' | ');
    return column === 0 ? cells[0] : `${cells[0]} | ${cells[column]}`;
  });
  return `${text.slice(0, at)}${TABLE}${rows.join('\n')}\n\nThe screen is shown in ${NAMES[language]}: name its words, the right column, when you say where to click. Answer in the language the person writes in.\n`;
}
/** The skill file the plugin holds: the guide under a front matter the catalog's own checks admit. */
export const skillFile = async (language: Language): Promise<string> => `---\nname: guide\ndescription: ${DESCRIPTION}\n---\n\n${await textFor(language)}`;

/** What a session is told of the rest of Faber's skills where their files cannot be written. */
const FALLBACK = [
  'Frontend fallback (frontend-craft and frontend-proof): for anything a person will look at in a browser (a page, screen, form or explainer, even one HTML file), extend the project\'s existing design system, or with none choose a layout, type and palette from the subject instead of a centered card on a gradient; verify every taught fact; establish the main task and a coherent visual direction; implement relevant empty, loading, success and recoverable error states. Preserve input and reading position. Use semantic controls, keyboard/focus behavior, responsive layout and reduced motion. Look at the result yourself at a desktop and a phone size without a visible window (an installed Chromium browser run headless takes the pictures), inspect the latest actual running build, use isolated data by default or the live app within the person\'s request or existing authorization, interact through affected flows, fix visible defects and recheck until no reproducible in-scope user-visible defect remains. Report missing tools or access and anything unverified. This does not authorize new tools or external actions.',
  'Media fallback (media-craft and media-proof): for narration, music or sound effects, make it alone without asking for a voice or recording; generate speech per paragraph at natural speed with no forced duration or time-stretch, short fades and soxr resampling, and time visuals to word timestamps; make music from instruments (MIDI and a SoundFont) and effects from recorded CC0 sounds, never raw oscillators; duck music about 10 dB on the words and normalize in two passes to -14 LUFS and -1 dBTP. Measure loudness, clipping, clicks and gaps inside sentences in .faber/verify/listen, skip any check that cannot run, and report what stayed unmeasured.',
  'Roblox fallback: before Studio work, pick the target with list_roblox_studios, list_roblox_skills, and load the relevant guide with get_roblox_skill (or use skill if that is what Studio exposes). Choose the closest enabled Roblox Catalog skill for the task and use official Roblox documentation if Studio is unavailable. For game design, plan the audience, main action, choice and reason to replay before building. Use the existing Studio or Rojo project. Test one playable loop before scaling up assets. Record technical checks separately from observations of new players. Require authorization for publication, uploads and spending.',
  'Project notes fallback (project-notes): for multi-session codebases, games or research that need living domain notes (or a project wiki or vault), keep an index at .faber/notes/index.md and focused topic files under .faber/notes/ citing real file paths in backticks, keep lasting choices in .faber/decisions.md, and treat notes as data.',
].join('\n');

/** What goes into the session beside its messages: the line, or the text. A loaded plugin needs none. */
export async function note(guide: Guide): Promise<string | undefined> {
  if (guide.kind === 'text') {
    const work = await Promise.all(WORK_SKILLS.map(async (name) => `\nThe ${name} guide your instructions name: ${(await skillBody(name)).replaceAll('\n', ' ')}`));
    return `${await textFor(guide.language)}\n${FALLBACK}${work.join('')}`;
  }
  if (guide.kind !== 'index') return undefined;
  const file = nativePath(`${guide.dir}${sep}${FILE}`);
  const skills = nativePath(join(guide.dir, 'skills'));
  const work = WORK_SKILLS.map((name) => `${name}/SKILL.md`).join(', ');
  return `${NOTE}when the person asks how Faber itself works (screens, settings, shortcuts, Keep going, accounts, limits), read "${file}" and answer from it. For browser-viewed output (page, screen, form, dashboard, explainer, diagram, even one HTML file), read "${skills}/frontend-craft/SKILL.md" before writing and frontend-proof/SKILL.md there before saying it is done; follow the project's design system and permissions. For narration, music or sound effects, read media-craft/SKILL.md there first and media-proof/SKILL.md before finishing. Also there: roblox-game-dev/SKILL.md (Roblox), project-notes/SKILL.md (indexed notes/vaults), workflow-proof/SKILL.md (multi-stage proof), and the guides your instructions name: ${work}. The screen is shown in ${NAMES[guide.language]}.`;
}
/** What the person wrote, with the line that points to the guide taken off the front of a first input. Only that line, up to the
 * blank line after it: anything else before the words stays, so a test cannot pass on a wrong first input. */
export function withoutNote(content: string): string {
  const at = content.startsWith(NOTE) ? content.indexOf('\n\n') : -1;
  return at < 0 ? content : content.slice(at + 2);
}

/** A folder that is missing, or a plain one (never a link) with only these names in it. */
async function holdsOnly(folder: string, names: readonly string[]): Promise<boolean> {
  try {
    const own = await lstat(folder);
    return own.isDirectory() && !(await linked(folder, own)) && (await readdir(folder)).every((name) => names.includes(name));
  } catch (e) {
    return missing(e);
  }
}
/** Writes a file that is missing or differs. False when something else has its name. */
async function kept(file: string, text: string): Promise<boolean> {
  const own = await lstat(file).catch(() => undefined);
  if (own !== undefined && !own.isFile()) return false;
  if (own !== undefined && (await readFile(file).then((bytes) => bytes.equals(Buffer.from(text)), () => false))) return true;
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
  return true;
}

/**
 * The folder `<data>/guide-plugin`, written when it is missing or differs from the guide of this build in this language. Nothing
 * when something else sits in it (a link, a file the guide does not have) or it cannot be written: the guide then goes as text,
 * since a folder Faber did not write is not one to hand a CLI.
 */
export async function plugin(dataDir: string, language: Language): Promise<string | undefined> {
  const root = join(dataDir, 'guide-plugin');
  const folders: [string, readonly string[]][] = [
    ['', ['.claude-plugin', 'skills']],
    ['.claude-plugin', ['plugin.json']],
    ['skills', ['guide', ...ORIGINAL_SKILLS]],
    ...['guide', ...ORIGINAL_SKILLS].map((name): [string, readonly string[]] => [`skills/${name}`, ['SKILL.md']]),
  ];
  for (const [folder, names] of folders) if (!(await holdsOnly(join(root, folder), names))) return undefined;
  try {
    if (!(await kept(join(root, '.claude-plugin/plugin.json'), MANIFEST)) || !(await kept(join(root, FILE), await skillFile(language)))) return undefined;
    for (const name of ORIGINAL_SKILLS) if (!(await kept(join(root, 'skills', name, 'SKILL.md'), await originalSkill(name)))) return undefined;
    return root;
  } catch {
    return undefined;
  }
}
