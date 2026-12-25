// Ported from testkit/src/screen/permissions.rs: what the person allows, and what the thread says about it.
import { css, type Page } from '../driver/page.ts';
import { ask, equal, type Scenario, selectModel, startSettings, TWO_WRITES } from '../driver/helpers.ts';
import path from 'node:path';
import { fixtures } from '../driver/app.ts';

const recorded = (name: string) => ({ claude: 'fake' as const, recording: path.join(fixtures, 'claude', name) });
/** The mode the permissions menu shows as picked. */
const PICKED = "document.querySelector('#set-permissions-pick').textContent.trim()";
const MENU_INSIDE = `(() => {
  const menu = document.querySelector('#set-permissions-pick-list')?.getBoundingClientRect();
  const page = document.querySelector('.s-main').getBoundingClientRect();
  return !!menu && menu.left >= page.left && menu.right <= page.right;
})()`;

/** Opens the permissions menu and picks the mode at that place in its list (2 = Ask for everything, 4 = Full access). */
async function pickMode(page: Page, place: number): Promise<void> {
  await page.click(css('#set-permissions-pick'));
  await page.click(css(`#set-permissions-pick-list [role=option]:nth-child(${place})`));
}

async function openAccess(page: Page): Promise<void> {
  await page.click((await page.named('button', 'settings.open')).exact());
  await page.click(await page.named('button', 'set.nav.access'));
}

export const scenarios: Scenario[] = [
  {
    name: 'a permission card is answered from the screen and the answer reaches the CLI',
    async run(ctx) {
      startSettings(ctx, 'en');
      const { page } = await ctx.launch(recorded('tools.jsonl'));
      await openAccess(page);
      await page.waitVisible(css('#set-permissions-pick'));
      const fullAccess = await page.textOf('access.level.dontAsk');
      const askMode = await page.textOf('access.level.ask');
      equal(await page.eval(PICKED), fullAccess, "older settings default to Don't ask");
      await pickMode(page, 2);
      await page.waitFor('the permissions choice to be saved', `(${PICKED}) === ${JSON.stringify(askMode)}`);
      await page.reload();
      await openAccess(page);
      await page.waitVisible(css('#set-permissions-pick'));
      equal(await page.eval(PICKED), askMode, 'the permissions choice survives reload');
      await page.click(await page.named('button', 'set.back'));
      // Auto would send the request to a router process first, which would replay this recording instead of the chat.
      await selectModel(page, 'Claude Haiku');
      await ask(page, TWO_WRITES);
      equal(await page.count(css('.col .hint[role=status]')), 0, 'a permission sentence sits over the thread');
      // The CLI asks to write a.txt. Allow it; the card for b.txt follows, and the recording denies that one.
      const first = css('article .ask').hasText('a.txt');
      await page.waitVisible(first);
      await page.click(first.role('button', await page.textOf('ask.allow')).exact());
      await page.waitGone(first);
      const second = css('article .ask').hasText('b.txt');
      await page.waitVisible(second);
      await page.waitVisible(css('.runcol .ask').hasText('b.txt'));
      const deny = second.role('button', await page.textOf('ask.deny')).exact();
      equal(await page.count(deny), 1, 'the answer locator must name one button while both question copies are visible');
      await page.click(deny);
      // The recording ends the turn only if the CLI got both answers as recorded.
      await page.waitVisible((await page.named('article', 'answer.label')).css('.actions'));
      equal(await page.count(css('.ask')), 0, 'no card should be left');
    },
  },
  {
    name: 'R121: default Chat answers every request the CLI still raises, with no permission card',
    async run(ctx) {
      startSettings(ctx, 'en');
      const { page } = await ctx.launch(recorded('chat-full-access.jsonl'));
      await selectModel(page, 'Claude Haiku');
      await ask(page, 'check policy');
      // Every request is answered for the person; only the agent's own question waits, as a card to tap (R160).
      const question = css('article [data-testid=question-card]');
      await page.waitVisible(question);
      equal(await page.count(css('div.ask:not(.question)')), 0, 'full access must not leave a permission card');
      // A lone single choice has no Send: the click on its tile answers.
      equal(await page.count(question.role('button', await page.textOf('ask.question.send')).exact()), 0, 'a lone single choice has no Send button');
      await page.click(question.css('.q-opt').hasText('SQLite'));
      await page.waitVisible((await page.named('article', 'answer.label')).css('.actions'));
      await page.waitFor('the answered question to fold away and leave', "document.querySelectorAll('div.ask').length === 0");
      await page.click((await page.named('button', 'settings.open')).exact());
      // The Chat working folder is in Projects and Git (board 6-23).
      await page.click((await page.named('button', 'set.projects')).exact());
      const folder = await page.named('button', 'set.chooseFolder');
      await page.waitVisible(folder);
      await page.waitVisible(css('#set-folder-hint').hasText(await page.textOf('error.chatFolderLocked')));
      equal(await page.attr(folder, 'disabled'), '', 'the folder is fixed once messages exist');
    },
  },
  {
    name: 'R121: Do not ask is one calm line in the thread and its details are in Settings',
    async run(ctx) {
      startSettings(ctx, 'en');
      const { page } = await ctx.launch(recorded('tools.jsonl'));
      await selectModel(page, 'Claude Haiku');
      await ask(page, TWO_WRITES);
      // Calm: no permission sentence over the conversation, whatever the mode.
      await page.waitVisible(css('article .ai, article.ai'));
      equal(await page.count(css('.col .hint[role=status]')), 0, 'a permission sentence sits over the thread');
      // Stop the reply first: a stricter mode chosen while a reply runs asks to stop it, which is another scenario's matter.
      await page.click(css('.composer .send.stop'));
      await page.waitFor('the reply to end', "!document.querySelector('.composer .send.stop')");
      await openAccess(page);
      const dontAskBody = (await page.textOf('set.permissionsDontAskBody')).split('\n')[0] ?? '';
      // The long text sits behind the "?" of the row: it is not on the page until that is opened (R140).
      equal(await page.count(css('.hint').hasText(dontAskBody)), 0, 'the long risk text is on the page while closed');
      await page.click(css('#set-permissions-q'));
      await page.waitVisible(css('.hint').hasText(dontAskBody));
      equal(await page.eval(PICKED), await page.textOf('access.level.dontAsk'), 'Do not ask is the default');
      // Choosing the other mode swaps the details; choosing this one again brings them back.
      await pickMode(page, 2);
      const askBody = await page.textOf('set.permissionsAskBody');
      await page.waitVisible(css('.hint').hasText(askBody));
      equal(await page.count(css('.hint').hasText(dontAskBody)), 0, 'the old details are still on screen');
      await pickMode(page, 4);
      // Making Full access the default asks once (board F08); nothing changes before the answer.
      const confirm = css('.toast[role=alert]').hasText(await page.textOf('access.fullConfirm.default'));
      await page.waitVisible(confirm);
      equal(await page.count(css('.hint').hasText(dontAskBody)), 0, 'Full access applied before the answer');
      await page.click(confirm.role('button', await page.textOf('access.fullYes')).exact());
      await page.waitGone(confirm);
      await page.waitVisible(css('.hint').hasText(dontAskBody));
      equal(await page.count(css('.hint').hasText(askBody)), 0, 'the details of the other mode are still on screen');
      // In a narrow window no word of the levels runs off the page.
      await page.cdp.call('Emulation.setDeviceMetricsOverride', { width: 720, height: 700, deviceScaleFactor: 1, mobile: false });
      await page.waitFor('a narrow window', 'innerWidth === 720');
      await page.click(css('#set-permissions-pick'));
      await page.waitFor('the access menu whole inside the narrow page', MENU_INSIDE);
    },
  },
];
