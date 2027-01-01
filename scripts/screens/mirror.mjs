// The mirror: the real Faber screen in any browser, for a person or an AI agent to see, click, type and compare with the
// design boards. It runs the app hidden in a sandbox (scripts/app.mjs: a data folder of its own, the stand-in CLI instead
// of every AI) and serves its screen on loopback only.
//
//   node scripts/screens/mirror.mjs [--seed work|ready|empty] [--port 4320] [--lang pt-BR] [--size 1440x900|1920x1080] [--no-build]
//                           [--recording mirror/run.jsonl]  (what the fake Claude answers a message with; default claude/chat.jsonl)
//   node scripts/screens/mirror.mjs shot <file.png> [--port 4320]              (the running mirror's screen, as a PNG)
//   node scripts/screens/mirror.mjs compare <board.png> <out.png> [--port 4320] (board | app | differences, side by side)
//
// API (http://127.0.0.1:<port>): GET / (live screen), GET /shot.png, GET /frame.jpg, GET /state, GET /log; POST JSON to /click
// {selector} or {x,y}, /type {text}, /key {key, modifiers}, /wheel {x,y,deltaX,deltaY}, /eval {expression}, /resize {w,h},
// /reset, /compare (body: a PNG), /quit, and /mouse and /keyevent (raw DevTools input, used by the page).
// Docs: docs/dev/mirror.md.
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, launch, resize, SEEDS } from '../app.mjs';

/** The command line, checked: every value is known before anything is built or started. */
export function parseArgs(argv) {
  const opts = { cmd: 'serve', files: [], seed: 'work', port: 4320, lang: 'pt-BR', size: { w: 1440, h: 900 }, build: true };
  const rest = [...argv];
  if (rest[0] === 'shot' || rest[0] === 'compare') opts.cmd = rest.shift();
  while (rest.length) {
    const arg = rest.shift();
    const value = () => {
      if (!rest.length) throw new Error(`${arg} needs a value`);
      return rest.shift();
    };
    if (arg === '--seed') opts.seed = value();
    else if (arg === '--port') opts.port = Number(value());
    else if (arg === '--lang') opts.lang = value();
    else if (arg === '--size') {
      const m = /^(\d{3,4})x(\d{3,4})$/.exec(value());
      if (!m) throw new Error('--size is WIDTHxHEIGHT, such as 1440x900');
      opts.size = { w: Number(m[1]), h: Number(m[2]) };
    } else if (arg === '--no-build') opts.build = false;
    else if (arg === '--recording') opts.recording = value();
    else if (arg.startsWith('--')) throw new Error(`unknown option ${arg}`);
    else opts.files.push(arg);
  }
  if (!SEEDS.includes(opts.seed)) throw new Error(`--seed is one of ${SEEDS.join(', ')}`);
  if (!Number.isInteger(opts.port) || opts.port < 1024 || opts.port > 65535) throw new Error('--port is a number from 1024 to 65535');
  if (!/^[a-z]{2}(-[A-Z]{2})?$/.test(opts.lang)) throw new Error('--lang is a language code such as pt-BR');
  if (opts.recording !== undefined && !/^(claude|mirror)\/[a-z0-9-]+\.jsonl$/.test(opts.recording)) throw new Error('--recording is a fake Claude turn under tests/fixtures, such as mirror/run.jsonl');
  const want = { serve: 0, shot: 1, compare: 2 }[opts.cmd];
  if (opts.files.length !== want) throw new Error(`${opts.cmd} takes ${want} file${want === 1 ? '' : 's'}`);
  return opts;
}

/** Only this PC's own pages may talk to the mirror: the Host must be loopback (no DNS rebinding) and so must any Origin. */
export function loopbackRequest(headers, port) {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!hosts.includes(headers.host ?? '')) return false;
  return headers.origin === undefined || hosts.some((h) => headers.origin === `http://${h}`);
}

/** The page's own script: draws the screen as fast as frames come and sends every mouse and key event to the app. */
const PAGE = `<!doctype html><meta charset="utf-8"><title>Faber mirror</title>
<style>body{margin:0;background:#111;color:#aaa;font:12px system-ui}#bar{padding:4px 8px}img{display:block;outline:none}</style>
<div id="bar">Faber mirror: click the screen, then type. <span id="info"></span></div><img id="s" tabindex="0" draggable="false">
<script>
const img = document.getElementById('s'), info = document.getElementById('info');
const post = (path, body) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
let last;
(async function frames() {
  for (;;) {
    try {
      const r = await fetch('/frame.jpg', { cache: 'no-store' });
      if (r.ok) { const url = URL.createObjectURL(await r.blob()); img.src = url; if (last) URL.revokeObjectURL(last); last = url; info.textContent = ''; }
      else info.textContent = await r.text();
    } catch { info.textContent = 'mirror stopped'; await new Promise((d) => setTimeout(d, 1000)); }
    await new Promise((d) => setTimeout(d, 40));
  }
})();
const mods = (e) => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
const at = (e) => { const r = img.getBoundingClientRect(); return { x: (e.clientX - r.left) * img.naturalWidth / r.width, y: (e.clientY - r.top) * img.naturalHeight / r.height }; };
const button = (e) => ['left', 'middle', 'right'][e.button] ?? 'none';
let moving = null, busy = false;
async function move() { if (busy || !moving) return; busy = true; const m = moving; moving = null; await post('/mouse', m).catch(() => {}); busy = false; move(); }
img.addEventListener('mousemove', (e) => { moving = { type: 'mouseMoved', ...at(e), buttons: e.buttons, button: e.buttons & 1 ? 'left' : 'none', modifiers: mods(e) }; move(); });
img.addEventListener('mousedown', (e) => { img.focus(); e.preventDefault(); post('/mouse', { type: 'mousePressed', ...at(e), button: button(e), buttons: e.buttons, clickCount: e.detail || 1, modifiers: mods(e) }); });
img.addEventListener('mouseup', (e) => post('/mouse', { type: 'mouseReleased', ...at(e), button: button(e), clickCount: e.detail || 1, modifiers: mods(e) }));
img.addEventListener('contextmenu', (e) => e.preventDefault());
img.addEventListener('wheel', (e) => { e.preventDefault(); post('/mouse', { type: 'mouseWheel', ...at(e), deltaX: e.deltaX, deltaY: e.deltaY, modifiers: mods(e) }); }, { passive: false });
for (const kind of ['keydown', 'keyup']) img.addEventListener(kind, (e) => {
  e.preventDefault();
  const plain = !(e.ctrlKey || e.altKey || e.metaKey);
  const text = kind === 'keydown' && plain ? (e.key.length === 1 ? e.key : e.key === 'Enter' ? '\\r' : undefined) : undefined;
  post('/keyevent', { type: kind === 'keyup' ? 'keyUp' : text ? 'keyDown' : 'rawKeyDown', key: e.key, code: e.code, windowsVirtualKeyCode: e.keyCode, modifiers: mods(e), text });
});
img.addEventListener('paste', (e) => post('/type', { text: e.clipboardData.getData('text') }));
</script>`;

/** Board | app | differences (the app greyed, every pixel that differs from the board in red), drawn inside the app's
 *  own page so no image library is needed. Returns the PNG and the share of pixels that differ. */
export function compareScript(board, shot) {
  return `(async () => {
  const bytes = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
  const [a, b] = await Promise.all([${JSON.stringify(board)}, ${JSON.stringify(shot)}].map((s) => createImageBitmap(new Blob([bytes(s)], { type: 'image/png' }))));
  const w = b.width, h = b.height, c = new OffscreenCanvas(w * 3, h), g = c.getContext('2d');
  g.drawImage(a, 0, 0, w, h);
  g.drawImage(b, w, 0);
  const pa = g.getImageData(0, 0, w, h).data, pb = g.getImageData(w, 0, w, h).data, out = g.createImageData(w, h);
  let differ = 0;
  for (let i = 0; i < pa.length; i += 4) {
    const d = Math.abs(pa[i] - pb[i]) + Math.abs(pa[i + 1] - pb[i + 1]) + Math.abs(pa[i + 2] - pb[i + 2]);
    const grey = (pb[i] + pb[i + 1] + pb[i + 2]) / 9;
    if (d > 48) differ++;
    out.data.set(d > 48 ? [255, 48, 48, 255] : [grey, grey, grey, 255], i);
  }
  g.putImageData(out, w * 2, 0);
  const png = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
  let s = '';
  for (let i = 0; i < png.length; i += 0x8000) s += String.fromCharCode(...png.subarray(i, i + 0x8000));
  return { png: btoa(s), differ: differ / (w * h), board: [a.width, a.height], app: [w, h] };
})()`;
}

async function serve(opts) {
  if (opts.build) build();
  let size = opts.size;
  let app;
  let stopping = false;
  const start = async () => {
    const mine = (app = await launch({ seed: opts.seed, lang: opts.lang, size, ...(opts.recording ? { recording: opts.recording } : {}) }));
    // Only the app in use ending by itself stops the mirror; the one a reset ends does not.
    mine.child.once('exit', () => app === mine && !stopping && (console.error(`the app ended by itself. ${mine.output()}`), process.exit(1)));
  };
  await start();

  const call = (method, params) => app.cdp.call(method, params);
  const capture = async (format, quality) => Buffer.from((await call('Page.captureScreenshot', { format, ...(quality ? { quality } : {}) })).data, 'base64');
  const mouse = (params) => call('Input.dispatchMouseEvent', { button: 'none', ...params });
  const stop = async (code = 0) => {
    if (stopping) return;
    stopping = true;
    server.close();
    for (const problem of (await app?.stop()) ?? []) console.error(problem);
    process.exit(code);
  };
  const routes = {
    'GET /': async () => [200, 'text/html; charset=utf-8', PAGE],
    'GET /shot.png': async () => [200, 'image/png', await capture('png')],
    'GET /frame.jpg': async () => [200, 'image/jpeg', await capture('jpeg', 80)],
    'GET /state': async () => json({ ...(await app.cdp.eval('({ url: location.href, width: innerWidth, height: innerHeight, title: document.title })')), seed: opts.seed, lang: opts.lang }),
    'POST /click': async (b) => {
      let { x, y } = b;
      if (b.selector) {
        const at = await app.cdp.eval(`(() => { const el = document.querySelector(${JSON.stringify(String(b.selector))}); if (!el) return null;
          el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        if (!at) return [404, 'text/plain', `no element matches ${b.selector}`];
        ({ x, y } = at);
      }
      if (!Number.isFinite(x) || !Number.isFinite(y)) return [400, 'text/plain', 'click needs a selector or x and y'];
      await app.cdp.clickAt(x, y);
      return json({ x, y });
    },
    'POST /mouse': async (b) => json(await mouse(b)),
    'POST /wheel': async (b) => json(await mouse({ type: 'mouseWheel', x: b.x ?? size.w / 2, y: b.y ?? size.h / 2, deltaX: b.deltaX ?? 0, deltaY: b.deltaY ?? 0 })),
    'POST /type': async (b) => json(await app.cdp.insertText(String(b.text ?? ''))),
    'POST /key': async (b) => json(await app.cdp.press([...(b.modifiers ?? []), String(b.key)].join('+'))),
    'POST /keyevent': async (b) => json(await call('Input.dispatchKeyEvent', b)),
    'POST /eval': async (b) => json(await app.cdp.eval(String(b.expression))),
    'POST /resize': async (b) => {
      if (!(b.w >= 320 && b.w <= 3840 && b.h >= 240 && b.h <= 2160)) return [400, 'text/plain', 'resize needs w 320-3840 and h 240-2160'];
      size = { w: b.w, h: b.h };
      return json(await resize(app.cdp, size));
    },
    'POST /reset': async () => {
      const old = app;
      app = undefined;
      // What the audit of the app that ends complains about is told to the caller; the new sandbox is wanted all the same.
      const problems = await old.stop();
      for (const problem of problems) console.error(problem);
      await start();
      return json(problems.length ? { warning: problems.join('; ') } : true);
    },
    'POST /compare': async (_b, raw) => {
      const result = await app.cdp.eval(compareScript(raw.toString('base64'), (await capture('png')).toString('base64')));
      return [200, 'image/png', Buffer.from(result.png, 'base64'), { 'x-differ': result.differ.toFixed(4), 'x-sizes': `${result.board.join('x')} ${result.app.join('x')}` }];
    },
    // What the app itself wrote to its error output.
    'GET /log': async () => [200, 'text/plain; charset=utf-8', app.output()],
    'POST /quit': async () => {
      setTimeout(() => void stop(), 10);
      return json(true);
    },
  };
  const server = createServer(async (req, res) => {
    const send = (code, type, body, headers = {}) => {
      res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...headers });
      res.end(body);
    };
    if (!loopbackRequest(req.headers, opts.port)) return send(403, 'text/plain', 'the mirror answers only loopback pages');
    const route = routes[`${req.method} ${req.url.split('?')[0]}`];
    if (!route) return send(404, 'text/plain', 'not found');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks);
    try {
      const body = req.method === 'POST' && req.headers['content-type']?.startsWith('application/json') ? JSON.parse(raw.toString() || '{}') : {};
      send(...(await route(body, raw)));
    } catch (error) {
      send(500, 'text/plain', error.message);
    }
  });
  server.listen(opts.port, '127.0.0.1', () => console.log(`Faber mirror (${opts.seed}, ${size.w}x${size.h}) on http://127.0.0.1:${opts.port}/  app pid ${app.pid}`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => void stop());
}

function json(value) {
  return [200, 'application/json', JSON.stringify(value ?? null)];
}

async function client(opts) {
  const base = `http://127.0.0.1:${opts.port}`;
  if (opts.cmd === 'shot') {
    const r = await fetch(`${base}/shot.png`);
    if (!r.ok) throw new Error(await r.text());
    writeFileSync(opts.files[0], Buffer.from(await r.arrayBuffer()));
    return;
  }
  const r = await fetch(`${base}/compare`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: readFileSync(opts.files[0]) });
  if (!r.ok) throw new Error(await r.text());
  writeFileSync(opts.files[1], Buffer.from(await r.arrayBuffer()));
  console.log(`board | app | differences: ${(Number(r.headers.get('x-differ')) * 100).toFixed(1)}% of pixels differ (board, app sizes ${r.headers.get('x-sizes')})`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    await (opts.cmd === 'serve' ? serve(opts) : client(opts));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
