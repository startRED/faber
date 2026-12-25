// Ported from testkit/src/screen/menus.rs: the composer's model, access and completion menus.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Ctx } from '../driver/app.ts';
import { resize } from '../driver/elements.ts';
import { ask, claudeChat, equal, invoke, QUESTION, type Scenario, selectModel } from '../driver/helpers.ts';
import { css, type Page } from '../driver/page.ts';

const waitHomeMenu = (page: Page, selector: string) => page.waitFor('the open menu and composer stay clear while the home recedes', `(() => {
  const opacity = s => Number(getComputedStyle(document.querySelector(s)).opacity);
  const dim = matchMedia('(forced-colors: none) and (prefers-contrast: no-preference)').matches;
  const sidebar = document.querySelector('#main-sidebar');
  const idle = !sidebar.matches(':hover, :focus-within');
  return opacity('${selector}') === 1 && opacity('.composer') === 1
    && ['.home-heading', '.home-resume'].every(s => opacity(s) === (dim ? .42 : 1))
    && opacity('#main-sidebar') === (dim && idle ? .78 : 1);
})()`);

async function waitAccess(page: Page): Promise<void> {
  await page.waitVisible(css('.composer .permission-chip [aria-selected=true]'));
  await page.waitFor('the access menu to settle', "document.querySelector('.composer .permission-chip .st-menu').getAnimations().every(a => a.playState !== 'running')");
}

function setLook(ctx: Ctx, appearance: object): void {
  writeFileSync(path.join(ctx.sandbox.data, 'settings.json'), JSON.stringify({ language: 'pt-BR', setup: 'done', appearance, tutorialDone: true, webSearch: 'cached' }));
}

export const scenarios: Scenario[] = [
  {
    name: 'composer redesign: model, access and completion menus',
    async run(ctx) {
      // Reuse only this scenario's data directory. Each launch needs its own appearance and the /research completion.
      // A light ground can be selected independently of the base theme.
      for (const [appearance, ground] of [[{ base: 'sala', ground: 'manha' }, 'manha'], [{ base: 'alto' }, 'alto']] as const) {
        setLook(ctx, appearance);
        const themed = await ctx.launch(claudeChat());
        await resize(themed.page, 1440, 900);
        await themed.page.waitFor('the requested ground to apply', `document.documentElement.dataset.ground === '${ground}'`);
        await themed.page.click(css('.composer .permission-chip button'));
        await waitAccess(themed.page);
        equal(await themed.page.eval("['.home-heading', '#main-sidebar'].every(s => getComputedStyle(document.querySelector(s)).opacity === '1')"), true,
          'high contrast and a light ground preserve the home and navigation');
        await ctx.close(themed);
      }
      setLook(ctx, { base: 'sala' });
      // A project with one conversation: the home's recent list shows, and its "Open Projects" button is what the access
      // menu must not cover (board 1-03 has no list on a first home, so this scenario needs a project conversation).
      const folder = path.join(ctx.sandbox.data, 'demo');
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(ctx.sandbox.data, 'projects.json'), JSON.stringify([{ id: 'demo', name: 'Demo', path: folder }]));
      const conversations = path.join(ctx.sandbox.data, 'conversations');
      mkdirSync(conversations, { recursive: true });
      const work = '5f1c0000-0000-4000-8000-0000000000d1';
      writeFileSync(path.join(conversations, `${work}.json`), JSON.stringify({ id: work, title: 'Project work', area: 'project', projectId: 'demo', sessions: {}, createdAt: 1, updatedAt: 1, messages: [] }));
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await resize(page, 1440, 900);
      const chip = css('.composer .model-chip');
      const field = css('.composer textarea');
      await page.waitEnabled(chip);
      await ctx.shot(app, 'composer-home-1440');
      // The home composer shows the board's placeholder only: no rotating hint or typing bar.
      equal(await page.eval("!!document.querySelector('.composer .idle-box')"), false, 'the home composer has no rotating hint');

      await page.pressOn(field, 'Control+m');
      await page.waitVisible(css('.model-auto-note'));
      await waitHomeMenu(page, '.conversation-model-menu');
      await ctx.shot(app, 'composer-auto-1440');
      await page.click(css('.model-group.claude'));
      await page.click(css('.model-content .model-option').hasText('Claude Haiku'));
      await page.click(chip);
      await page.waitVisible(css('.model-content .seg-ctl'));
      await waitHomeMenu(page, '.conversation-model-menu');
      await ctx.shot(app, 'composer-model-1440');
      await page.hover(css('#main-sidebar .newchat'));
      await page.waitFor('reaching for navigation restores it with the model menu still open',
        "document.querySelector('.model-menu:popover-open') && getComputedStyle(document.querySelector('#main-sidebar')).opacity === '1'");
      await page.press('Escape');
      await page.click(css('.composer .permission-chip button'));
      await waitAccess(page);
      // The open menu is drawn over the home content beneath it: the point inside its top-left corner belongs to the menu.
      equal(await page.eval("(() => { const m = document.querySelector('.composer .permission-chip .st-menu').getBoundingClientRect(); return !!document.elementFromPoint(m.left + 24, m.top + 24)?.closest('.st-menu'); })()"),
        true, 'the access menu is drawn over the home content beneath it');
      await waitHomeMenu(page, '.permission-chip .st-menu');
      await ctx.shot(app, 'composer-access-1440');
      await page.press('Escape');
      await page.waitFor('Escape restores the home and navigation', "['.home-heading', '.home-resume', '#main-sidebar'].every(s => getComputedStyle(document.querySelector(s)).opacity === '1')");
      await page.fill(field, '/res');
      await page.waitVisible(css('.mentions [role=option]').hasText('/research'));
      await waitHomeMenu(page, '.mentions');
      await ctx.shot(app, 'composer-slash-home-1440');
      await page.press('Escape');
      await page.fill(field, '');

      await page.click(chip);
      await page.click(css('.model-vendors .model-group:first-child'));
      await page.click(css('.model-content .model-option').hasText(await page.textOf('model.useAuto')));
      await ask(page, QUESTION);
      await page.waitVisible(css('.dock .composer'));
      await page.waitVisible(css('article.ai .md'));
      await page.click(chip);
      await page.waitVisible(css('.model-auto-note b'));
      await ctx.shot(app, 'composer-auto-picked-1440');
      await page.press('Escape');
      await selectModel(page, 'Claude Haiku');
      await ctx.shot(app, 'composer-reply-1440');
      const state = await invoke<{ conversations: Array<{ id: string; area: string }> }>(page, 'state');
      const id = state.conversations.find((c) => c.area === 'chat')?.id;
      if (!id) throw new Error('the chat has no saved id');
      writeFileSync(path.join(path.dirname(ctx.sandbox.data), 'data-chat-work', id, 'recipe.md'), 'Recipe');
      await page.fill(field, '@rec');
      await page.waitVisible(css('.mentions [role=option]').hasText('recipe.md'));
      await ctx.shot(app, 'composer-files-1440');
      await page.fill(field, '/rec');
      await page.waitVisible(css('.mentions [role=option]').hasText('/recap'));
      await ctx.shot(app, 'composer-slash-1440');
      await page.press('Escape');
      await resize(page, 720, 480);
      await page.click(chip);
      await page.waitVisible(css('.model-menu'));
      await page.waitFor('the narrow model menu to finish opening', "getComputedStyle(document.querySelector('.model-menu')).opacity === '1'");
      await page.waitFor('the effort row to show whole at 720 px, with the chosen row above it',
        "(() => { const m = document.querySelector('.model-menu').getBoundingClientRect(), e = document.querySelector('.model-menu .model-efforts .seg-ctl').getBoundingClientRect(), row = document.querySelector('.model-content .model-option[aria-pressed=true]').getBoundingClientRect(), pin = document.querySelector('.model-menu .model-efforts').getBoundingClientRect(); return e.height > 0 && e.top >= m.top && e.bottom <= m.bottom && m.bottom <= innerHeight && row.top >= m.top && row.bottom <= pin.top + 0.5; })()");
      await ctx.shot(app, 'composer-model-720');
      await ctx.close(app);

      setLook(ctx, { base: 'manha' });
      const light = await ctx.launch(claudeChat());
      await resize(light.page, 720, 480);
      await light.page.waitEnabled(chip);
      await light.page.waitFor('the Morning theme to apply', "document.documentElement.style.colorScheme === 'light'");
      await light.page.click(css('.composer .permission-chip button'));
      await waitAccess(light.page);
      await light.page.waitFor('the access menu to fit at 720 px',
        "(() => { const r = document.querySelector('.composer .permission-chip .st-menu').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; })()");
      await light.page.waitFor('no access row cut under the menu\'s title',
        "(() => { const head = document.querySelector('.composer .permission-chip .st-menu-head').getBoundingClientRect().bottom; return [...document.querySelectorAll('.composer .permission-chip .st-menu-opt')].every(r => { const b = r.getBoundingClientRect(); return b.top >= head - 0.5 || b.bottom <= head + 0.5; }); })()");
      await ctx.shot(light, 'composer-access-light-720');
      await ctx.close(light);
    },
  },
];
