// A loopback site for the browser pane, and the way to it (testkit/src/screen/browser_pane.rs `Fixture`, `open_browser_with`).
import { createServer } from 'node:http';
import type { Ctx, Opened } from './app.ts';
import { invoke, seedConversation, seedProject, startSettings } from './helpers.ts';
import { css, type Page } from './page.ts';
import type { Launch } from './sandbox.ts';

export type Site = { url: (path: string) => string; close: () => void };

const PAGES: Record<string, [title: string, body: string, color: string]> = {
  '/one': ['Native fixture one', 'Native page one', '#f5b942'],
  // Asks for the microphone; the scenario reads the answer the page writes down.
  '/mic': ['Native fixture mic', 'Native page mic', '#ddd'],
};

export async function startSite(): Promise<Site> {
  const loads = new Map<string, number>();
  const server = createServer((request, response) => {
    const path = request.url ?? '/';
    const load = (loads.get(path) ?? 0) + 1;
    loads.set(path, load);
    const [title, body, color] = PAGES[path] ?? ['Not found', 'Not found', '#ddd'];
    const page = `<!doctype html><meta charset=utf-8><title>${title}</title><style>body{font:24px sans-serif;padding:32px;background:${color}}</style><h1>${body} · load ${load}</h1><p id=mic-proof></p><script>if(location.pathname==='/mic'){const say=r=>document.querySelector('#mic-proof').textContent='mic: '+r;navigator.mediaDevices.getUserMedia({audio:true}).then(s=>{s.getTracks().forEach(t=>t.stop());say('granted')},e=>say(e.name))}</script>`;
    response.writeHead(PAGES[path] ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', connection: 'close' });
    response.end(page);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as { port: number };
  return { url: (path) => `http://127.0.0.1:${port}${path}`, close: () => server.close() };
}

/** A project conversation with the browser pane open on its empty page. */
export async function openBrowser(ctx: Ctx, language: string, launch: Launch): Promise<Opened> {
  startSettings(ctx, language);
  seedProject(ctx, 'Browser proof');
  seedConversation(ctx, '6f2c0000-0000-4000-8000-0000000000b1', 'Browser proof', 'demo', 1_790_000_000_000);
  seedConversation(ctx, '6f2c0000-0000-4000-8000-0000000000b2', 'Other fixture', 'demo', 1_790_000_000_100);
  const app = await ctx.launch(launch);
  const { page } = app;
  await page.click((await page.named('button', 'area.projects')).exact());
  await page.click(css('.prow .item').hasText('Browser proof'));
  await page.click(css('.proj-chats .item').hasText('Browser proof'));
  await page.waitVisible(css('article').hasText('Browser proof: the answer'));
  await page.click(css('.pane-site'));
  await page.waitVisible(css('.site-address'));
  return app;
}

export type Probe = { shown?: boolean; page?: { url?: string; title?: string; text?: string } };
export const probe = (page: Page): Promise<Probe> => invoke<Probe>(page, 'test_site_probe', { capture: false });

export async function goTo(page: Page, url: string): Promise<void> {
  await page.fill(css('.site-address'), url);
  await page.pressOn(css('.site-address'), 'Enter');
}
