// The crawler: a developer tool on top of the mirror (docs/dev/mirror.md). It starts its own mirror (or `--attach`es to one),
// goes to each main screen, clicks every visible, enabled control with real mouse events and writes down what is wrong:
// errors and rejected promises, raw translation keys, clipped or overlapping text, covered controls, buttons that do nothing,
// spinners that never end, focus lost to the page after a dialog closes. Then the journeys (`scripts/crawl-journeys.mjs`) walk
// the unhappy paths: double send, closing midway, switching while loading, narrow windows, keyboard only, long names.
// Output: <out>/report.json, <out>/report.md and one picture per finding in <out>/shots/.
//
//   node scripts/crawl.mjs [--seed boards|empty|copy] [--size 1920x1080] [--lang pt-BR] [--port 4341] [--out DIR]
//                          [--only screen,screen] [--no-journeys] [--no-crawl] [--no-build] [--attach] [--strict]
//
// `--seed copy` is the mirror's sandboxed copy of the real data: it never writes the real folder. `--strict` exits 1 when a
// finding of severity "high" remains. Controls that would leave the sandbox (windows, folders, links, sign-in, installs) are
// answered with "nothing" by the page probe (`scripts/crawl-page.mjs`), never run.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { probeSource } from './crawl-page.mjs';
import { journeys } from './crawl-journeys.mjs';
import { screens } from './crawl-screens.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const SEVERITY = { error: 'high', rejection: 'high', 'raw-key': 'high', 'stuck-busy': 'high', 'silent-failure': 'high', journey: 'high', 'dead-click': 'low', note: 'low', audit: 'medium' };

/** The command line, checked: every value is known before anything is started. */
export function parseArgs(argv) {
  const opts = { seed: 'boards', size: { w: 1920, h: 1080 }, lang: 'pt-BR', port: 4341, out: '', only: [], journeys: true, crawl: true, build: true, attach: false, strict: false, perFamily: 5 };
  const rest = [...argv];
  while (rest.length) {
    const arg = rest.shift();
    const value = () => {
      if (!rest.length) throw new Error(`${arg} needs a value`);
      return rest.shift();
    };
    if (arg === '--seed') opts.seed = value();
    else if (arg === '--lang') opts.lang = value();
    else if (arg === '--port') opts.port = Number(value());
    else if (arg === '--out') opts.out = value();
    else if (arg === '--only') opts.only = value().split(',').filter(Boolean);
    else if (arg === '--size') {
      const m = /^(\d{3,4})x(\d{3,4})$/.exec(value());
      if (!m) throw new Error('--size is WIDTHxHEIGHT, such as 1920x1080');
      opts.size = { w: Number(m[1]), h: Number(m[2]) };
    } else if (arg === '--no-journeys') opts.journeys = false;
    else if (arg === '--no-crawl') opts.crawl = false;
    else if (arg === '--no-build') opts.build = false;
    else if (arg === '--attach') opts.attach = true;
    else if (arg === '--strict') opts.strict = true;
    else if (arg === '--per-family') opts.perFamily = Number(value());
    else throw new Error(`unknown option ${arg}`);
  }
  if (!['boards', 'empty', 'copy'].includes(opts.seed)) throw new Error('--seed is one of boards, empty, copy');
  if (!Number.isInteger(opts.port) || opts.port < 1024 || opts.port > 65535) throw new Error('--port is a number from 1024 to 65535');
  if (!Number.isInteger(opts.perFamily) || opts.perFamily < 1) throw new Error('--per-family is a whole number from 1');
  if (opts.port === 4320) throw new Error('port 4320 is the lead\'s mirror: use another');
  if (!/^[a-z]{2}(-[A-Z]{2})?$/.test(opts.lang)) throw new Error('--lang is a language code such as pt-BR');
  if (!opts.out) opts.out = join(tmpdir(), 'faber-crawl', `${opts.seed}-${opts.size.w}x${opts.size.h}`);
  return opts;
}

/** Every key of the English texts: what a raw key on screen would be one of. */
export function keysOfEnglish(source) {
  return [...source.matchAll(/^\s*"([^"]+)":/gm)].map((m) => m[1]);
}

/** One list from many reports of the same thing: a finding is the same when kind and detail are, and counts where else it shows. */
export function collect(list) {
  const byKey = new Map();
  for (const f of list) {
    const key = `${f.kind}|${f.detail}`;
    const have = byKey.get(key);
    if (have) {
      have.count++;
      if (!have.also.includes(f.screen) && have.screen !== f.screen) have.also.push(f.screen);
    } else byKey.set(key, { ...f, severity: SEVERITY[f.kind] ?? 'medium', count: 1, also: [] });
  }
  return [...byKey.values()];
}

const order = { high: 0, medium: 1, low: 2 };
export function renderMarkdown(report) {
  const found = [...report.findings].sort((a, b) => order[a.severity] - order[b.severity] || a.kind.localeCompare(b.kind));
  const lines = [`# Crawl report: ${report.seed} at ${report.size}`, '',
    `${report.clicks} controls clicked on ${report.screens.length} screens, ${report.journeys.length} journeys, ${found.length} findings (${['high', 'medium', 'low'].map((s) => `${found.filter((f) => f.severity === s).length} ${s}`).join(', ')}).`, '',
    '| # | Severity | Kind | Where | What | Picture |', '|---|---|---|---|---|---|'];
  found.forEach((f, i) => {
    const where = [f.screen, f.step].filter(Boolean).join(' / ') + (f.count > 1 ? ` (x${f.count}${f.also.length ? `, also ${f.also.join(', ')}` : ''})` : '');
    lines.push(`| ${i + 1} | ${f.severity} | ${f.kind} | ${where.replace(/\|/g, '/')} | ${f.detail.replace(/\|/g, '/').replace(/\n/g, ' ')} | ${f.shot ? `[${f.shot}](${f.shot})` : ''} |`);
  });
  lines.push('', '## Screens', '', ...report.screens.map((s) => `- ${s.name}: ${s.controls} controls, ${s.clicked} clicked${s.skipped ? `, ${s.skipped} skipped` : ''}${s.note ? ` (${s.note})` : ''}`));
  lines.push('', '## Journeys', '', ...report.journeys.map((j) => `- ${j.name}: ${j.ok ? 'ok' : 'FAILED'}${j.note ? ` (${j.note})` : ''}`), '');
  return lines.join('\n');
}

/** The mirror's HTTP API as functions. */
export function mirrorClient(port) {
  const base = `http://127.0.0.1:${port}`;
  const post = async (path, body = {}) => {
    const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`${path}: ${await r.text()}`);
    return r.json();
  };
  return {
    base,
    eval: (expression) => post('/eval', { expression }),
    click: (x, y) => post('/click', { x, y }),
    key: (key, modifiers = []) => post('/key', { key, modifiers }),
    type: (text) => post('/type', { text }),
    resize: (w, h) => post('/resize', { w, h }),
    /** A key the mirror's `/key` does not know (a digit, a sign), as raw key events. */
    async chord(key, modifiers = []) {
      const bits = modifiers.reduce((n, name) => n | { Alt: 1, Control: 2, Meta: 4, Shift: 8 }[name], 0);
      const code = /^\d$/.test(key) ? `Digit${key}` : key === '?' ? 'Slash' : `Key${key.toUpperCase()}`;
      const params = { key, code, windowsVirtualKeyCode: key === '?' ? 191 : key.toUpperCase().charCodeAt(0), modifiers: bits };
      await post('/keyevent', { type: 'rawKeyDown', ...params });
      await post('/keyevent', { type: 'keyUp', ...params });
    },
    async rightClick(x, y) {
      await post('/mouse', { type: 'mouseMoved', x, y });
      await post('/mouse', { type: 'mousePressed', x, y, button: 'right', clickCount: 1 });
      await post('/mouse', { type: 'mouseReleased', x, y, button: 'right', clickCount: 1 });
    },
    /** Two quick presses at one place: the way a person double-clicks. */
    async doubleClick(x, y) {
      await post('/mouse', { type: 'mouseMoved', x, y });
      for (const clickCount of [1, 2]) {
        await post('/mouse', { type: 'mousePressed', x, y, button: 'left', clickCount });
        await post('/mouse', { type: 'mouseReleased', x, y, button: 'left', clickCount });
      }
    },
    async shot() {
      const r = await fetch(`${base}/shot.png`);
      if (!r.ok) throw new Error(await r.text());
      return Buffer.from(await r.arrayBuffer());
    },
    state: async () => (await fetch(`${base}/state`)).json(),
    /** A new sandbox. The answer is `true`, or the audit's complaint about the one that ended (a process still running). */
    reset: () => post('/reset'),
    quit: () => post('/quit').catch(() => {}),
  };
}

/** Starts a mirror of its own and waits until it answers, or uses the one at `port` when `attach` is set. */
async function startMirror(opts) {
  const m = mirrorClient(opts.port);
  if (opts.attach) return { m, stop: async () => {} };
  const args = [join(ROOT, 'scripts/mirror.mjs'), '--seed', opts.seed, '--size', `${opts.size.w}x${opts.size.h}`, '--lang', opts.lang, '--port', String(opts.port), ...(opts.build ? [] : ['--no-build'])];
  const child = spawn(process.execPath, args, { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
  const closed = new Promise((done) => child.on('close', done));
  for (let i = 0; i < 600; i++) {
    const up = await Promise.race([m.state().then(() => true, () => false), closed.then(() => 'closed')]);
    if (up === 'closed') throw new Error('the mirror ended before it answered');
    if (up === true) break;
    await sleep(2000);
  }
  return { m, stop: async () => { await m.quit(); await Promise.race([closed, sleep(100_000)]); } };
}

/** What a screen or journey sees of the app: the mirror, the page probe and the report it adds findings to. */
export function makeContext(m, opts, out, keys) {
  const findings = [];
  const taken = new Set();
  let shots = 0;
  const ctx = {
    m, opts, findings, screen: '', step: '', clicks: 0, sleep,
    /** The page probe's answer to a call such as `controls()`. */
    async page(call) {
      return m.eval(`window.__crawl ? window.__crawl.${call} : (()=>{throw new Error('probe missing')})()`);
    },
    async install() {
      await m.eval(probeSource(keys));
    },
    /** A fresh sandbox with the same seed, the probe installed, the screen the size asked for. */
    async reset() {
      // A git or a helper the last click started may be mid-run: let it end before the sandbox is audited.
      await ctx.page('settle(200)').catch(() => {});
      await sleep(1200);
      const answer = await m.reset();
      if (answer?.warning) await ctx.add('audit', `the sandbox audit found: ${String(answer.warning).slice(0, 300)}`);
      await m.resize(opts.size.w, opts.size.h);
      await ctx.waitApp();
      await ctx.install();
    },
    async waitApp() {
      for (let i = 0; i < 100; i++) {
        const ready = await m.eval("!!document.querySelector('.app') && document.readyState === 'complete'").catch(() => false);
        if (ready) return;
        await sleep(200);
      }
      throw new Error('the app did not come up');
    },
    /** A finding with its picture: `rect` (page pixels) is outlined first when it is known. */
    async add(kind, detail, rect) {
      const key = `${kind}|${detail}`;
      let shot = '';
      if (!taken.has(key)) {
        taken.add(key);
        try {
          if (rect) await ctx.page(`mark(${JSON.stringify(rect)})`);
          const png = await m.shot();
          shot = `shots/${String(++shots).padStart(3, '0')}-${kind}.png`;
          mkdirSync(join(out, 'shots'), { recursive: true });
          writeFileSync(join(out, shot), png);
        } catch (error) {
          detail += ` (no picture: ${error.message})`;
        } finally {
          await ctx.page('unmark()').catch(() => {});
        }
      }
      findings.push({ kind, detail, screen: ctx.screen, step: ctx.step, shot });
    },
    /** Audits the screen as it is now and reports what looks wrong. */
    async audit() {
      await ctx.page('settle()');
      for (const f of await ctx.page('audit()')) await ctx.add(f.kind, f.detail, f.rect);
    },
    /** The errors, rejections and failed shell commands the page logged since the last call. */
    async drain() {
      const seen = await ctx.page('drain()');
      for (const e of seen.errors) {
        if (e.kind === 'console.warn') continue;
        await ctx.add(e.kind.startsWith('console') ? 'error' : e.kind, e.text);
      }
      return seen;
    },
    async press(key, modifiers) {
      await m.key(key, modifiers);
      await sleep(120);
    },
    async clickAt(x, y) {
      await m.click(x, y);
    },
    /** Clicks the first control whose label holds `text` (or matches the regexp), with a real mouse. Answers whether it found one. */
    async clickLabel(text) {
      const re = text instanceof RegExp ? text.source : text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const list = await ctx.page('controls()');
      const hit = list.find((c) => new RegExp(re, 'i').test(c.label));
      if (!hit) return false;
      return ctx.clickControl(hit.sig);
    },
    async clickControl(sig) {
      const at = await ctx.page(`locate(${JSON.stringify(sig)})`);
      if (!at) return false;
      await m.click(at.x, at.y);
      await sleep(200);
      return true;
    },
    /** Clicks the element matching a CSS selector, at its centre. */
    async clickSelector(selector) {
      const at = await m.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({ block: 'nearest' });
        const r = el.getBoundingClientRect(); return r.width < 1 ? null : { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      if (!at) return false;
      await m.click(at.x, at.y);
      await sleep(200);
      return true;
    },
    /** The centre of the first element matching `selector`, scrolled into view, or null. */
    centerOf: (selector) => m.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({ block: 'nearest' });
      const r = el.getBoundingClientRect(); return r.width < 1 ? null : { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: r.width, h: r.height }; })()`),
    /** Clicks the `n`th (from 0) element matching `selector`, at its centre. */
    async clickNth(selector, n) {
      const at = await m.eval(`(() => { const el = document.querySelectorAll(${JSON.stringify(selector)})[${n}]; if (!el) return null; el.scrollIntoView({ block: 'nearest' });
        const r = el.getBoundingClientRect(); return r.width < 1 ? null : { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      if (!at) return false;
      await m.click(at.x, at.y);
      await sleep(200);
      return true;
    },
    exists: (selector) => m.eval(`!!document.querySelector(${JSON.stringify(selector)})`),
    /** Escape until no layer is open and Settings is left (at most `n` times; Escape clears a search before it leaves). */
    async closeLayers(n = 4) {
      for (let i = 0; i < n && ((await ctx.page('layers()')) || (await ctx.exists('.settings'))); i++) await ctx.press('Escape');
    },
  };
  return ctx;
}

/** Clicks one control and writes down what came of it. Returns what happened, for the caller's bookkeeping. */
async function exercise(ctx, control) {
  const before = await ctx.page('snapshot()');
  const layersBefore = await ctx.page('layers()');
  const screenBefore = await ctx.page('screen()');
  await ctx.page('drain()');
  const at = await ctx.page(`locate(${JSON.stringify(control.sig)})`);
  if (!at) return 'gone';
  ctx.step = `${control.kind || control.tag} "${control.label}"`;
  if (at.covered) {
    await ctx.add('covered', `${control.tag} "${control.label}" cannot be clicked: ${at.by} is over it`, at.rect);
    return 'covered';
  }
  await ctx.m.click(at.x, at.y);
  ctx.clicks++;
  let changed = false;
  for (let i = 0; i < 8 && !changed; i++) {
    await ctx.sleep(120);
    changed = (await ctx.page('snapshot()')) !== before;
  }
  const seen = await ctx.drain();
  const failed = seen.ipc.filter((c) => c.error);
  if (!changed && failed.length) await ctx.add('silent-failure', `a click ran ${failed.map((c) => `${c.cmd} (${c.error})`).join(', ')} and nothing on screen said so`, at.rect);
  // A field that already had the focus, and a drag handle, have nothing to show for a click.
  else if (!changed && !seen.ipc.length && !seen.blocked.length && control.kind !== 'separator' && !control.sig.startsWith(`${(await ctx.page('active()')).sig}|`)) await ctx.add('dead-click', `${control.tag} "${control.label}" did nothing: no change on screen, no command sent`, at.rect);
  // A spinner that outlives a few seconds is a stuck one.
  let busy = await ctx.page('busy()');
  for (let i = 0; i < 21 && busy.length; i++) {
    await ctx.sleep(250);
    busy = await ctx.page('busy()');
  }
  if (busy.length) await ctx.add('stuck-busy', `still busy 5 s after "${control.label}": ${busy.slice(0, 2).join('; ')}`, at.rect);
  if (changed) await ctx.audit();
  const layersAfter = await ctx.page('layers()');
  // Focus on the page after a click that moved to another screen is a move, not a dialog that forgot where it came from.
  const lost = async (what) => {
    await ctx.page('settle(400)');
    if ((await ctx.page('active()')).body && (await ctx.page('screen()')) === screenBefore) {
      await ctx.add('focus-lost', `focus fell to the page ${what}`, (await ctx.page(`locate(${JSON.stringify(control.sig)})`).catch(() => null))?.rect ?? at.rect);
    }
  };
  if (layersAfter && layersAfter !== layersBefore) {
    await ctx.closeLayers();
    await ctx.page('settle(400)');
    const left = await ctx.page('layers()');
    if (left && left !== layersBefore) await ctx.add('not-closed', `Escape does not close what "${control.label}" opened (${left})`, at.rect);
    else if (!left) await lost(`after "${control.label}" opened something and Escape closed it`);
  } else if (layersBefore && !layersAfter) await lost(`when "${control.label}" closed the ${layersBefore.split('>')[0]}`);
  await ctx.drain();
  return changed ? 'changed' : 'same';
}

async function crawlScreen(ctx, screen, report) {
  ctx.screen = screen.name;
  ctx.step = 'landing';
  await ctx.reset();
  const row = { name: screen.name, controls: 0, clicked: 0, skipped: 0, fresh: 0, note: '' };
  report.screens.push(row);
  const here = () => ctx.m.eval(screen.here).catch(() => false);
  // Back to the screen: by its own way, else from a new sandbox (a folded sidebar or a changed setting can make the way impossible).
  const restore = async () => {
    if (await screen.go(ctx)) return true;
    if (row.fresh >= 8) return false;
    row.fresh++;
    await ctx.reset();
    return screen.go(ctx);
  };
  if (!(await screen.go(ctx))) return void (row.note = 'not reachable in this seed');
  if (!(await here())) return void (row.note = 'leaves the screen at once: it has its own entry');
  await ctx.page('settle()');
  await ctx.audit();
  await ctx.drain();
  const list = (await ctx.page('controls()')).filter((c) => !/^(select|color)$/.test(c.kind) && c.tag !== 'select');
  row.controls = list.length;
  const perFamily = new Map();
  for (const control of list) {
    // Forty install buttons are one control forty times: a few of each family are clicked.
    const clicked = perFamily.get(control.family) ?? 0;
    if (clicked >= ctx.opts.perFamily) { row.sampled = (row.sampled ?? 0) + 1; continue; }
    perFamily.set(control.family, clicked + 1);
    if (!(await here()) && !(await restore())) {
      row.note = 'lost the screen';
      break;
    }
    let result;
    try {
      result = await exercise(ctx, control);
      // A control that is not there after an earlier click changed the screen itself (a folded sidebar): a new sandbox, once more.
      if (result === 'gone' && row.fresh < 8) {
        row.fresh++;
        await ctx.reset();
        if (await screen.go(ctx)) result = await exercise(ctx, control);
      }
    } catch (error) {
      await ctx.add('error', `the crawler could not click "${control.label}": ${error.message}`);
      result = 'failed';
    }
    if (result === 'gone' || result === 'covered') (row.skipped++, (row.left ??= []).push(`${result}: ${control.label}`));
    else row.clicked++;
  }
}

async function main(opts) {
  const keys = keysOfEnglish(readFileSync(join(ROOT, 'ui/locales/en.ts'), 'utf8'));
  mkdirSync(opts.out, { recursive: true });
  const { m, stop } = await startMirror(opts);
  const ctx = makeContext(m, opts, opts.out, keys);
  const report = { seed: opts.seed, size: `${opts.size.w}x${opts.size.h}`, lang: opts.lang, clicks: 0, screens: [], journeys: [], findings: [] };
  const write = () => {
    report.clicks = ctx.clicks;
    report.findings = collect(ctx.findings);
    writeFileSync(join(opts.out, 'report.json'), JSON.stringify(report, null, 2));
    writeFileSync(join(opts.out, 'report.md'), renderMarkdown(report));
  };
  try {
    if (opts.crawl) {
      for (const entry of screens) {
        const wanted = (name) => !opts.only.length || opts.only.some((word) => name.includes(word) || word.includes(name));
        if (!wanted(entry.name)) continue;
        // A screen with parts (the Settings pages, the side panel's tabs) is crawled as its parts.
        let parts = [entry];
        if (entry.expand) {
          await ctx.reset();
          if (await entry.go(ctx)) parts = await entry.expand(ctx);
        }
        for (const screen of parts.filter((p) => wanted(p.name))) {
          console.log(`screen ${screen.name}`);
          await crawlScreen(ctx, screen, report).catch((error) => (report.screens.at(-1).note = `stopped: ${error.message}`));
          write();
        }
      }
    }
    if (opts.journeys) {
      for (const journey of journeys) {
        if (opts.only.length && !opts.only.some((name) => journey.name.includes(name))) continue;
        console.log(`journey ${journey.name}`);
        ctx.screen = `journey: ${journey.name}`;
        ctx.step = '';
        const row = { name: journey.name, ok: true, note: '' };
        report.journeys.push(row);
        try {
          await ctx.reset();
          const before = ctx.findings.length;
          await journey.run(ctx);
          row.ok = ctx.findings.slice(before).every((f) => f.kind !== 'journey');
        } catch (error) {
          row.ok = false;
          row.note = error.message;
          await ctx.add('journey', `${journey.name} stopped: ${error.message}`).catch(() => {});
        }
        write();
      }
      await m.resize(opts.size.w, opts.size.h).catch(() => {});
    }
  } finally {
    write();
    await stop();
  }
  const high = report.findings.filter((f) => f.severity === 'high').length;
  console.log(`${report.findings.length} findings (${high} high), ${ctx.clicks} clicks. Report: ${join(opts.out, 'report.md')}`);
  if (opts.strict && high) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main(parseArgs(process.argv.slice(2)));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
