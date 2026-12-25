// Ported from testkit/src/screen/{thread_order,thread_scroll,mcp_servers}.rs.
import path from 'node:path';
import { fixtures } from '../driver/app.ts';
import { css, type Page } from '../driver/page.ts';
import { ask, ensure, equal, noCli, type Scenario, selectModel, setSize, startSettings } from '../driver/helpers.ts';

const recorded = (name: string) => ({ claude: 'fake' as const, recording: path.join(fixtures, 'claude', name) });

/** Words and tool steps stay in the order the agent produced them, visible. */
async function inOrder(page: Page): Promise<void> {
  const ordered = await page.eval(`(() => {
    const a = document.querySelector('article.ai');
    const parts = [...a.children].filter(e => e.matches('.md, .steps'));
    const words = (e, text) => e?.matches('.md') && e.innerText.includes(text) && e.checkVisibility() && !e.closest('details:not([open])');
    return parts.length === 5 && words(parts[0], 'First sentence.') && parts[1].matches('.steps:not(.one)') &&
      words(parts[2], 'Second sentence.') && parts[3].matches('.steps.one') && parts[3].innerText.includes('file3.txt') &&
      words(parts[4], 'Final answer.') && !a.querySelector('details.activity');
  })()`);
  equal(ordered, true, 'words and steps are missing, hidden, or out of order');
}

export const scenarios: Scenario[] = [
  {
    name: 'thread: words and tools stay in order while streaming and when done',
    async run(ctx) {
      startSettings(ctx, 'en');
      const { page } = await ctx.launch(recorded('thread-order.jsonl'));
      await selectModel(page, 'Claude Haiku');
      await ask(page, 'Show the work in order.');
      await page.waitFor('the final words while streaming',
        "document.querySelector('article.ai')?.textContent.includes('Final answer.') && !document.querySelector('article.ai .actions')");
      await inOrder(page);
      // The steps before the newest words fold into their count, one click away.
      await page.click(css('article.ai .steps-head'));
      await page.waitFor('the two tool rows', "document.querySelectorAll('article.ai .steps-list .step').length === 2");
      const tools = await page.eval<string[]>("[...document.querySelectorAll('article.ai .steps-list .step')].map(e => e.textContent)");
      ensure(tools[0]?.includes('file1.txt') && tools[1]?.includes('file2.txt'), `the grouped tools are out of order: ${tools.join(' | ')}`);
      await page.waitVisible(css('article.ai .actions'));
      await inOrder(page);
    },
  },
  {
    name: 'thread: opening a step pauses following until the end',
    async run(ctx) {
      startSettings(ctx, 'en');
      const { page } = await ctx.launch(recorded('thread-scroll.jsonl'));
      await setSize(page, 1280, 720);
      await selectModel(page, 'Claude Haiku');
      await ask(page, 'Write a long reply.');
      await page.waitVisible(css('article.ai .step-line'));
      await page.click(css('article.ai .step-line'));
      await page.waitFor('the step to open', "document.querySelector('article.ai .step-line')?.getAttribute('aria-expanded') === 'true'");
      await page.eval("window.__scrollProof = { top: document.querySelector('article.ai .step-line').getBoundingClientRect().top, height: document.querySelector('article.ai').getBoundingClientRect().height }; true");
      await page.waitFor('the streaming reply to grow by 600 pixels',
        "document.querySelector('article.ai').getBoundingClientRect().height >= window.__scrollProof.height + 600 && !document.querySelector('article.ai .actions')");
      const state = await page.eval<{ moved: number; below: number }>(`(() => {
        const row = document.querySelector('article.ai .step-line'), thread = document.querySelector('.thread');
        return { moved: Math.abs(row.getBoundingClientRect().top - window.__scrollProof.top), below: thread.scrollHeight - thread.scrollTop - thread.clientHeight };
      })()`);
      ensure(state.moved < 2, `the opened step moved while the reply grew: ${JSON.stringify(state)}`);
      ensure(state.below >= 40, `the thread jumped to the end: ${JSON.stringify(state)}`);
      await page.eval("(() => { const t = document.querySelector('.thread'); t.scrollTop = t.scrollHeight; t.dispatchEvent(new Event('scroll')); window.__followHeight = document.querySelector('article.ai').getBoundingClientRect().height; return true; })()");
      await page.waitFor('more words after returning to the end',
        "document.querySelector('article.ai').getBoundingClientRect().height >= window.__followHeight + 400 && !document.querySelector('article.ai .actions')");
      await page.waitFor('the thread to follow the new words', "(() => { const t = document.querySelector('.thread'); return t.scrollHeight - t.scrollTop - t.clientHeight < 2; })()");
      await page.waitVisible(css('article.ai .actions'));
    },
  },
  {
    name: 'mcp-servers: Tab and Space keep the keyboard on the same switch across saves',
    async run(ctx) {
      startSettings(ctx, 'en');
      const { page } = await ctx.launch(noCli());
      await page.waitFor('the keyboard fixture to load', '!!window.__faberMcpKeyboard');
      await page.eval('window.__faberMcpKeyboard.mount()');
      const kept = 'document.activeElement.dataset.keyboardOriginal';
      try {
        await page.press('Tab');
        equal(await page.eval('document.activeElement.id'), 'set-mcp-claude-0-switch', 'Tab reaches the catalog switch');
        await page.eval(`${kept} = 'true'`);
        for (const [count, enabled] of [[1, false], [2, true]] as const) {
          await page.press('Space');
          await page.waitFor('Space to send the saved choice', `document.querySelector('[data-mcp-keyboard]').dataset.saves === '${count}'`);
          equal(await page.eval(kept), 'true', 'focus stays during saving');
          equal(await page.eval("document.querySelector('[data-mcp-keyboard]').dataset.enabled"), String(enabled), 'Space reverses the choice');
          await page.eval('window.__faberMcpKeyboard.finishSave()');
          await page.waitFor('the save to finish', "!document.querySelector('[data-mcp-keyboard] [aria-busy=true]')");
          equal(await page.eval(kept), 'true', 'the original switch keeps focus after saving');
          equal(await page.eval('document.activeElement.checked'), enabled, 'the saved switch stays at the new value');
        }
      } finally {
        await page.eval('window.__faberMcpKeyboard.close()');
      }
    },
  },
];
