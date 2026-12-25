// How the agent sees and touches a page: `act.js` run in a world of Faber's own, what the page said put into words, the
// pictures, and the memory of what the last read gave each tab.
import { PARKED } from '../../contract/pane.ts';
import { field, isObject, listAt, numberAt, textAt } from './fields.ts';
import { call, close, world } from './lifecycle.ts';
import { type Look, MAX_CUT, MAX_TEXT, MAX_TITLE, MAX_URL, type Page, type Shot, type Target, type Turn, turnFrom, type Viewport } from './pending.ts';
import { actFunction, bound, CLICK_TRIES, DRAG_STEPS, lookScale, MAX_MEMO, MAX_MEMOS, metrics, PICTURE_SCALE, RESIZED, SHOT_MAX, SHOT_PAD, STILL, TAKEN } from './rules.ts';
import type { Pane } from './state.ts';
import { sleep } from './wait.ts';

/** One call of the agent's: how many times the person had taken the pane when it began, and the end of its caller. */
export interface Run {
  readonly taken: number;
  readonly stop?: AbortSignal;
}

/** The person took the browser while the agent's call ran, and may have gone back already: the call stops there, with no
 * picture of what they did. */
export function stillMine(pane: Pane, run: Run): void {
  if (pane.looking.value || pane.taken !== run.taken) throw new Error(TAKEN);
}

/** Evaluates `expression` in the world `contextId`. If the person took the pane since the agent's call began, it stops just
 * before the page runs anything. One that `changes` the page holds `acting` to its end, so the person's taking waits for it;
 * cut off midway, it closes the pane before they get in, so an action still running never meets their hands. */
async function evaluateIn(pane: Pane, contextId: number, expression: string, run: Run, changes = false): Promise<unknown> {
  const work = async () => {
    stillMine(pane, run);
    const { made } = pane;
    try {
      return field(await call(pane, 'Runtime.evaluate', { expression, returnByValue: true, contextId }, run.stop), 'result', 'value');
    } catch (error) {
      if (changes && run.stop?.aborted && pane.made === made) close(pane);
      throw error;
    }
  };
  return changes ? pane.acting.run(work, run.stop) : work();
}

export const evaluate = async (pane: Pane, expression: string, run: Run, changes = false): Promise<unknown> => evaluateIn(pane, await world(pane, run.stop), expression, run, changes);

const act = (request: object): string => `(${actFunction()})(${JSON.stringify(request)})`;

// ---- Acting ----

type Asked = { kind: string; box?: true; [part: string]: unknown };

/** Runs `act.js` on the page: whether it did it, and what is the person's turn there. */
export async function runAct(pane: Pane, request: Asked, run: Run): Promise<{ done: boolean; turn: Turn | null }> {
  const value = await actValue(pane, request, run);
  return { done: value.ok === true, turn: turnFrom(value.turn) };
}

/** What the page answered when it did it or stopped at the person's turn. Throws, in Faber's words, why it did neither. */
async function actValue(pane: Pane, asked: Asked, run: Run): Promise<Record<string, unknown>> {
  const request = { ...asked, mark: pane.mark, memo: memo(pane) };
  const ask = (extra: object) => evaluate(pane, act({ ...request, ...extra }), run, ['click', 'type', 'back'].includes(asked.kind));
  let value = asked.kind === 'click' && !asked.box ? undefined : await ask({});
  // Before a click the control is on view and enabled (the page says so), and still: its box is read, a moment passes, and the
  // click goes only if the box is where it was. One that is still moving is waited for, a few times.
  for (let tries = 0; asked.kind === 'click' && !asked.box && tries < CLICK_TRIES; tries++) {
    value = await ask({ probe: true });
    if (field(value, 'ok') !== true) break;
    await sleep(pane.home.clock, STILL, run.stop);
    value = await ask({ rect: field(value, 'rect') });
    if (field(value, 'why') !== 'moving') break;
  }
  if (!isObject(value)) throw new Error('the page did not let Faber act on it');
  if (value.ok === true || turnFrom(value.turn)) return value;
  throw new Error(whyNot(value));
}

/** The page's reasons are codes; the words are Faber's, and the page's own words in them are quoted. */
function whyNot(value: Record<string, unknown>): string {
  const seen = listAt(value, 'seen')
    .filter((word) => typeof word === 'string')
    .slice(0, 5)
    .map((word) => `"${Array.from(word.replace(/\p{Cc}/gu, '')).slice(0, 60).join('')}"`)
    .join(', ');
  switch (value.why) {
    case 'click': return 'nothing on view to click reads so';
    case 'ref': return 'no control on the page has that number any more (it changed or went); read the page again for the current numbers';
    case 'noref': return 'read the page first: a number only means something from a read of this page';
    case 'control': return `that point is a control (${seen}); click it by its number instead`;
    case 'point': return "nothing is at that point; it is outside the page's view";
    case 'hidden': return 'that control is not on view; scroll to it or open what hides it';
    case 'disabled': return 'that control is disabled; do what enables it first (fill a field, tick a box)';
    case 'moving': return 'that control kept moving and never held still; try again once the page settles';
    case 'option': return 'that list has no option that reads so';
    case 'field': return 'no field on view reads so';
    case 'nofield': return 'the page has no field on view to type in';
    case 'submit': return 'say which field to type in when you also press Enter';
    case 'moved': return `the page changed to ${seen} since you read it; read it again first`;
    case 'many': return `several different things read so (${seen}); say the whole words of one`;
    default: return 'the page did not let Faber act on it';
  }
}

/** Why the agent did nothing on a page that is the person's turn. */
export const persons = (turn: Turn | null): string => `the page asks for ${turn ?? 'a login, a captcha or a payment'}, which only the person does`;

/** A target as `act.js` takes it: words, or the number a read gave. */
export const aim = (target: Target): { target: string; ref: number | null } => (typeof target === 'number' ? { target: '', ref: target } : { target, ref: null });

const mouse = (type: string, [x, y]: readonly [number, number], buttons: number) => ({ type, x, y, button: 'left', buttons, clickCount: 1 });

/** A click at a point, or a drag between two, on the page at the address `at` the agent read: only where the page has no
 * control, and never on a page that is the person's turn. It holds `acting` from that look to the release, so the person's
 * taking waits for the whole gesture. */
export const point = (pane: Pane, from: [number, number], to: [number, number] | null, at: string, run: Run): Promise<void> =>
  pane.acting.run(async () => {
    for (const [x, y] of to ? [from, to] : [from]) {
      const { done, turn } = await runAct(pane, { kind: 'at', x, y, at }, run);
      if (!done) throw new Error(persons(turn));
    }
    stillMine(pane, run);
    const { made } = pane;
    const send = (type: string, where: readonly [number, number], buttons: number) => call(pane, 'Input.dispatchMouseEvent', mouse(type, where, buttons), run.stop);
    try {
      await send('mouseMoved', from, 0);
      await send('mousePressed', from, 1);
      for (let n = 1; to && n <= DRAG_STEPS; n++) {
        const along = (a: number, b: number) => Math.trunc(a + ((b - a) * n) / DRAG_STEPS);
        await send('mouseMoved', [along(from[0], to[0]), along(from[1], to[1])], 1);
        await sleep(pane.home.clock, 20, run.stop);
      }
    } finally {
      // A gesture that was given up closes the pane: its button would stay pressed under the person's hands.
      if (run.stop?.aborted) {
        if (pane.made === made) close(pane);
      } else await send('mouseReleased', to ?? from, 0);
    }
  }, run.stop);

/** Whether `text` is on the page now, as a person reads it. */
export const hasText = async (pane: Pane, text: string, run: Run): Promise<boolean> => field(await evaluate(pane, act({ kind: 'has', text }), run), 'ok') === true;

// ---- Screen sizes ----

/** Draws the page at `size` (null: the pane's own), unless the person took the pane: after any action, so their taking it
 * waits for the change and then gets their own view back. */
export const emulate = (pane: Pane, size: Viewport | null, run: Run): Promise<void> =>
  pane.acting.run(async () => {
    stillMine(pane, run);
    // The agent's drawing replaces the person's fitted one: their next look draws theirs again.
    pane.fitted = null;
    if (!size) {
      if (!pane.emulated) return;
      await call(pane, 'Emulation.clearDeviceMetricsOverride', {}, run.stop);
      await call(pane, 'Emulation.setTouchEmulationEnabled', { enabled: false }, run.stop);
      pane.emulated = false;
      return;
    }
    const { screen, touch } = metrics(size);
    pane.emulated = true;
    await call(pane, 'Emulation.setDeviceMetricsOverride', screen, run.stop);
    await call(pane, 'Emulation.setTouchEmulationEnabled', touch, run.stop);
  }, run.stop);

/** The page at each of `sizes`, a picture and whether it fits each, then back at the size it had. A page that is the person's
 * turn stops the check there, with no picture. */
export async function looks(pane: Pane, sizes: readonly Viewport[], run: Run): Promise<Look[]> {
  const found: Look[] = [];
  let failed: unknown = null;
  try {
    for (const size of sizes) {
      await emulate(pane, size, run);
      await sleep(pane.home.clock, RESIZED, run.stop);
      const expression = `(() => { const act = ${actFunction()}; const turn = act({ kind: 'read', watch: true }).turn; const fits = act({ kind: 'fits' }); return { turn: fits.turn || turn, wider: fits.wider, cut: fits.cut, x: scrollX, y: scrollY }; })()`;
      const context = await world(pane, run.stop);
      const value = await evaluateIn(pane, context, expression, run);
      const turn = turnFrom(field(value, 'turn'));
      const drawn = turn ? { picture: null, turn } : await pictureInView(pane, context, value, size, run);
      const wider = Math.trunc(Math.min(Math.max(numberAt(value, 'wider') ?? 0, 0), 100_000));
      const cut = listAt(value, 'cut').filter((name) => typeof name === 'string').slice(0, MAX_CUT);
      found.push({ size, wider, cut, ...drawn });
      if (drawn.turn) break;
    }
  } catch (error) {
    failed = error;
  }
  // Back at the size it had, whether or not every size was looked at; one the person took gets the pane's own (`place`).
  const back = await emulate(pane, pane.size, run).then(() => null, (error: unknown) => error);
  if (failed ?? back) throw failed ?? back;
  await sleep(pane.home.clock, RESIZED, run.stop);
  return found;
}

// ---- Reading ----

export const emptyPage = (): Page => ({ url: '', title: '', text: '', picture: null, turn: null, changesOnly: false, person: false, visited: [], size: null, looks: [], seen: [], steps: [], shot: null });

/** The page as it is: its address, title and text, and a picture of what is in view, none on a page that is the person's turn,
 * where it could hold what they typed. `refused` is the turn an action just refused there. Answers its whole address too,
 * which stays here. */
export async function read(pane: Pane, refused: Turn | null, run: Run, controls: boolean): Promise<{ page: Page; href: string }> {
  // Cut inside the page, so a huge page never crosses whole; one more character tells it was cut. Its turn is looked at in the
  // same step as its text, and what changes in the page from then on is counted. The page answers its controls and text as the
  // changes since the last read of this tab when it is the same page, and the numbers it gave, kept for the next call.
  const request = { kind: 'read', watch: true, view: true, controls, max: MAX_TEXT + 1, memo: memo(pane) };
  const expression = `(() => { const r = ${act(request)}; return { turn: r.turn, href: String(location.href), url: String(location.href).slice(0, ${MAX_URL}), title: String(document.title).slice(0, ${MAX_TITLE}), text: r.view, memo: r.memo, diff: r.diff, x: scrollX, y: scrollY }; })()`;
  const context = await world(pane, run.stop);
  const value = await evaluateIn(pane, context, expression, run);
  const text = (key: string) => textAt(value, key) ?? '';
  const { size } = pane;
  let turn = refused ?? turnFrom(field(value, 'turn'));
  let picture: Uint8Array | null = null;
  if (!turn) ({ picture, turn } = await pictureInView(pane, context, value, size, run));
  stillMine(pane, run);
  keepMemo(pane, field(value, 'memo'));
  return { page: { ...emptyPage(), url: text('url'), title: text('title'), text: text('text'), changesOnly: field(value, 'diff') === true, picture, turn, size }, href: text('href') };
}

const memoKey = (pane: Pane): string => `${pane.owner ?? ''}\0${pane.tab ?? ''}`;
const memo = (pane: Pane): unknown => pane.memos.get(memoKey(pane)) ?? null;

/** Keeps what a read answered, if it is a memo; one that is too big keeps only its counter, so the numbers never repeat. */
function keepMemo(pane: Pane, answered: unknown): void {
  if (isObject(answered)) putMemo(pane, Buffer.byteLength(JSON.stringify(answered)) > MAX_MEMO ? { next: answered.next } : answered);
}
function putMemo(pane: Pane, kept: unknown): void {
  const key = memoKey(pane);
  if (pane.memos.size >= MAX_MEMOS && !pane.memos.has(key)) pane.memos.clear();
  pane.memos.set(key, kept);
}
/** The next read of this tab is whole, but its numbers go on from where they were. */
export function forgetRead(pane: Pane): void {
  const next = field(memo(pane), 'next') ?? null;
  putMemo(pane, next === null ? null : { next });
}

// ---- Pictures ----

const scrolled = (value: unknown, key: string): number => Math.min(Math.max(numberAt(value, key) ?? 0, 0), 1e7);

async function capture(pane: Pane, params: object, run: Run): Promise<Uint8Array | null> {
  const answer = await call(pane, 'Page.captureScreenshot', { format: 'jpeg', ...params }, run.stop).catch((error: unknown) => {
    if (run.stop?.aborted) throw error;
    return null;
  });
  const data = textAt(answer, 'data');
  return data === null ? null : Buffer.from(data, 'base64');
}

/** A picture of what is in view at `size`, from where `seen` says the page is scrolled to, after a look that started watching
 * the page. A login or a payment that came up while it was taken is in it, and so is anything the page changed meanwhile (it
 * cannot be told from here what it was): the picture is dropped, and the turn the page shows then is answered. A page that
 * went to another document took the world with it. */
async function pictureInView(pane: Pane, context: number, seen: unknown, size: Viewport | null, run: Run): Promise<{ picture: Uint8Array | null; turn: Turn | null }> {
  const { width, height } = size ?? PARKED;
  const clip = { x: scrolled(seen, 'x'), y: scrolled(seen, 'y'), width, height, scale: size ? lookScale(size) : PICTURE_SCALE };
  stillMine(pane, run);
  const picture = await capture(pane, { quality: 60, clip }, run);
  let after: unknown;
  try {
    after = await evaluateIn(pane, context, `(${actFunction()})({ kind: 'settle' })`, run);
  } catch {
    run.stop?.throwIfAborted();
    stillMine(pane, run);
    return { picture: null, turn: null };
  }
  const turn = turnFrom(field(after, 'turn'));
  return { picture: turn || field(after, 'changed') !== false ? null : picture, turn };
}

/** The picture the agent asked for: the page in view with the numbers of the last read drawn on it (taken off again whatever
 * happens), one control, or a part of the page enlarged. Null when the picture failed. */
export async function shoot(pane: Pane, shot: Shot, reported: string | null, run: Run): Promise<Uint8Array | null> {
  const { width, height } = pane.size ?? PARKED;
  const scroll = await evaluate(pane, '({ x: scrollX, y: scrollY })', run);
  const [left, top] = [scrolled(scroll, 'x'), scrolled(scroll, 'y')];
  if (shot.kind === 'labeled') {
    const drawn = await evaluate(pane, act({ kind: 'label', memo: memo(pane), mark: pane.mark }), run);
    const turn = field(drawn, 'turn');
    if (typeof turn === 'string') throw new Error(persons(turnFrom(turn)));
    try {
      return await kept(pane, await capture(pane, { quality: 70, clip: { x: left, y: top, width, height, scale: 1 } }, run), run);
    } finally {
      // Taken off whoever has the pane now: they are Faber's own drawing.
      const contextId = await world(pane).catch(() => null);
      if (contextId !== null) await call(pane, 'Runtime.evaluate', { expression: act({ kind: 'unlabel', mark: pane.mark }), contextId }).catch(() => {});
    }
  }
  let clip: object;
  if (shot.kind === 'element') {
    const found = await actValue(pane, { kind: 'click', box: true, ...aim(shot.target), at: bound(reported) }, run);
    if (found.ok !== true) throw new Error(persons(turnFrom(found.turn)));
    const edge = (i: number) => numberAt(found, 'rect', i) ?? 0;
    const side = (length: number) => Math.min(Math.max(length + 2 * SHOT_PAD, 1), SHOT_MAX);
    const [w, h] = [side(edge(2)), side(edge(3))];
    const from = (key: string, i: number) => Math.max((numberAt(found, key) ?? 0) + edge(i) - SHOT_PAD, 0);
    clip = { x: from('x', 0), y: from('y', 1), width: w, height: h, scale: Math.max(w, h) <= 400 ? 2 : 1 };
  } else {
    const [w, h] = [Math.min(shot.width, SHOT_MAX), Math.min(shot.height, SHOT_MAX)];
    clip = { x: left + shot.x, y: top + shot.y, width: w, height: h, scale: Math.min(Math.max(1280 / Math.max(w, h), 1), 4) };
  }
  return kept(pane, await capture(pane, { quality: 70, clip }, run), run);
}

/** The picture just taken, unless a login, captcha or payment came up while it was: the page is looked at once more. */
async function kept(pane: Pane, picture: Uint8Array | null, run: Run): Promise<Uint8Array | null> {
  const { turn } = await runAct(pane, { kind: 'settle' }, run);
  if (turn) throw new Error(persons(turn));
  return picture;
}
