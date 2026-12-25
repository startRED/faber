// Where this engine refuses what the Rust one let through, on purpose: the security reviews of the port found that Rust was
// too open there. The comparison allows these differences and no other, and never one that lets more through.
import { bare } from '../../../../src/store/permissions/text.ts';

export interface Compared {
  tool: string;
  input: Record<string, unknown>;
  rust: string;
  ours: string;
}
const PATHS = /path$|paths$|^(?:source|destination|target|from|to|files?|dir|directory)$/i;
/** The texts of a request, and whether each is a path by the name of its field. */
function* texts(value: unknown, isPath = false): Generator<[text: string, isPath: boolean]> {
  if (typeof value === 'string') yield [value, isPath];
  else if (Array.isArray(value)) for (const inner of value) yield* texts(inner, isPath);
  else if (typeof value === 'object' && value !== null) {
    for (const [key, inner] of Object.entries(value)) {
      yield [key, false];
      yield* texts(inner, isPath || PATHS.test(key));
    }
  }
}
const names = (text: string): string[] => text.split(/[\\/\s"'`;|&<>()=,]/).concat(text.split(/[\\/]/));

/** Each rule, by what a request must hold for it to be the reason. */
const RULES: readonly [name: string, holds: (text: string, isPath: boolean, tool: string) => boolean][] = [
  ['a name Windows reads as another', (text) => names(text).some((name) => name !== '.' && name !== '..' && bare(name) !== name)],
  ['white space around a path', (text, isPath) => isPath && text.trim() !== text],
  ['curly quotes and the mark of byte order', (text) => /[\u2018-\u201f\ufeff]/.test(text)],
  ['a network path or a device', (text) => /[\\/]{2}/.test(text)],
  ['another spelling of a drive or of the home folder', (text) => /(?:^|[^a-z])(?:[a-z]:(?![\\/])|[\\/][a-z](?:[\\/]|$)|~)/i.test(text)],
  ['the sign-in folder itself', (text, isPath) => isPath && /\.(?:codex|claude|gemini)|moved|keys/i.test(text)],
  ['other keys and the settings of git', (text, isPath) => isPath && /id_|netrc|credentials|config/i.test(text)],
];

/** The rule that refuses what Rust allowed, or null when none explains the difference. */
export function stricter({ tool, input, rust, ours }: Compared): string | null {
  if (!['data', 'refused'].includes(ours) || !(rust === 'allow' || rust === 'refused' || rust === 'noSandbox' || rust.startsWith('{'))) return null;
  const all = [...texts(input)];
  return RULES.find(([, holds]) => all.some(([text, isPath]) => holds(text, isPath, tool)))?.[0] ?? null;
}
