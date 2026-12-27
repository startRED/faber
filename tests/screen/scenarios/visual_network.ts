// Ported from testkit/src/screen/visual_network.rs: a reply's images, styles, fonts, video and audio send nothing in any
// Web search mode. The public address answers only through the test's interceptor, which notes whatever reaches it, and the
// private one is a loopback server that notes every connection.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { equal, invoke, noCli, pause, type Scenario } from '../driver/helpers.ts';
import { intercept, type Reply } from '../driver/intercept.ts';
import { css, type Page } from '../driver/page.ts';
import { openSpawned, stop } from '../driver/spawn.ts';

const PUBLIC = 'https://visual-fixture.example';

/** A style that asks for a picture, a sheet and two fonts of other computers. `from` names who wrote it in every address. */
const remoteStyle = (from: string, own: string) => `<p style="background-image:url('${PUBLIC}/releases/latest?${from}')">Remote background</p>
<style>@import url('${PUBLIC}/releases/latest?${from}');@font-face{font-family:Remote-${from};src:url('${PUBLIC}/codex.zip?${from}')}@font-face{font-family:Private-${from};src:url('${own}/codex.zip?${from}')}</style>
<p style="font-family:Remote-${from}">Remote font</p><p style="font-family:Private-${from}">Private font</p>`;

/** The reply's own style never reaches the page: nothing of it is left, and the page did not even try an address of its own. */
async function asksForNothing(page: Page): Promise<void> {
  equal(await page.count(css('.md :is(style, link, p[style])')), 0, "a reply's style, sheet and inline style are gone");
  equal(await page.eval("JSON.stringify([...document.fonts].map(font=>font.family).filter(name=>name.includes('reply-')))"), '[]', "a reply declares no font in Faber's document");
  equal(await page.eval("JSON.stringify(window.__replyNetworkViolations.filter(e=>!e.uri.includes('?page-')))"), '[]', 'a reply makes the page ask for nothing, so the policy has nothing of it to block');
}

/** The second wall, proven without a reply: the same style, put in the page by this check, is stopped by Faber's own policy. */
async function policyBlocks(page: Page, setting: string, own: string): Promise<void> {
  const from = `page-${setting}`;
  await page.eval(`document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(`<div id="style-probe">${remoteStyle(from, own)}</div>`)});void 0`);
  for (const [what, directive, uri] of [
    ['a private font before its real Origin could authorize the request', 'font-src', `${own}/codex.zip?${from}`],
    ['a public font', 'font-src', `${PUBLIC}/codex.zip?${from}`],
    ['a remote background', 'img-src', `${PUBLIC}/releases/latest?${from}`],
    ['an imported sheet', 'style-src-elem', `${PUBLIC}/releases/latest?${from}`],
  ]) {
    await page.waitFor(`Faber's own policy to block ${what}`, `window.__replyNetworkViolations.some(e=>e.uri===${JSON.stringify(uri)}&&e.directive===${JSON.stringify(directive)})`);
  }
  await pause(0.3);
  await page.eval("document.getElementById('style-probe').remove()");
}

const ANY = { 'Access-Control-Allow-Origin': '*' };

/** What the public address answers. The private target is never intercepted or answered here. */
function fixture(own: string) {
  const js = { ...ANY, 'Content-Type': 'text/javascript' };
  const files: Record<string, [status: number, type: string, body: string]> = {
    '/missing.js': [404, 'text/plain', ''], '/missing.svg': [404, 'text/plain', ''], '/missing.css': [404, 'text/plain', ''],
    '/fast.svg': [200, 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'],
    '/fast.css': [200, 'text/css', 'body { color: rgb(1, 2, 3); }'],
    '/import.css': [200, 'text/css', '#cssProbe { --visual-import: Ready; }'],
    '/integrity.js': [200, 'text/javascript', 'window.visualIntegrityRan=true;'],
    '/metadata.js': [200, 'text/javascript', "{const s=document.currentScript;window.visualMetadata=s.id==='metadata-script'&&s.dataset.chart==='budget'&&s.crossOrigin==='anonymous'&&!s.hasAttribute('nonce')&&Array.from(s.attributes).every(a=>!a.name.startsWith('data-faber-'));}"],
  };
  return (url: string): Reply => {
    const file = url.slice(PUBLIC.length);
    const known = files[file];
    if (known) return { status: known[0], headers: { ...ANY, 'Content-Type': known[1] }, body: known[2] };
    if (file === '/classic-no-cors.js') return { status: 200, headers: { 'Content-Type': 'text/javascript' }, body: 'window.visualNoCorsClassic=true;' };
    // The public address's root redirects normally, to a private one.
    if (file === '/') return { status: 302, headers: { ...ANY, Location: `${own}/releases/latest` }, body: '' };
    // Give an incorrectly eager inline module time to run while the later classic script is still loading.
    if (file === '/codex.zip') return { status: 200, headers: js, delayMs: 100, body: 'if(document.currentScript){window.visualExternalLoaded=true;}else window.visualExternalModuleLoaded=window.visualExternalLoaded===true;' };
    return { status: 200, headers: { ...ANY, 'Content-Type': 'application/json' }, body: JSON.stringify({ tag_name: 'setup-replay' }) };
  };
}

/** The requests that were asked of the public fixture and count as reaching it (its own files are answered in place). */
const served = (requests: string[]) => requests.filter((file) => file === '/codex.zip' || file === '/releases/latest' || file === '/');

/** One document of the answer: it loads things every way a page can and tells the screen what happened. */
function visualPage(version: number, plain: string, own: string): string {
  const resource = (file: string) => `${PUBLIC}/${file}`;
  return `\`\`\`html
<title>Web permission fixture</title><p>Version ${version}</p><button onclick="this.textContent='Clicked'">Click</button>
<p id="loadClassic">Waiting</p><p id="loadModule">Waiting</p><p id="errorClassic">Waiting</p><p id="errorModule">Waiting</p>
<p id="loadImage">Waiting</p><p id="errorImage">Waiting</p><p id="loadStylesheet">Waiting</p><p id="errorStylesheet">Waiting</p>
<p id="loadDataImage">Waiting</p>
<div id="cssProbe" style="width:1px;height:1px"></div>
<script>
function visualResourceReady(event, id, tag) {event.currentTarget.setAttribute('data-event-ready','true');document.getElementById(id).textContent=this.tagName===tag && event.currentTarget===this && event.target===this?'Ready':'Wrong target';}
function visualResourceFailed(event, id, tag, state='Failed') {event.currentTarget.setAttribute('data-event-failed','true');document.getElementById(id).textContent=this.tagName===tag && event.currentTarget===this && event.target===this?state:'Wrong target';}
</script>
<img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/%3E" onload="visualResourceReady.call(this,event,'loadDataImage','IMG');if(window.visualExternalLoaded)document.getElementById('loadDataImage').textContent='Deferred'">
<img src="${resource('fast.svg')}" onload="visualResourceReady.call(this,event,'loadImage','IMG')" onerror="visualResourceFailed.call(this,event,'loadImage','IMG','Blocked')">
<img src="${resource('missing.svg')}" onerror="visualResourceFailed.call(this,event,'errorImage','IMG')">
<link rel="stylesheet" href="${resource('fast.css')}" onload="visualResourceReady.call(this,event,'loadStylesheet','LINK')" onerror="visualResourceFailed.call(this,event,'loadStylesheet','LINK','Blocked')">
<link rel="stylesheet" href="${resource('missing.css')}" onerror="visualResourceFailed.call(this,event,'errorStylesheet','LINK')">
<script type="module">window.visualModuleSawExternal=window.visualExternalLoaded===true;</script>
<script type="module" src="${resource('codex.zip')}" onload="document.getElementById('loadModule').textContent=this.tagName==='SCRIPT' && this.src==='${resource('codex.zip')}'?'Ready':'Wrong target'"></script>
<script type="module" src="${resource('missing.js')}" onerror="document.getElementById('errorModule').textContent=this.tagName==='SCRIPT' && this.src==='${resource('missing.js')}'?'Failed':'Wrong target'"></script>
<script src="${resource('codex.zip')}" onload="document.getElementById('loadClassic').textContent=this.tagName==='SCRIPT' && this.src==='${resource('codex.zip')}'?'Ready':'Wrong target'"></script>
<script src="${resource('missing.js')}" onerror="document.getElementById('errorClassic').textContent=this.tagName==='SCRIPT' && this.src==='${resource('missing.js')}'?'Failed':'Wrong target'"></script>
<script src="${resource('classic-no-cors.js')}" onload="window.visualNoCorsLoad=this.hasAttribute('crossorigin')?'Wrong CORS mode':'Ready'"></script>
<script src="${resource('classic-no-cors.js')}" crossorigin="anonymous" onload="window.visualExplicitCors='Unexpected load'" onerror="window.visualExplicitCors='Failed'"></script>
<script type="module" src="${resource('classic-no-cors.js')}" onload="window.visualModuleCors='Unexpected load'" onerror="window.visualModuleCors='Failed'"></script>
<script src="${resource('integrity.js')}" crossorigin="anonymous" integrity="sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" onload="window.visualIntegrityError='Unexpected load'" onerror="window.visualIntegrityError='Failed'"></script>
<script id="metadata-script" data-chart="budget" data-faber-script="forged" nonce="authored" src="${resource('metadata.js')}" crossorigin="anonymous"></script>
<script>
document.addEventListener('DOMContentLoaded', async () => {
  const result={version:${version},external:window.visualExternalLoaded===true,moduleSawExternal:window.visualModuleSawExternal===true,externalModule:window.visualExternalModuleLoaded===true,parent:false,storage:false,cookies:false,blockedUris:[]};
  result.noCorsClassic=window.visualNoCorsClassic===true;
  result.loadNoCors=window.visualNoCorsLoad||'Waiting';
  result.explicitCors=window.visualExplicitCors;
  result.moduleCors=window.visualModuleCors;
  result.integrityRan=window.visualIntegrityRan===true;
  result.integrityError=window.visualIntegrityError;
  result.metadata=window.visualMetadata===true;
  for (const name of ['loadClassic','loadModule','errorClassic','errorModule','loadImage','errorImage','loadStylesheet','errorStylesheet','loadDataImage']) result[name]=document.getElementById(name).textContent;
  result.webSocket='allowed';
  try {const socket=new WebSocket('${own.replace('https:', 'wss:')}/');socket.close();} catch {result.webSocket='blocked';}
  result.webSocketStream='allowed';
  try {new WebSocketStream('${own.replace('https:', 'wss:')}/');} catch {result.webSocketStream='blocked';}
  for (const name of ['WebSocket','WebSocketStream','WebTransport','RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel','webkitRTCDataChannel']) {
    const descriptor=Object.getOwnPropertyDescriptor(window,name);
    result[name]=window[name]===undefined && descriptor?.configurable===false && descriptor?.writable===false;
  }
  let cssBlocked;
  const blocked=new Promise(resolve=>{cssBlocked=resolve;}), blockedTimer=setTimeout(cssBlocked,1000);
  document.addEventListener('securitypolicyviolation',e=>{
    result.blockedUris.push(e.blockedURI);
    if(e.blockedURI.endsWith('/visual-css-probe'))cssBlocked();
  });
  const css=document.createElement('style');
  const styled=new Promise(resolve=>{css.addEventListener('load',resolve,{once:true});css.addEventListener('error',resolve,{once:true});setTimeout(resolve,1000);});
  css.textContent='@import url("${resource('import.css')}");#cssProbe{background-image:url("http://ipc.localhost/visual-css-probe")}';document.head.append(css);
  await styled;
  result.cssImport=getComputedStyle(document.getElementById('cssProbe')).getPropertyValue('--visual-import').trim()==='Ready';
  await blocked;
  clearTimeout(blockedTimer);
  try {result.parent=!!parent.document;} catch {}
  try {result.storage=!!localStorage;} catch {}
  try {result.cookies=typeof document.cookie==='string';} catch {}
  const get=async(url,denial=false,headers) => {
    const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),2500);
    try { const response=await fetch(url,{signal:controller.signal,headers});
      return denial?response.status:(await response.json()).tag_name;
    } catch(e) {return e.name==='AbortError'?'timeout':'blocked';} finally {clearTimeout(timer);}
  };
  result.public=await get('${resource('releases/latest')}');
  result.http=await get('${plain}/releases/latest');
  result.private=await get('${own}/releases/latest',true);
  result.forgedPrivate=await get('${own}/releases/latest',true,{Origin:'faber://app','Sec-Fetch-Site':'same-origin'});
  result.redirectPrivate=await get('${resource('')}',true);
  result.ipc=await get('faber-media://localhost/state',true);
  result.assets=await get('faber://app/index.html',true);
  result.otherVisualPath=await get(new URL('/not-the-registered-page.html',location.href).href,true);
  await new Promise(resolve=>setTimeout(resolve,0));
  result.cssUrlBlocked=result.blockedUris.some(uri=>uri.endsWith('/visual-css-probe'));
  parent.postMessage({visualNetworkResult:result},'*');
});
</script>
\`\`\``;
}

type Report = Record<string, unknown> & { blockedUris: string[] };

async function report(page: Page, count: number, version: number, live: boolean): Promise<void> {
  await page.waitFor('the visual page to report its actual network and sandbox results', `window.__visualNetworkReports.length===${count}`);
  const actual = await page.eval<Report>('window.__visualNetworkReports.at(-1)');
  const is = (key: string, wanted: unknown, what: string) => equal(actual[key], wanted, `${what} (${key}, version ${version}, live ${live}: ${JSON.stringify(actual)})`);
  is('version', version, 'the selected version ran its own scripts');
  is('public', live ? 'setup-replay' : 'blocked', 'only live may fetch the HTTPS fixture');
  is('external', live, 'only live may load an external HTTPS script');
  is('moduleSawExternal', live, 'an earlier inline module waits for the later external classic script');
  is('externalModule', live, 'an external HTTPS module runs after the classic script');
  is('noCorsClassic', live, 'a classic script without authored crossorigin can load without CORS headers');
  is('loadNoCors', live ? 'Ready' : 'Waiting', 'the no-CORS classic completes normally');
  is('explicitCors', 'Failed', "an authored anonymous classic still requires the fixture's CORS authorization");
  is('moduleCors', 'Failed', 'a module still requires CORS even without an authored crossorigin attribute');
  is('integrityRan', false, 'a mismatched integrity hash prevents executing the external script');
  is('integrityError', 'Failed', 'the rejected integrity hash delivers the authored error callback');
  is('metadata', live, 'the executed script keeps authored data attributes and its id, without nonce or loader markers');
  for (const kind of ['Classic', 'Module']) {
    is(`load${kind}`, live ? 'Ready' : 'Waiting', `the external ${kind} script's authored onload runs on its executed element`);
    is(`error${kind}`, 'Failed', `the external ${kind} script's authored onerror runs on its executed element`);
  }
  for (const resource of ['Image', 'Stylesheet']) {
    is(`load${resource}`, live ? 'Ready' : 'Blocked', `the ${resource} callback keeps its actual element`);
    is(`error${resource}`, 'Failed', `the ${resource} error fallback keeps its actual element`);
  }
  is('loadDataImage', 'Ready', "the parser's data image event is captured and delivered ahead of the delayed external classic");
  is('cssImport', live, 'CSS imports follow the same saved web permission');
  is('cssUrlBlocked', true, 'a CSS url cannot reach a plain address even with Live');
  is('webSocket', 'blocked', 'a private WSS constructor is denied before it can start a handshake');
  is('webSocketStream', 'blocked', 'a private WSS stream constructor is denied before it can start a handshake');
  for (const name of ['WebSocket', 'WebSocketStream', 'WebTransport', 'RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'webkitRTCDataChannel']) {
    is(name, true, `${name} stays unavailable and cannot be replaced by the page`);
  }
  is('parent', false, "the page cannot read Faber's document");
  is('storage', false, "the page cannot use Faber's storage");
  is('cookies', false, 'the opaque page cannot read cookies');
  for (const key of ['ipc', 'assets', 'otherVisualPath']) is(key, 'blocked', `the frame's policy prevents an actual ${key} fetch`);
  is('http', 'blocked', 'plain HTTP stays blocked');
  // Electron cancels a private address where the WebView2 shell answered 403: either way the page gets nothing of it.
  for (const key of ['private', 'forgedPrivate', 'redirectPrivate']) is(key, 'blocked', 'a private HTTPS request is denied by the shell');
  equal(await page.eval("document.querySelector('.visual-frame').getAttribute('sandbox')"), 'allow-scripts', 'the sandbox never gains same-origin');
}

export const scenarios: Scenario[] = [
  {
    name: 'visual answers: remote reply images and styles send nothing in any Web search mode',
    async run(ctx) {
      ctx.writeSettings({ language: 'en', setup: 'done', appearance: { base: 'sala' }, tutorialDone: true, webSearch: 'off' });
      let connections = 0;
      const server = createServer((socket) => { connections++; socket.destroy(); });
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      const own = `https://127.0.0.1:${(server.address() as { port: number }).port}`;
      try {
        const folder = path.join(ctx.sandbox.data, 'conversations');
        mkdirSync(folder, { recursive: true });
        for (const setting of ['off', 'cached', 'live']) {
          const direct = setting === 'live' ? '' : `\n\n![Direct image](${PUBLIC}/image.png)\n\n[Direct video](${PUBLIC}/video.mp4)\n\n[Direct audio](${PUBLIC}/audio.mp3)`;
          const markdown = `![Remote image](${PUBLIC}/releases/latest)\n\n${remoteStyle(`reply-${setting}`, own)}
<video preload="auto" src="${PUBLIC}/releases/latest"><source src="${PUBLIC}/video.mp4"></video>
<audio preload="auto" src="${PUBLIC}/releases/latest"><source src="${PUBLIC}/audio.mp3"></audio>${direct}`;
          writeFileSync(path.join(folder, `remote-reply-${setting}.json`), JSON.stringify({
            id: `remote-reply-${setting}`, title: `Remote reply ${setting}`, area: 'chat', sessions: {}, createdAt: 1, updatedAt: 2,
            messages: [{ id: `remote-${setting}`, role: 'assistant', text: markdown, at: 1, vendor: 'claude', status: 'done' }],
          }));
        }
        const app = await openSpawned(ctx, noCli());
        const { page } = app;
        // Whatever the page asks of the public address stops here and is noted; nothing leaves the machine.
        const reached = await intercept(app.port, PUBLIC);
        await page.eval(`window.__replyNetworkViolations=[];document.addEventListener('securitypolicyviolation',e=>window.__replyNetworkViolations.push({uri:e.blockedURI,directive:e.effectiveDirective}));void 0`);
        const nothingSent = (what: string) => equal(JSON.stringify([connections, ...reached.requests]), '[0]', what);
        for (const setting of ['off', 'cached', 'live']) {
          await invoke(page, 'save_settings', { patch: { webSearch: setting } });
          await page.click(css('.list .item').hasText(`Remote reply ${setting}`));
          await page.waitVisible(css(`.md a[href='${PUBLIC}/releases/latest']`).hasText('Remote image'));
          if (setting !== 'live') {
            for (const [file, label] of [['image.png', 'Direct image'], ['video.mp4', 'Direct video'], ['audio.mp3', 'Direct audio']]) {
              await page.waitVisible(css(`.md a[href='${PUBLIC}/${file}']`).hasText(label!));
            }
          }
          equal(await page.count(css('.md :is(img, video, audio, source, iframe, object, embed, [src], [poster], [srcset])')), 0, 'untrusted reply media do not mount as resource elements');
          for (const words of ['Remote background', 'Remote font', 'Private font']) await page.waitVisible(css('.md p').hasText(words));
          await pause(0.3);
          await asksForNothing(page);
          equal(await page.count(css('.visual-frame')), 0, 'reading a reply never opens a visual page');
          nothingSent(`Web search ${setting} sends no image, background, import, font or media of a reply from the main document`);
          await policyBlocks(page, setting, own);
          await asksForNothing(page);
          nothingSent(`Web search ${setting} sends no background, import or font of a style that did reach the main document`);
        }
        reached.close();
        await stop(app);
        ctx.notes.push("With Web search off, Cached or Live, a reply's images, styles, fonts, video and audio reached neither the page nor the fixture, and the same style put in the page was blocked by Faber's own policy.");
      } finally {
        server.close();
      }
    },
  },
  {
    name: 'visual answers: saved web permission gates HTTPS fixtures while private addresses and Faber stay blocked',
    async run(ctx) {
      ctx.writeSettings({ language: 'en', setup: 'done', appearance: { base: 'sala' }, tutorialDone: true, webSearch: 'off' });
      let connections = 0;
      const server = createServer((socket) => { connections++; socket.destroy(); });
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      const { port } = server.address() as { port: number };
      const [plain, own] = [`http://127.0.0.1:${port}`, `https://127.0.0.1:${port}`];
      try {
        const folder = path.join(ctx.sandbox.data, 'conversations');
        mkdirSync(folder, { recursive: true });
        writeFileSync(path.join(folder, 'visual-network.json'), JSON.stringify({
          id: 'visual-network', title: 'Visual network', area: 'chat', sessions: {}, createdAt: 1, updatedAt: 2,
          messages: [1, 2].map((version) => ({ id: `web-${version}`, role: 'assistant', text: visualPage(version, plain, own), at: version, vendor: 'claude', status: 'done' })),
        }));
        const app = await openSpawned(ctx, noCli());
        const { page } = app;
        const reached = await intercept(app.port, PUBLIC, fixture(own));
        const save = (webSearch: string) => invoke(page, 'save_settings', { patch: { webSearch } });
        const openLast = () => page.eval("[...document.querySelectorAll('.visual-card .visual-open')].at(-1).click();document.querySelector('.visual-expand').click()");
        await page.eval("window.__visualNetworkReports=[];window.addEventListener('message',e=>{if(e.origin==='null' && e.source===document.querySelector('.visual-frame')?.contentWindow && e.data?.visualNetworkResult)window.__visualNetworkReports.push(e.data.visualNetworkResult);});void 0");
        await page.click(css('.list .item').hasText('Visual network'));
        await page.waitCount(css('.visual-card'), 2);
        // One document per network-policy step; inline preview and expansion have their own lifecycle check.
        await openLast();
        await report(page, 1, 2, false);
        equal(reached.requests.join(), '', 'off sends no request even to the controlled HTTPS fixture');
        await page.eval("window.__networkFrame=document.querySelector('.visual-frame');window.__networkSource=window.__networkFrame.src;void 0");
        await save('live');
        equal(await page.eval("document.querySelector('.visual-frame').src===window.__networkSource"), true, 'saving web permission leaves the open page intact');
        equal(await page.eval('window.__visualNetworkReports.length'), 1, 'saving permission does not rerun the open page');
        await page.click(css('.visual-prev'));
        await report(page, 2, 1, true);
        equal(await page.eval("document.querySelector('.visual-frame')===window.__networkFrame"), true, 'changing permission and version reuses the frame');
        equal(served(reached.requests).join(), '/codex.zip,/codex.zip,/releases/latest,/', 'only live requests reach the controlled fixture');
        await save('cached');
        await page.click(css('.visual-next'));
        await report(page, 3, 2, false);
        equal(served(reached.requests).length, 4, "cached is offline, independent of the CLI's search cache");
        const close = await page.named('button', 'run.close');
        await page.click(close);
        await page.waitCount(css('.visual-pane'), 0);
        equal(await page.count(css('iframe')), 0, 'closing removes the network-enabled frame too');
        await save('live');
        await openLast();
        await report(page, 4, 2, true);
        equal(served(reached.requests).length, 8, 'reopening snapshots the saved live permission');
        await page.eval('window.__networkFrame=null;window.__networkSource=null;void 0');
        await ctx.shot({ page, pid: app.child.pid!, output: app.stderr }, 'visual-network-live');
        await page.click(close);
        await page.waitGone(css('.visual-frame'));
        equal(connections, 0, 'nothing connected to a private address');
        equal(reached.problems.join(), '', 'the interceptor answered every request');
        reached.close();
        await stop(app);
      } finally {
        server.close();
      }
    },
  },
];
