// The pictures of a conversation in the real app: their bytes come from another origin, so only here is it proven that the
// screen may copy one, and that the arrows reach one that is out of sight.
import { copyFileSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { root } from '../driver/app.ts';
import { ensure, equal, noCli, startSettings, type Scenario } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';

const SHOWN = (name: string) => `!!document.querySelector('.viewer-img[alt="${name}"]')?.naturalWidth`;

export const scenarios: Scenario[] = [
  {
    name: 'pictures: right-click copies, a click enlarges and the arrows reach one out of sight',
    async run(ctx) {
      startSettings(ctx, 'en');
      const work = path.join(ctx.sandbox.dir, 'pictures');
      const folder = path.join(ctx.sandbox.data, 'conversations');
      mkdirSync(work, { recursive: true });
      mkdirSync(folder, { recursive: true });
      for (const name of ['one.png', 'two.png']) copyFileSync(path.join(root, 'docs/media/hero.png'), path.join(work, name));
      const text = `![One](one.png)\n\n${'A paragraph between them.\n\n'.repeat(60)}See [the first](one.png).\n\n![Two](two.png)`;
      writeFileSync(path.join(folder, 'pictures.json'), JSON.stringify({
        id: 'pictures', title: 'Two pictures', area: 'chat', sessions: {}, workingFolder: realpathSync(work), createdAt: 1, updatedAt: 2,
        messages: [{ id: 'answer', role: 'assistant', text, at: 2, status: 'done' }],
      }));
      const app = await ctx.launch(noCli());
      const { page } = app;
      await page.click(css('.list .item').hasText('Two pictures'));
      const two = css('.reply-media-picture-button img[alt="two.png"], .reply-media-picture-button img[alt="Two"]');
      await page.waitFor('the last picture', `[...document.querySelectorAll('.reply-media-picture-button img')].some((img) => img.naturalWidth)`);
      equal(await page.count(css('.reply-media-picture-button img')), 1, 'pictures drawn while the first is out of sight');
      // The person's own clipboard is never touched: what would be written is kept on the page.
      await page.eval(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write: async ([item]) => {
        const picture = await createImageBitmap(await item.getType('image/png'));
        window.copiedPicture = [picture.width, picture.height].join('x');
      } } }); void 0`);
      const size = await page.eval<string>(`(() => { const img = document.querySelector('.reply-media-picture-button img'); return [img.naturalWidth, img.naturalHeight].join('x'); })()`);
      await page.rightClick(two);
      await page.waitVisible(css('.cmenu [role=menuitem]'));
      await ctx.shot(app, 'pictures-menu');
      await page.click(css('.cmenu [role=menuitem]').hasText(await page.textOf('viewer.copy')));
      await page.waitFor('the copied picture', 'window.copiedPicture');
      equal(await page.eval<string>('window.copiedPicture'), size, 'the copy is the whole picture');
      await page.click(two);
      await page.waitFor('the viewer', SHOWN('Two'));
      await page.waitFor('the growth ends', "document.querySelector('.viewer-img').getAnimations().length === 0");
      await ctx.shot(app, 'pictures-viewer');
      await page.click(css('.viewer-img'));
      ensure(await page.eval("document.querySelector('.viewer-stage').scrollWidth > innerWidth"), 'the click enlarges it past the window');
      await ctx.shot(app, 'pictures-enlarged');
      await page.press('ArrowLeft');
      await page.waitFor('the picture out of sight', SHOWN('One'));
      await page.press('ArrowRight');
      await page.waitFor('the last one again', SHOWN('Two'));
      await page.press('Escape');
      await page.waitGone(css('.viewer'));
      await page.pressOn(css('.md a[data-file]'), 'Enter');
      await page.waitFor('the picture a link names', SHOWN('the first'));
      await page.press('ArrowRight');
      await page.waitFor('the picture after the link', SHOWN('Two'));
    },
  },
];
