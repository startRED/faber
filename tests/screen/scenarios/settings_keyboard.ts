// Ported from testkit/src/screen/settings.rs: every control of Settings is reached from the keyboard, with a ring you see.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { chatWithCli, resize } from '../driver/elements.ts';
import { ensure, equal, type Scenario, seedProject, startSettings } from '../driver/helpers.ts';
import { css, type Page } from '../driver/page.ts';

/** The saved setting each switch keeps: they move before saving, so Space waits for the saved value. */
const SWITCHES: Record<string, string> = {
  'set-notify-switch': 'notifications', 'set-sound-switch': 'notificationSound', 'set-resume-interrupted-switch': 'resumeInterrupted',
  'set-awake-switch': 'keepAwake', 'set-autostart-switch': 'autostart', 'set-previews-switch': 'previews', 'set-trust-switch': 'faberTrust',
  'set-stronger-switch': 'strongerWhenStuck', 'set-other-windows-switch': 'seeOtherWindows',
};
// The nav's groups hold the sections as on boards 6-20 to 6-25; Shortcuts opens a list over the page and Voice's downloads
// are their own check, so neither is walked. The search box is the nav's first div.
const SECTIONS = [[1, 1], [1, 2], [1, 3], [1, 4], [2, 1], [2, 2], [2, 3], [3, 1], [3, 3], [3, 4]] as const;

async function waitKeyboardSwitch(page: Page, what: string, condition: string): Promise<void> {
  try {
    await page.waitFor(what, condition);
  } catch (error) {
    const evidence = await page.eval(`(async () => { const box = document.activeElement; return JSON.stringify({ id: box?.id, checked: box?.checked, changes: window.__settingsSwitchChanges, autostart: (await window.__faberInvoke('state')).settings.autostart ?? false }); })()`).catch(String);
    throw new Error(`${(error as Error).message}; keyboard switch evidence after the timeout: ${String(evidence)}`);
  }
}

const active = <T>(page: Page, expression: string) => page.eval<T>(expression);
const matches = (page: Page, selector: string) => page.eval<boolean>(`document.activeElement.matches(${JSON.stringify(selector)})`);

export const scenarios: Scenario[] = [
  {
    name: 'settings keyboard traversal reaches every control with a visible ring at 720 px',
    async run(ctx) {
      startSettings(ctx, 'de');
      const demo = seedProject(ctx, 'Keyboard fixture');
      writeFileSync(path.join(demo, 'AGENTS.md'), '# Synthetic project\n\n## Proof commands\n\n```bash\nnpm test\n```\n');
      const { page } = await ctx.launch(chatWithCli(ctx, true));
      await resize(page, 720, 700);
      await page.waitVisible(css('.composer textarea'));
      await page.eval("document.querySelector('.composer textarea').focus()");
      await page.press('Control+,');
      await page.waitVisible(css('.settings'));
      await page.waitFor('Settings takes keyboard focus', "document.activeElement === document.querySelector('.s-nav button')");
      await page.eval(`(() => {
        window.__settingsSwitchChanges = [];
        document.addEventListener('change', (event) => {
          const box = event.target;
          if (!(box instanceof HTMLInputElement) || !box.matches('input[role=switch]')) return;
          const changes = window.__settingsSwitchChanges;
          changes.push({ id: box.id, checked: box.checked });
          if (changes.length > 12) changes.shift();
        }, true);
      })()`);
      // All native Tab stops are checked in DOM order; closed or disabled controls must never enter the walk.
      for (const [group, item] of SECTIONS) {
        await page.pressOn(css(`.s-nav-group:nth-of-type(${group + 1}) button:nth-of-type(${item})`), 'Enter');
        // Local models asks the PC what it has first, and its Install button comes with the answer, in the middle of the walk.
        if (group === 1 && item === 4) await page.waitVisible(css('[data-opt=set-local-engine] .btn:not(.ghost)'));
        for (const expanded of [false, true]) {
          if (expanded) {
            const folds = await page.eval<number>("[...document.querySelectorAll('.st-fold-head, .pset-head, .st-q, .more')].filter(el => !el.closest('[inert]')).map((el, i) => { el.dataset.keyboardFold = String(i); return i; }).length");
            for (let index = 0; index < folds; index++) await page.pressOn(css(`[data-keyboard-fold='${index}']`), 'Space');
            if (group === 2 && item === 3) {
              await page.waitVisible(css('[data-testid=proof-edit]'));
              await page.waitVisible(css('#pset-demo-goals-switch:not(:disabled)'));
              await page.pressOn(css('[data-testid=proof-edit]'), 'Enter');
              await page.waitVisible(css('[data-testid=proof-draft]'));
            }
          }
          const count = await page.eval<number>(`(() => {
            const controls = [...document.querySelectorAll('.settings button, .settings input, .settings select, .settings textarea, .settings a[href], .settings [tabindex]')]
              .filter(el => !el.matches(':disabled') && !el.closest('[inert]') && el.getClientRects().length);
            controls.forEach((el, i) => el.dataset.keyboardStep = String(i));
            return controls.length;
          })()`);
          // Shift+Tab from the search field lands on Back, the first stop of the walk.
          await page.pressOn(css('.s-nav .s-search'), 'Shift+Tab');
          for (let index = 0; index < count; index++) {
            const ringed = await page.eval(`(() => {
              const el = document.activeElement;
              const target = el?.matches('input[type=color]') ? el.parentElement : el;
              if (!target || el.dataset.keyboardStep !== '${index}' || el.tabIndex !== 0 || !target.matches(':focus-visible, :focus-within')) return false;
              const ring = getComputedStyle(target), rect = target.getBoundingClientRect();
              return parseFloat(ring.outlineWidth) > 0 && ring.outlineStyle !== 'none' && ring.outlineColor !== 'rgba(0, 0, 0, 0)' && rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;
            })()`);
            equal(ringed, true, `section ${group}.${item}, expanded ${expanded}, Tab stop ${index}: order and visible ring`);
            if ((await matches(page, 'input[role=switch]')) && !(group === 2 && item === 3)) {
              const checked = await active<boolean>(page, 'document.activeElement.checked');
              ensure(typeof checked === 'boolean', 'switch has no checked state');
              const key = SWITCHES[await active<string>(page, 'document.activeElement.id')];
              // A switch refuses a press while its own save is still busy, which outlasts the engine's state.
              const check = (expected: boolean) => {
                const dom = `document.activeElement.checked === ${expected} && !document.activeElement.hasAttribute('aria-busy')`;
                return key ? `(async () => ${dom} && (await window.__faberInvoke('state')).settings.${key} === ${expected})()` : dom;
              };
              await page.press('Space');
              await waitKeyboardSwitch(page, 'switch saves its keyboard choice', check(!checked));
              await page.press('Space');
              await waitKeyboardSwitch(page, 'switch restores its keyboard choice', check(checked));
            }
            if (await matches(page, 'input[type=range]')) {
              await page.press('ArrowRight');
              await page.press('ArrowLeft');
            }
            if (await matches(page, 'select')) {
              await page.press('Space');
              await page.press('Escape');
              await page.waitFor('native picker Escape keeps its Settings select', "document.querySelector('.settings') && document.activeElement?.matches('select')");
            }
            if (await matches(page, 'input[type=text], textarea')) {
              await page.press('Home');
              await page.press('End');
            }
            if (await matches(page, '#set-permissions-pick')) {
              await page.press('Enter');
              await page.press('ArrowUp');
              await page.press('Escape');
              await page.waitFor('access menu Escape keeps Settings and its trigger focus', "document.querySelector('.settings') && document.activeElement?.id === 'set-permissions-pick' && document.activeElement.getAttribute('aria-expanded') === 'false'");
            }
            if (await matches(page, '[data-opt=set-default-model] .model-chip')) {
              await page.press('Enter');
              await page.waitVisible(css('.model-menu'));
              await page.press('Escape');
              await page.waitFor('model menu Escape keeps Settings and restores focus', "document.activeElement.matches('[data-opt=set-default-model] .model-chip[aria-expanded=false]')");
            }
            if (index + 1 < count) await page.press('Tab');
          }
        }
      }
      await page.press('Escape');
      await page.waitFor('Escape returns focus to Chat', "!document.querySelector('.settings') && document.activeElement === document.querySelector('.composer textarea')");
    },
  },
];
