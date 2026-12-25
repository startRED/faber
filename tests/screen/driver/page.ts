// The page as a scenario sees it: elements found by role, label, text or CSS, and things a person does to them
// (testkit/src/page.rs). The finding itself is locator.js, which runs inside the page.
import { readFileSync } from 'node:fs';
import { Cdp, DEFAULT_WAIT } from './cdp.ts';

const LOCATOR = readFileSync(new URL('./locator.js', import.meta.url), 'utf8');

type Want = { text?: string; re?: string; flags?: string };
type Step = { k: string; sel?: string; role?: string; want?: Want; exact?: boolean; text?: string };

/** Where to look, as steps that narrow the matches one after another. */
export class Loc {
  readonly steps: readonly Step[];
  constructor(steps: readonly Step[] = []) {
    this.steps = steps;
  }
  #add(step: Step): Loc {
    return new Loc([...this.steps, step]);
  }
  css(sel: string): Loc {
    return this.#add({ k: 'css', sel });
  }
  role(role: string, name?: string): Loc {
    return this.#add(name === undefined ? { k: 'role', role } : { k: 'role', role, want: { text: name }, exact: false });
  }
  text(text: string): Loc {
    return this.#add({ k: 'text', want: { text }, exact: false });
  }
  label(text: string): Loc {
    return this.#add({ k: 'label', want: { text }, exact: false });
  }
  hasText(text: string): Loc {
    return this.#add({ k: 'has', text });
  }
  last(): Loc {
    return this.#add({ k: 'last' });
  }
  /** The whole name or text, not a part of it, for the last step. */
  exact(): Loc {
    return new Loc(this.steps.map((step, i) => (i === this.steps.length - 1 ? { ...step, exact: true } : step)));
  }
  describe(): string {
    return this.steps.map((s) => [s.k, s.sel ?? s.role ?? '', s.want?.text ?? s.text ?? ''].filter(Boolean).join(' ')).join(' > ');
  }
}

export const css = (sel: string): Loc => new Loc().css(sel);
export const role = (name: string, text?: string): Loc => new Loc().role(name, text);
export const label = (text: string): Loc => new Loc().label(text);
export const text = (words: string): Loc => new Loc().text(words);

type Point = { x: number; y: number; why?: string };

// A pointer action waits for finite layout motion, as it waits for visibility and the enabled state.
const CENTER = `if (document.documentElement.hasAttribute('data-theme-transition')) return { why: 'theme snapshot is changing' };
  el.scrollIntoView({ block: 'center', inline: 'center' });
  for (let p = el; p; p = p.parentElement) {
    if (p.getAnimations().some((a) => a.playState === 'running' && Number.isFinite(a.effect.getTiming().iterations) &&
        a.effect.getKeyframes().some((f) => ['transform', 'width', 'height', 'paddingRight', 'gridTemplateColumns', 'gridTemplateRows'].some((key) => key in f))))
      return { why: 'element is moving' };
  }
  const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };`;

// Visibility can precede the rendered layout after navigation or scrolling.
const STABLE = `el.scrollIntoView({ block: 'center', inline: 'center' }); const before = el.getBoundingClientRect();
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
    const r = el.getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + r.height / 2; const hit = document.elementFromPoint(x, y);
    resolve(el.isConnected && r.x === before.x && r.y === before.y && r.width === before.width && r.height === before.height && hit && el.contains(hit)
      ? { x, y } : { why: 'the click target has not reached its rendered layout' });
  })));`;

export class Page {
  readonly cdp: Cdp;
  constructor(cdp: Cdp) {
    this.cdp = cdp;
  }

  eval<T = unknown>(expression: string): Promise<T> {
    return this.cdp.eval<T>(expression);
  }
  waitFor(what: string, expression: string, timeout = DEFAULT_WAIT): Promise<void> {
    return this.cdp.waitFor(what, expression, timeout);
  }
  press(chord: string): Promise<void> {
    return this.cdp.press(chord);
  }

  /** A document still being replaced throws from under the wait, so it starts again until the deadline. */
  async waitReady(deadline: number): Promise<void> {
    for (;;) {
      try {
        return await this.waitFor('the screen and its test helpers to be ready',
          "!!document.querySelector('.app') && typeof window.__faberText === 'function' && typeof window.__faberMojibake === 'function'",
          Math.max(1000, deadline - Date.now()));
      } catch (error) {
        if (Date.now() >= deadline || !/context was destroyed|Cannot find context/.test((error as Error).message)) throw error;
      }
    }
  }

  /** Loads the page again and waits until the new document is ready. */
  async reload(): Promise<void> {
    await this.eval('window.__beforeReload = true');
    await this.cdp.call('Page.reload');
    const deadline = Date.now() + DEFAULT_WAIT;
    while ((await this.eval('window.__beforeReload === true').catch(() => true)) === true) {
      if (Date.now() >= deadline) throw new Error('the page did not reload');
      await new Promise((done) => setTimeout(done, 50));
    }
    await this.waitReady(deadline);
  }

  /** The screen's own translation, so a scenario never writes a sentence. */
  async textOf(key: string, language?: string, vars: Record<string, string | number> = {}): Promise<string> {
    const value = await this.eval(`(typeof window.__faberText === 'function') ? window.__faberText(${JSON.stringify(key)}, ${JSON.stringify(vars)}, ${JSON.stringify(language ?? null)}) : null`);
    if (typeof value !== 'string') throw new Error(`no text for ${key}: is this a test build?`);
    return value;
  }
  async named(roleName: string, key: string, language?: string): Promise<Loc> {
    return role(roleName, await this.textOf(key, language));
  }
  /** The whole name: "Edit message" must not answer to "Message". */
  async labelled(key: string, language?: string): Promise<Loc> {
    return label(await this.textOf(key, language)).exact();
  }

  #script(loc: Loc, body: string): string {
    return `(() => { ${LOCATOR}\n const steps = ${JSON.stringify(loc.steps)}; ${body} })()`;
  }

  count(loc: Loc): Promise<number> {
    return this.eval<number>(this.#script(loc, 'return window.__tk.find(steps).length;'));
  }
  isVisible(loc: Loc): Promise<boolean> {
    return this.eval<boolean>(this.#script(loc, 'return window.__tk.find(steps).some(window.__tk.shown);'));
  }
  async isDisabled(loc: Loc): Promise<boolean> {
    return (await this.on<{ value: boolean }>(loc, 'attached', 'return { value: !!el.disabled };')).value;
  }
  async waitVisible(loc: Loc): Promise<void> {
    await this.waitFor(`${loc.describe()} to be visible`, this.#script(loc, 'return window.__tk.find(steps).some(window.__tk.shown);'));
  }
  async waitGone(loc: Loc): Promise<void> {
    await this.waitFor(`${loc.describe()} to disappear`, this.#script(loc, 'return !window.__tk.find(steps).some(window.__tk.shown);'));
  }
  async waitCount(loc: Loc, count: number): Promise<void> {
    await this.waitFor(`${loc.describe()} to match ${count} elements`, this.#script(loc, `return window.__tk.find(steps).length === ${count};`));
  }

  /** Runs `body` on the one element the locator names, once it is there and in the state `need` names (15 s). */
  async on<T = unknown>(loc: Loc, need: 'attached' | 'visible' | 'enabled', body: string): Promise<T> {
    const script = this.#script(loc, `const found = window.__tk.one(steps, '${need}'); if (!found.el) return { why: found.why }; const el = found.el; ${body}`);
    const { done, value } = await this.cdp.settle<T & { why?: string }>(script, Date.now() + DEFAULT_WAIT, true);
    if (!done) throw new Error(`${loc.describe()}: ${value?.why ?? 'not ready'}`);
    return value;
  }

  async innerText(loc: Loc): Promise<string> {
    return (await this.on<{ value: string }>(loc, 'attached', 'return { value: el.innerText };')).value;
  }
  async attr(loc: Loc, name: string): Promise<string | null> {
    return (await this.on<{ value: string | null }>(loc, 'attached', `return { value: el.getAttribute(${JSON.stringify(name)}) };`)).value;
  }
  async isChecked(loc: Loc): Promise<boolean> {
    return (await this.on<{ value: boolean }>(loc, 'attached', 'return { value: !!el.checked };')).value;
  }

  async click(loc: Loc): Promise<void> {
    const script = `const at = (() => { ${CENTER} })(); if (at.why) return at; ${STABLE}`;
    const first = await this.on<Point>(loc, 'enabled', script);
    await this.cdp.moveTo(first.x, first.y);
    // Pointer entry can resume offscreen motion or change hover layout; settle it before the one button press.
    await this.on(loc, 'enabled', CENTER);
    const at = await this.on<Point>(loc, 'enabled', STABLE);
    await this.cdp.clickAt(at.x, at.y);
  }
  async rightClick(loc: Loc): Promise<void> {
    const at = await this.on<Point>(loc, 'visible', CENTER);
    await this.cdp.clickAt(at.x, at.y, 'right');
  }
  async hover(loc: Loc): Promise<void> {
    const at = await this.on<Point>(loc, 'visible', CENTER);
    await this.cdp.moveTo(at.x, at.y);
  }
  async waitEnabled(loc: Loc): Promise<void> {
    await this.on(loc, 'enabled', 'return {};');
  }
  async fill(loc: Loc, words: string): Promise<void> {
    await this.on(loc, 'enabled', 'el.focus(); if (el.select) el.select(); return {};');
    await this.cdp.insertText(words);
  }
  async pressOn(loc: Loc, chord: string): Promise<void> {
    await this.on(loc, 'visible', 'el.focus(); return {};');
    await this.press(chord);
  }
  async selectOption(loc: Loc, choice: string): Promise<void> {
    const c = JSON.stringify(choice);
    await this.on(loc, 'enabled', `const o = [...el.options].find((o) => o.value === ${c} || o.text === ${c}); if (!o) return { why: 'no option ' + ${c} };
      el.value = o.value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return {};`);
  }
}
