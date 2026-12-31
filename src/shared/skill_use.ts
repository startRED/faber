// Which skills a tool call opened. Claude Code calls its own `Skill` tool; every other AI, and Claude Code for a skill outside its
// list, reads the skill's file, most often several of them in one command. Working on a skill (writing it, searching in it, one in
// a project's own sources) is no use of it.
import type { ToolUse } from './model.ts';

type Call = Pick<ToolUse, 'name' | 'input' | 'ok' | 'declined'>;

/** Where installed skills live: Faber's own guides, its catalog copies, and the folders the CLIs look in. */
const OWN = /(?:guide-plugin)\/skills\b/i;
const CATALOG = /\btools\/(?:kits\/[\w*-]+|plugin)\/skills\b/i;
const PERSONAL = /(?:^|[^\w.])\.(?:claude|codex|agents|gemini|antigravity)\/(?:[^\s"'`;|]*\/)?skills\b/i;
const FILE = /\/SKILL\.md\b(?!\.)/gi;
/** The longest path looked at. */
const LONGEST = 400;
const LOOKS = /(?:^|[\s"'`;|&({])(?:cat|bat|less|more|head|tail|sed\s+-n|type|gc|get-content|\[(?:system\.)?io\.file\]::readall\w+)(?=[\s"'`(]|$)|readfile/i;
/** A statement that writes the file, or only looks for something in it, opened nothing to follow it. */
const OTHER = />\s*["']?[^\s"'>]*SKILL\.md|<<|\bset-content\b|\bout-file\b|\bsed\s+-i|^[\s"'({]*(?:rg|grep|git|diff|cp|mv|rm|wc|ls|find|select-string|get-item|copy-item)\b/i;
const WRITES = /^(?:Write|Edit|MultiEdit|NotebookEdit|fileChange|edit_file|write_file|apply_patch|Agent|Task|Helper|Conversation|Review|Browser|WebFetch|Grep|Glob)$/;
/** Faber's own guides, by folder (`src/projects/guide/skills`): they tell the two homes apart where one command names both. */
export const GUIDES: ReadonlySet<string> = new Set(['guide', 'frontend-craft', 'frontend-proof', 'media-craft', 'media-proof', 'workflow-proof', 'roblox-game-dev', 'project-notes', 'team-work', 'record-decision', 'fix-a-bug']);
const NAME = /^[a-z0-9][a-z0-9-]{1,63}$/i;

const homeOf = (path: string): string | undefined => (OWN.test(path) ? 'faber-guide:' : CATALOG.test(path) ? 'faber:' : PERSONAL.test(path) ? '' : undefined);

/** The skills a call names, in its order: `faber:x` for a Catalog copy, `faber-guide:x` for a guide of Faber's, `plugin:x` as Claude
 * Code says a plugin's, a bare folder name for one of the person's own. */
export function skillsNamed({ name, input, declined }: Omit<Call, 'ok'>): string[] {
  if (declined || input === null || input === undefined) return [];
  if (name === 'Skill') {
    const skill = (input as { skill?: unknown }).skill;
    return typeof skill === 'string' && skill !== '' ? [skill] : [];
  }
  if (WRITES.test(name)) return [];
  const { command: line, code } = input as { command?: unknown; code?: unknown };
  const typed = [input, line, code].find((value) => typeof value === 'string');
  const raw = typed ?? JSON.stringify(input);
  if (!/SKILL\.md/i.test(raw)) return [];
  const text = raw.replace(/[\\/]+/g, '/').replace(/\/["']/g, ' ');
  const command = typed !== undefined;
  if (command && !LOOKS.test(text)) return [];
  /** Whether the statement around a place reads it. A name set first and read later (`$p='…'; cat $p`) is read too. */
  const read = (at: number): boolean => {
    const start = Math.max(...['\n', ';', '|', '&&'].map((end) => text.lastIndexOf(end, at))) + 1;
    const statement = text.slice(start, at + text.slice(at).search(/[\n;|]|&&|$/));
    return !OTHER.test(statement) && (LOOKS.test(statement) || typed === code || /^[\s"'&]*(?:\$\w+|\w+)\s*=/.test(statement));
  };
  const homes = [...new Set((command ? text : '').split(/[\s"'`;|(){},]+/).map(homeOf).filter((home) => home !== undefined))];
  const found = new Set<string>();
  for (const { index } of text.matchAll(FILE)) {
    if (command && !read(index)) continue;
    const whole = text.slice(Math.max(0, index - LONGEST), index).split(/[\s"'`;|(),]/).at(-1)!;
    const cut = whole.lastIndexOf('/') + 1;
    const [path, folder] = [whole.slice(0, cut), whole.slice(cut)];
    // `foreach ($n in 'pdf','docx') { Get-Content "$n/SKILL.md" }`: the names stand in the list.
    const list = folder.startsWith('$') ? [...text.slice(0, index).matchAll(/(?:\bin|=)\s*@?\(?\s*((?:["'][\w-]+["'][\s,]*)+)/gi)].at(-1)?.[1] : folder;
    for (const one of list?.match(/[\w-]+/g) ?? []) {
      // A path that starts in a variable of the same command (`"$kit/pdf/SKILL.md"`) has the home that command names.
      const home = homeOf(path) ?? (/^(?:$|\/$|[$%])/.test(path) ? homes.find((at) => homes.length === 1 || (at === 'faber-guide:') === GUIDES.has(one)) : undefined);
      if (home !== undefined && NAME.test(one)) found.add((home === 'faber-guide:' && !GUIDES.has(one) ? 'faber:' : home) + one);
    }
  }
  return [...found];
}

/** The skills a call opened: one still at work, refused or failed opened none. */
export const skillsOpened = (tool: Call): string[] => (tool.ok === true ? skillsNamed(tool) : []);
