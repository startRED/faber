// A loopback site for the browser pane, and the way to it (testkit/src/screen/browser_pane.rs `Fixture`, `open_browser_with`).
import { createServer } from 'node:http';
import type { Ctx, Opened } from './app.ts';
import { invoke, seedConversation, seedProject, startSettings } from './helpers.ts';
import { css, type Page } from './page.ts';
import type { Launch } from './sandbox.ts';

export type Site = { url: (path: string) => string; count: (path: string) => number; requests: () => string[]; close: () => void };

const PAGES: Record<string, [title: string, body: string, color: string, link: string]> = {
  '/one': ['Native fixture one', 'Native page one', '#f5b942', '/two'],
  '/two': ['Native fixture two', 'Native page two', '#397fbd', '/one'],
  // Asks for the microphone; the scenario reads the answer the page writes down.
  '/mic': ['Native fixture mic', 'Native page mic', '#ddd', '/one'],
};

/** The page the agent works on; `/agent-login` adds a password field. */
const agentPage = (login: boolean) => `<!doctype html><meta charset=utf-8><title>Agent fixture</title><style>body{margin:0;font:16px sans-serif}button,label{display:block;height:30px;margin:10px}#map{position:absolute;left:0;top:440px;width:400px;height:150px;background:#9cf}</style><button id=add>Add</button><button id=trap>1 2 3 4 5 6 7 8 9</button><label>Name <input id=name></label><button id=later>Later</button><button id=broken>Break</button><button id=popup>Popup</button>${login ? '<input type=password aria-label=Password>' : ''}<p id=out>Long words of the page</p><p id=hello></p><p id=late></p><div id=map></div><script>const say=(id,t)=>document.getElementById(id).textContent=t;let n=0,m=0,from=0;add.onclick=()=>say('out','added '+ ++n);trap.onclick=()=>say('out','trapped');document.getElementById('name').oninput=e=>say('hello','hello '+e.target.value);later.onclick=()=>setTimeout(()=>say('late','now it is here'),700);broken.onclick=()=>setTimeout(()=>{throw new Error('broke later')},2500);popup.onclick=()=>window.open('/popup?key=1');map.onmousedown=e=>from=e.clientX;map.onmouseup=e=>say('out',e.clientX===from?'map '+ ++m:'dragged '+(e.clientX-from));</script>`;

export async function startSite(): Promise<Site> {
  const seen: string[] = [];
  const count = (path: string) => seen.filter((p) => p === path).length;
  const server = createServer((request, response) => {
    const path = request.url ?? '/';
    seen.push(path);
    const known = PAGES[path];
    const [title, body, color, link] = known ?? ['Not found', 'Not found', '#ddd', '/one'];
    const page = path === '/agent' || path === '/agent-login' ? agentPage(path === '/agent-login')
      : `<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'><title>${title}</title><style>body{font:24px sans-serif;padding:32px;background:${color}}</style><h1>${body} · load ${count(path)}</h1><p id=storage-proof></p><script>if(location.pathname==='/one'){localStorage.setItem('faber-browser-proof','synthetic-conversation-one');document.querySelector('#storage-proof').textContent='storage: written'}else{document.querySelector('#storage-proof').textContent='storage: '+(localStorage.getItem('faber-browser-proof')??'absent')}</script><a href='${link}'>Next page</a><p id=mic-proof></p><script>if(location.pathname==='/mic'){const say=r=>document.querySelector('#mic-proof').textContent='mic: '+r;navigator.mediaDevices.getUserMedia({audio:true}).then(s=>{s.getTracks().forEach(t=>t.stop());say('granted')},e=>say(e.name))}</script>`;
    response.writeHead(known || path.startsWith('/agent') ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', connection: 'close' });
    response.end(page);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as { port: number };
  return { url: (path) => `http://127.0.0.1:${port}${path}`, count, requests: () => [...seen], close: () => server.close() };
}

/** A project conversation with the browser pane open on its empty page; `settings`: more than the usual ones. */
export async function openBrowser(ctx: Ctx, language: string, launch: Launch, settings: object = {}): Promise<Opened> {
  startSettings(ctx, language, settings);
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

export type Probe = {
  shown?: boolean; x?: number; y?: number; width?: number; height?: number; private?: boolean; owner?: string; picture?: string; hostMinimized?: boolean;
  page?: { url?: string; title?: string; text?: string; width?: number; height?: number };
};
export const probe = (page: Page, capture = false): Promise<Probe> => invoke<Probe>(page, 'test_site_probe', { capture });

/** A page being replaced or a browser just closed answers with an error, which a wait reads as "not yet". The engine
 * answers the shell's "the browser closed" as `error.host.badReply`. */
export const PROBE_GONE = ".catch(e=>{if(String(e).includes('browser closed')||e==='error.host.badReply')return false;throw e;})";

/** Waits until the pane shows the fixture's page `name`, `load` answers in when a count is given. */
export async function waitPage(page: Page, site: Site, name: string, load?: number): Promise<void> {
  const url = JSON.stringify(site.url(`/${name}`));
  const words = JSON.stringify(load === undefined ? `Native page ${name}` : `Native page ${name} · load ${load}`);
  await page.waitFor(`the pane to show ${name}${load === undefined ? '' : ` response ${load}`}`,
    `window.__faberInvoke('test_site_probe', {capture:false}).then(p => document.querySelector('.site-address')?.value === ${url} && !document.querySelector('.site-empty') && p.shown && p.page?.url === ${url} && p.page?.title === ${JSON.stringify(`Native fixture ${name}`)} && p.page?.text.includes(${words}))${PROBE_GONE}`)
    .catch(async (error: Error) => {
      throw new Error(`${error.message}; pane: ${JSON.stringify(await probe(page).catch(String))}; fixture requests: ${site.requests().join(', ')}`);
    });
  if (load !== undefined && site.count(`/${name}`) < load) throw new Error(`fixture did not receive /${name} response ${load}`);
}

export async function goTo(page: Page, url: string): Promise<void> {
  await page.fill(css('.site-address'), url);
  await page.pressOn(css('.site-address'), 'Enter');
}
