/** One line of what changed between two texts; a gap's text is how many equal lines it leaves out. */
export interface ChangedLine { readonly kind: '' | 'add' | 'del' | 'gap'; readonly text: string }

/** Lines kept around each change, so it reads in its place. */
const AROUND = 3;
/** shortcut: past this many comparisons the middle shows as all out and all in, upgrade when instructions grow past ~2,000 changed lines. */
const MOST = 4_000_000;

/** What leaves `before` and comes in `after`, line by line. */
export function lineDiff(before: string, after: string): ChangedLine[] {
  const a = before.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n'), b = after.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
  let start = 0, end = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const left = a.slice(start, a.length - end), right = b.slice(start, b.length - end);
  const lines: ChangedLine[] = a.slice(0, start).map((text) => ({ kind: '', text }));
  const say = (kind: ChangedLine['kind'], list: string[]) => { for (const text of list) lines.push({ kind, text }); };
  if (left.length * right.length > MOST) { say('del', left); say('add', right); }
  else {
    // The longest run of lines both hold, from the end: `same[i * width + j]` counts what is common from there on.
    const width = right.length + 1, same = new Uint32Array((left.length + 1) * width);
    for (let i = left.length - 1; i >= 0; i--) for (let j = right.length - 1; j >= 0; j--)
      same[i * width + j] = left[i] === right[j] ? same[(i + 1) * width + j + 1]! + 1 : Math.max(same[(i + 1) * width + j]!, same[i * width + j + 1]!);
    let i = 0, j = 0;
    while (i < left.length && j < right.length) {
      if (left[i] === right[j]) { say('', [left[i]!]); i++; j++; }
      else if (same[(i + 1) * width + j]! >= same[i * width + j + 1]!) say('del', [left[i++]!]);
      else say('add', [right[j++]!]);
    }
    say('del', left.slice(i)); say('add', right.slice(j));
  }
  say('', a.slice(a.length - end));
  return lines;
}

/** Only what is near a change, with a gap where lines were left out. */
export function nearChanges(lines: readonly ChangedLine[], around = AROUND): ChangedLine[] {
  const near = new Uint8Array(lines.length);
  lines.forEach((line, i) => { if (line.kind) near.fill(1, Math.max(0, i - around), i + around + 1); });
  const kept: ChangedLine[] = [];
  lines.forEach((line, i) => {
    if (near[i]) kept.push(line);
    else if (i === 0 || near[i - 1]) kept.push({ kind: 'gap', text: String((near.indexOf(1, i) < 0 ? lines.length : near.indexOf(1, i)) - i) });
  });
  return kept.some((line) => line.kind === 'add' || line.kind === 'del') ? kept : [];
}
export const countChanges = (lines: readonly ChangedLine[]) => ({ add: lines.filter((line) => line.kind === 'add').length, del: lines.filter((line) => line.kind === 'del').length });

/** One row of two texts side by side: equal lines left out, or what each side says there (nothing where it has no such line). */
export interface FacingRow { readonly gap?: number; readonly same?: boolean; readonly left?: string; readonly right?: string }

/** What changed laid side by side, and in how many places. */
export function facing(lines: readonly ChangedLine[]): { rows: FacingRow[]; places: number } {
  const rows: FacingRow[] = [];
  let places = 0;
  for (let i = 0; i < lines.length;) {
    const line = lines[i]!;
    if (line.kind === 'gap') { rows.push({ gap: Number(line.text) }); i++; continue; }
    if (!line.kind) { rows.push({ same: true, left: line.text, right: line.text }); i++; continue; }
    const left: string[] = [], right: string[] = [];
    for (; lines[i]?.kind === 'del' || lines[i]?.kind === 'add'; i++) (lines[i]!.kind === 'del' ? left : right).push(lines[i]!.text);
    places++;
    for (let at = 0; at < Math.max(left.length, right.length); at++) rows.push({ left: left[at], right: right[at] });
  }
  return { rows, places };
}
