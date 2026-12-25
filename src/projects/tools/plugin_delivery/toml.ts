// One TOML string, in the very form the first engine's writer chose: a copy of the tools made by one Faber is read, byte for
// byte, by the other.

/** Every control character but the tab and the line break. */
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/;
const SHORT: Readonly<Record<string, string>> = { '\b': '\\b', '\t': '\\t', '\f': '\\f', '\r': '\\r', '\\': '\\\\', '\n': '\\n', '"': '\\"' };
const code = (character: string): string => SHORT[character] ?? `\\u${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`;

export function tomlString(text: string): string {
  const many = text.includes('\n');
  const [control, backslash] = [CONTROL.test(text), text.includes('\\')];
  if (!control && !many) {
    if (!backslash && !text.includes('"')) return `"${text.replaceAll('\t', '\\t')}"`;
    if (!text.includes("'")) return `'${text}'`;
  }
  // A multi-line string drops the break right after its mark.
  const start = many ? '\n' : '';
  if (!control && !backslash && !text.includes('"""')) return `"""${start}${text.replaceAll('\t', '\\t')}"""`;
  if (!control && !text.includes("'''")) return `'''${start}${text}'''`;
  if (!many) return `"${text.replace(/[\u0000-\u001f\u007f"\\]/g, code)}"`;
  // Only a third quote in a row could end it.
  return `"""${start}${text.replace(/[\u0000-\u0009\u000b-\u001f\u007f\\]/g, code).replaceAll('"""', '""\\"')}"""`;
}
