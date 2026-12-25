// A bounded sample of names from the Node test runner. The names describe the tests, not what their assertions prove.
import { charCount, lines as split, takeChars, trimStart } from '../../../../lib/text.ts';
import { counted, splitOnce, stripPrefix } from '../output.ts';

const FLOAT = /^[+-]?(?:(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|inf|infinity|nan)$/i;
const isFooter = (line: string): boolean => line.startsWith('ℹ tests ') || line.startsWith('# tests ');

/** The name a passing line of either Node reporter gives, when the line is one. */
function passing(line: string, spec: boolean): string | undefined {
  let name: string | undefined;
  if (spec) {
    const said = stripPrefix(trimStart(line), '✔ ');
    const at = said?.lastIndexOf(' (') ?? -1;
    if (said === undefined || at < 0) return undefined;
    const time = said.slice(at + 2);
    if (!time.endsWith('ms)') || !FLOAT.test(time.slice(0, -3))) return undefined;
    name = said.slice(0, at);
  } else {
    const parts = splitOnce(stripPrefix(trimStart(line), 'ok ') ?? '', ' - ');
    if (parts === undefined || counted(parts[0]) === undefined || parts[1].includes(' #')) return undefined;
    name = parts[1];
  }
  return name === '' || /[\p{Cc}\u2028\u2029]/u.test(name) ? undefined : name;
}

/** `3 of 4 tests passed`, with a few names when the output tells exactly which passed. Nothing for a run with a failure, one
 * whose middle was left out, or an output that is not one whole run. */
export function passingTests(text: string): string | undefined {
  if (text.includes(' bytes left out here; the log has them)')) return undefined;
  const all = split(text);
  const at = all.findIndex(isFooter);
  if (at < 0) return undefined;
  const spec = (all[at] ?? '').startsWith('ℹ');
  if (!spec && !all.some((line) => line === 'TAP version 13' || line === 'TAP version 14')) return undefined;
  const count = (offset: number, key: string): bigint | undefined => {
    const said = stripPrefix(all[at + offset] ?? '', `${spec ? 'ℹ ' : '# '}${key} `);
    return said === undefined ? undefined : counted(said);
  };
  const [total, suites, passed, failed] = [count(0, 'tests'), count(1, 'suites'), count(2, 'pass'), count(3, 'fail')];
  if (total === undefined || suites === undefined || passed === undefined || failed !== 0n || passed > total) return undefined;
  if (all.slice(at + 4).some(isFooter)) return undefined;
  const summary = `${passed} of ${total} tests passed`;
  // Both Node reporters print passing suite names alongside case names.
  if (suites > 0n) return summary;
  const names = all.slice(0, at).flatMap((line) => passing(line, spec) ?? []);
  // Console output can resemble a reporter line. Only attribute names when the complete count agrees.
  if (BigInt(names.length) !== passed || names.length === 0) return summary;
  const sample = names.slice(0, 5).map((name) => JSON.stringify(charCount(name) > 90 ? `${takeChars(name, 90)}…` : name));
  return `${summary}; reported names (sample): ${sample.join(', ')}`;
}
