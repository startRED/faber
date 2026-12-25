// The UX sentinel's judgement: numbers in, findings out (testkit/src/sentinel.rs, where each rule has its unit test). The
// probe (`probe.js`) and the scenarios only measure; every rule lives here.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Ctx, root } from './app.ts';
import { ensure } from './helpers.ts';

const HIGH = new Set(['T1', 'M6', 'CLOCK', 'M1', 'I1', 'I2', 'I3', 'I4', 'I5', 'L4', 'V1', 'V2', 'V3']);

export type Finding = { kind: string; screen: string; surface: string; element: string; config: string; metric: string };
export const finding = (kind: string, screen: string, surface: string, element: string, config: string, metric: string): Finding =>
  ({ kind, screen, surface, element, config, metric });

/** The same bug in 30 configurations is one finding, so the configuration is left out. */
const fingerprint = (f: Finding) => createHash('sha256').update(`${f.kind}|${f.screen}|${f.surface}|${f.element}`).digest('hex').slice(0, 16);

/** Writes the findings of a scenario down and fails on any new critical or high one (the others become tasks). */
export function gate(ctx: Ctx, name: string, findings: Finding[]): void {
  const known = new Set((JSON.parse(readFileSync(path.join(root, 'tests/ux/baseline.json'), 'utf8')) as { known?: Array<{ fingerprint: string }> }).known?.map((k) => k.fingerprint));
  mkdirSync(ctx.shots, { recursive: true });
  writeFileSync(path.join(ctx.shots, `ux-${name}.json`), JSON.stringify(findings.map((f) => ({ ...f, fingerprint: fingerprint(f) })), null, 2));
  const blocking = findings.filter((f) => HIGH.has(f.kind) && !known.has(fingerprint(f)));
  ctx.notes.push(`${findings.length} findings, ${blocking.length} blocking`);
  ensure(blocking.length === 0, `new findings that block:\n  ${blocking.map((f) => `${f.kind} ${f.screen} ${f.surface} ${f.element}: ${f.metric} [${f.config}] fingerprint ${fingerprint(f)}`).join('\n  ')}`);
}

/** Whether the hidden window gives real frames: at least 45 in the second a 1 s transition takes, a median interval under
 * 20 ms and the `transitionend`. Anything else and motion results would mean nothing. */
export function clockProblem(frames: number[], ended: boolean): string | undefined {
  const gaps = frames.slice(1).map((f, i) => f - frames[i]!).sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)] ?? Number.POSITIVE_INFINITY;
  if (frames.length < 45) return `${frames.length} frames in a 1 s transition, at least 45 wanted`;
  if (median >= 20) return `median frame interval ${median.toFixed(1)} ms, under 20 wanted`;
  return ended ? undefined : 'the transition never ended';
}

/** One frame of a surface: `[time, present, x, y, width, height, opacity]`, all effective (parents counted). */
export type Sample = number[];
export type Trace = {
  elapsed?: number; settled?: boolean; animations?: Anim[]; samples: Record<string, Sample[]>; holding?: string[]; elsewhere?: string[];
  longTasks?: { at: number; ms: number }[]; longTasksSupported?: boolean; milestones?: Record<string, number>;
};

/** A good calibration clock cannot excuse an empty, stalled or cut-short interaction trace. */
export function coverageProblem(out: Trace | null, names: string[]): string | undefined {
  const elapsed = out?.elapsed;
  if (!out || typeof elapsed !== 'number' || !(elapsed >= 350)) return 'the trace has no complete elapsed time';
  if (!Array.isArray(out.animations)) return 'the probe did not return its animation trace';
  if (!names.length || out.settled !== true) {
    const held = out.holding?.length ? ` (still running: ${out.holding.join(', ')})` : '';
    return `the interaction never settled, or no surfaces were requested${held}`;
  }
  for (const name of names) {
    const rows = out.samples[name];
    if (!rows || rows.length < 3) return `${name}: fewer than three samples`;
    if (rows.some((r) => r.length !== 7 || r.some((v) => !Number.isFinite(v)))) return `${name}: malformed samples`;
    if (!rows.some((r) => r[1] === 1 && r[6]! > 0)) return `${name}: the requested surface was never visible`;
    const times = rows.map((r) => r[0]!);
    if (times[0] !== 0 || times.slice(1).some((t, i) => t <= times[i]! || t - times[i]! > 100)) return `${name}: missing start, nonmonotonic clock or a frame gap over 100 ms`;
    if (elapsed + 1 < times.at(-1)! || elapsed - times.at(-1)! > 100) return `${name}: the trace does not reach the end of the interaction`;
  }
  return undefined;
}

export type Motion = { kind: 'still' } | { kind: 'smooth'; frames: number } | { kind: 'teleport'; metric: string };

/** M1. A visible change (a move or a resize of 8 px or more, or an opacity change of 0.5 or more) with no frame in
 * between. An absent surface counts as invisible, in the place where it shows up. */
export function teleport(rows: Sample[]): Motion {
  const anchor = rows.find((s) => s[1]! > 0.5) ?? rows[0];
  const all = rows.map((s) => {
    const present = s[1]! > 0.5;
    const held = present ? s : (anchor ?? s);
    return [held[2]!, held[3]!, held[4]!, held[5]!, present ? s[6]! : 0];
  });
  const [first, last] = [all[0], all.at(-1)];
  if (!first || !last) return { kind: 'still' };
  const moved = Math.max(...[0, 1, 2, 3].map((i) => Math.abs(first[i]! - last[i]!)));
  const faded = Math.abs(first[4]! - last[4]!);
  if (moved < 8 && faded < 0.5) return { kind: 'still' };
  const differs = (a: number[], b: number[]) => [0, 1, 2, 3].some((i) => Math.abs(a[i]! - b[i]!) > 1) || Math.abs(a[4]! - b[4]!) > 0.05;
  const between = all.filter((s) => differs(s, first) && differs(s, last)).length;
  return between === 0 ? { kind: 'teleport', metric: `moved ${moved.toFixed(0)} px, faded ${faded.toFixed(2)}, 0 frames in between of ${all.length}` } : { kind: 'smooth', frames: between };
}

/** An animation that started during the interaction: what it touches and how long it takes (delay included). */
export type Anim = { target: string; props: string[]; ms: number; infinite: boolean };

/** M6. With reduced motion only opacity may change, and in 120 ms or less. With none, nothing may run at all. */
export function reducedProblems(level: string, found: Anim[]): string[] {
  return found.flatMap((a) => {
    const moves = a.props.filter((p) => p !== 'opacity');
    if (level === 'none') return [`${a.target} runs under motion none (${a.props.join(', ')})`];
    if (moves.length) return [`${a.target} animates ${moves.join(', ')} under reduced motion`];
    return a.ms > 120 ? [`${a.target} takes ${a.ms.toFixed(0)} ms under reduced motion, 120 wanted`] : [];
  });
}

/** The composer's field after typing this many lines. */
export type Typed = { lines: number; height: number; scrollHeight: number; barGap: number; caretVisible: boolean };

/** I1 (grows), I2 (caps and scrolls), I4 (controls anchored). `line` is the line height, `stage` the height of the stage
 * the composer sits in; the cap must be 30% to 40% of it. */
export function composerProblems(rows: Typed[], line: number, stage: number): Array<[kind: string, metric: string]> {
  const out: Array<[string, string]> = [];
  const last = rows.at(-1);
  if (!last) return [['I1', 'no rows']];
  const cap = last.height;
  const two = rows.find((r) => r.lines === 2);
  if (two) {
    const one = rows.find((r) => r.lines === 1);
    if (one && two.height < one.height - 0.5) out.push(['I1', `the field shrinks from ${one.height.toFixed(0)} to ${two.height.toFixed(0)} px at the second line`]);
    for (const r of rows.filter((r) => r.lines > 2)) {
      const want = two.height + (r.lines - 2) * line;
      if (want < 0.3 * stage && Math.abs(r.height - want) > 3) out.push(['I1', `${r.lines} lines make the field ${r.height.toFixed(0)} px, ${want.toFixed(0)} px wanted`]);
    }
  }
  const share = cap / stage;
  if (share < 0.299 || share > 0.401) out.push(['I2', `the field stops at ${cap.toFixed(0)} px, ${(share * 100).toFixed(0)}% of the ${stage.toFixed(0)} px stage, 30% to 40% wanted`]);
  if (last.scrollHeight <= last.height + 1) out.push(['I2', `${last.lines} lines do not scroll inside the field (content ${last.scrollHeight.toFixed(0)} px, field ${last.height.toFixed(0)} px)`]);
  if (rows.some((r) => !r.caretVisible)) out.push(['I2', 'the caret leaves the visible part of the field']);
  const firstGap = rows[0]!.barGap;
  const moved = rows.find((r) => Math.abs(r.barGap - firstGap) > 1);
  if (moved) out.push(['I4', `the send button moved ${(moved.barGap - firstGap).toFixed(0)} px from the composer's bottom edge at ${moved.lines} lines`]);
  return out;
}

/** I3. After a send the field is back to one line. */
export const shrinkProblem = (after: number, min: number) => (after > min + 1 ? `${after.toFixed(0)} px after sending, back to ${min.toFixed(0)} px wanted` : undefined);
/** I5. A thread that was at its end stays there when the composer grows. */
export const keptProblem = (fromEnd: number) => (fromEnd > 1 ? `the thread is ${fromEnd.toFixed(0)} px from its end after the composer grew` : undefined);
/** L4. The last line of the last message ends at least 24 px above the composer. */
export const gapProblem = (lastBottom: number, composerTop: number) =>
  composerTop - lastBottom < 24 ? `the last line ends ${(composerTop - lastBottom).toFixed(0)} px above the composer, 24 wanted` : undefined;
/** L5. The last item ends inside its scroll area, with nothing drawn over its bottom edge. */
export function cutProblem(lastBottom: number, areaBottom: number, covered: boolean): string | undefined {
  if (lastBottom > areaBottom + 0.5) return `the last item ends ${(lastBottom - areaBottom).toFixed(0)} px past the edge of its scroll area`;
  return covered ? 'the bottom edge of the last item is covered by something drawn over it' : undefined;
}

/** The most light the art may add under text: a third of full light. */
const ART_LIGHT = 77;
const short = (text: string) => ([...text].length > 40 ? `${[...text].slice(0, 40).join('')}…` : text);

/** V1. Decorative art is never behind text a person reads. */
export const artProblems = (texts: Array<{ element?: string; text?: string; light?: number }>): Array<[string, string]> =>
  texts.filter((t) => (t.light ?? 0) > ART_LIGHT).map((t) => [t.element ?? '?', `"${short(t.text ?? '')}" sits on art lit ${(t.light ?? 0).toFixed(0)} of 255, ${ART_LIGHT} at most`]);

/** V2. A name or a heading shows in at most two places on one screen; a place is a kind of element. */
export function repeated(seen: Array<[string, string]>, labels: string[]): Array<[string, string]> {
  const norm = (s: string) => s.split(/\s+/).filter(Boolean).join(' ').toLowerCase();
  return [...new Set(labels.map(norm).filter(Boolean))].sort().flatMap((label): Array<[string, string]> => {
    const at = [...new Set(seen.filter(([, text]) => norm(text) === label).map(([element]) => element))].sort();
    return at.length >= 3 ? [[label, `"${short(label)}" shows in ${at.length} places (${at.join(', ')})`]] : [];
  });
}

/** V3. Neighbouring columns end within 8 px of each other. */
export const uneven = (found: Array<{ grid?: string; left?: number; right?: number }>): Array<[string, string]> =>
  found.filter((c) => Math.abs((c.left ?? 0) - (c.right ?? 0)) > 8).map((c) => [c.grid ?? '?',
    `the columns end ${Math.abs((c.left ?? 0) - (c.right ?? 0)).toFixed(0)} px apart (left ${(c.left ?? 0).toFixed(0)}, right ${(c.right ?? 0).toFixed(0)}), 8 at most`]);
