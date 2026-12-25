// The front matter of a `SKILL.md`: what it says of itself, and whether it is the simple form Faber admits. The CLIs read the
// same block with readers of their own, so whatever another reader could take differently is refused here.
import { byteLength, equalsIgnoringAsciiCase, lines, trim, trimEnd, trimStart, words } from '../../lib/text.ts';

/** Without the characters of `drop` it ends with. A loop: a pattern such as `/ +$/` tries every run in the middle of the text
 * again, which takes quadratic time, and this text comes from outside. */
export function withoutLast(text: string, drop: string): string {
  let end = text.length;
  while (end > 0 && drop.includes(text[end - 1]!)) end--;
  return text.slice(0, end);
}
const START_SPACE = (line: string): boolean => line !== '' && trimStart(line) !== line;
const BLOCK = new Set(['>', '>-', '>+', '|', '|-', '|+']);
const VALUE_BYTES = 4096;

const unquoted = (value: string): string => {
  if (value.length < 2) return value;
  const inner = value.slice(1, -1);
  if (value.startsWith("'") && value.endsWith("'")) return inner.replaceAll("''", "'");
  if (!value.startsWith('"') || !value.endsWith('"')) return value;
  try {
    const read: unknown = JSON.parse(value);
    return typeof read === 'string' && read.isWellFormed() ? read : inner;
  } catch {
    return inner;
  }
};

/** One key's text as a single line, whatever form it was written in; nothing when it is missing, empty or too long. */
export function frontValue(body: string, key: string): string | undefined {
  const [first, ...rest] = lines(body.replace(/^\ufeff+/, ''));
  if (first === undefined || trim(first) !== '---') return undefined;
  let value: string | undefined;
  for (const line of rest) {
    if (trim(line) === '---') break;
    if (value !== undefined) {
      if (line !== '' && !START_SPACE(line)) break;
      value += ` ${trim(line)}`;
    } else {
      const at = line.indexOf(':');
      if (at < 0 || START_SPACE(line) || !equalsIgnoringAsciiCase(withoutLast(trim(line.slice(0, at)).replace(/^['"]+/, ''), `'"`), key)) continue;
      const text = trim(line.slice(at + 1));
      value = BLOCK.has(text) ? '' : text;
    }
    if (byteLength(value) > VALUE_BYTES) return undefined;
  }
  return value === undefined ? undefined : words(unquoted(trim(value))).join(' ') || undefined;
}

/** Every line break a YAML reader honours (`\n`, `\r\n` and a bare `\r`) as `\n`, so a check sees the lines the CLI will. */
export const yamlNewlines = (text: string): string => text.replace(/\r\n?/g, '\n');

/** What follows the opening line of a front matter, as Claude Code's reader (`^---\s*\n`) opens it: after a byte order mark, a
 * first line of `---` and any white space. Faber opens on every text that reader opens on. */
export function frontMatter(text: string): string | undefined {
  const body = yamlNewlines(text.replace(/^\ufeff+/, ''));
  const at = body.indexOf('\n');
  return at >= 0 && /^---[\s\u0085]*$/.test(body.slice(0, at)) ? body.slice(at + 1) : undefined;
}

/** Whether a line closes the block as Claude Code's reader does (`^---[ \t]*$`). Throws for a line another reader could close or
 * split at: a control character other than a tab, a line separator, or white space and `---`. */
export function frontLine(line: string): boolean {
  if (/(?!\t)[\p{Cc}\u2028\u2029]/u.test(line)) throw new Error('has front matter with a control or line separator character');
  if (/^---[ \t]*$/.test(line)) return true;
  if (trimStart(line).startsWith('---')) throw new Error('has a front matter line that only looks like its end');
  return false;
}

/** The keys a skill may set. Each only describes the skill or limits how it starts; `allowed-tools`, `hooks`, `model`,
 * `context`, `agent`, `shell` and every other key that changes what the agent may do are absent. */
const SKILL_KEYS = new Set(['name', 'description', 'license', 'metadata', 'version', 'compatibility', 'disable-model-invocation', 'argument-hint']);
/** What an indented line below a key may be: nothing, any text of a block, a plain description that goes on, or a map. */
type Below = 'nothing' | 'block' | 'plain' | 'map';

const refuse = (why: string): never => {
  throw new Error(why);
};
/** An indented line below `below`; answers the block's indentation. */
function indented(line: string, below: Below, floor: number | undefined): number {
  const text = line.replace(/^ +/, '');
  const indent = line.length - text.length;
  if (text.startsWith('\t') || below === 'nothing' || (floor !== undefined && indent < floor)) refuse('has front matter below a value that is not the simple form');
  if (below === 'plain' && (text.includes(': ') || text.endsWith(':') || text.includes(' #') || text.startsWith('#'))) refuse('has a description line that is not the simple form');
  return floor ?? indent;
}
/** A line `key: value`; answers what may stand below it. */
function keyLine(line: string, keys: Set<string>): Below {
  const at = line.indexOf(':');
  if (at < 0) refuse('has a front matter line that is not `key: value`');
  const raw = withoutLast(line.slice(0, at), ' \t');
  const rest = line.slice(at + 1);
  const key = /^(["'])(.*)\1$/s.exec(raw)?.[2] ?? raw;
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(key) || (rest !== '' && !/^[ \t]/.test(rest))) refuse('has a front matter key that is not the simple form');
  if (!SKILL_KEYS.has(key)) refuse(`sets ${key}, which would widen what the agent may do`);
  if (keys.has(key)) refuse(`sets ${key} twice`);
  keys.add(key);
  const value = trim(rest);
  const block = key === 'description' && BLOCK.has(value);
  const quoted = /^["']/.test(value);
  if (!block && /^[{[!&*|>%@`?#]/.test(value)) refuse(`has a ${key} value that is not a plain or quoted text`);
  if (quoted && !(value.length > 1 && value.endsWith(value[0]!))) refuse(`has a ${key} value that goes on over several lines`);
  if (key === 'description') return block ? 'block' : quoted ? 'nothing' : 'plain';
  return key === 'metadata' && value === '' ? 'map' : 'nothing';
}

/**
 * Throws, saying why, unless the front matter is the simple form and says nothing that widens what the agent may do. An
 * allowlist, so a YAML shape this does not read is refused rather than missed: unindented `key: value` lines whose key is
 * listed, each once; a plain or closed quoted value; a `description` block or continuation; and a `metadata:` map. The body is
 * not checked: shipped skills quote shell lines in their documentation.
 */
export function standaloneSkill(skill: string): void {
  const front = frontMatter(skill);
  if (front === undefined) return;
  const keys = new Set<string>();
  let below: Below = 'nothing';
  let floor: number | undefined;
  for (const line of lines(front)) {
    if (frontLine(line)) return;
    if (trimEnd(line) === '' || line.startsWith('#')) continue;
    if (line.startsWith(' ')) {
      floor = indented(line, below, floor);
    } else {
      below = keyLine(line, keys);
      floor = undefined;
    }
  }
  refuse('has front matter that never closes');
}
