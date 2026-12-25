// The crawler's eyes inside the app's page: `PROBE` is installed once per page load (and again after every /reset) through the
// mirror's /eval and answers as `window.__crawl`. It never clicks or types; the crawler does that with real mouse and key
// events. It records what the page does (errors, rejected promises, shell commands), blocks the few commands that
// would reach outside the sandbox (windows, folders, links, sign-in, installs) and finds what looks wrong on screen.
//
// `probe` is plain page code: it is sent as text, so it may use nothing from this file.

function probe(config) {
  if (window.__crawl) return;
  const log = { errors: [], ipc: [], blocked: [] };
  const short = (value, n = 300) => String(value).replace(/\s+/g, ' ').slice(0, n);

  addEventListener('error', (e) => log.errors.push({ kind: 'error', text: short(`${e.message} (${(e.filename || '').split('/').pop()}:${e.lineno})`) }));
  addEventListener('unhandledrejection', (e) => log.errors.push({ kind: 'rejection', text: short(e.reason?.stack ?? e.reason) }));
  for (const level of ['error', 'warn']) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      log.errors.push({ kind: `console.${level}`, text: short(args.map((a) => (a instanceof Error ? a.stack : typeof a === 'object' ? JSON.stringify(a) : a)).join(' ')) });
      original(...args);
    };
  }

  // Engine commands travel over the engine's port as { id, command, args }: noted with how they ended, and the ones that
  // reach outside the sandbox are answered "nothing" instead of being sent.
  const block = new RegExp(config.block);
  const asked = new WeakMap();
  const post = MessagePort.prototype.postMessage;
  MessagePort.prototype.postMessage = function postMessage(message, ...rest) {
    const { id, command } = message ?? {};
    if (typeof command !== 'string') return post.call(this, message, ...rest);
    if (block.test(command)) return (log.blocked.push(command), void setTimeout(() => this.onmessage?.({ data: { id, ok: null } })));
    let waiting = asked.get(this);
    if (!waiting) {
      asked.set(this, (waiting = new Map()));
      this.addEventListener('message', ({ data }) => {
        const cmd = waiting.get(data?.id);
        if (cmd === undefined) return;
        waiting.delete(data.id);
        log.ipc.push('err' in data ? { cmd, error: short(JSON.stringify(data.err)) } : { cmd });
      });
    }
    waiting.set(id, command);
    return post.call(this, message, ...rest);
  };
  // The window's own buttons go to the main process past the page's reach: closing or minimizing would end the run.
  addEventListener('click', (e) => e.target instanceof Element && e.target.closest('.caption button') && (e.stopImmediatePropagation(), log.blocked.push('window button')), true);
  // Native pickers and permission prompts would hold the whole window: a file picker is kept shut, a microphone is denied, a new window is not opened.
  const pick = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function click(...args) {
    return this.type === 'file' ? log.blocked.push('file picker') : pick.apply(this, args);
  };
  addEventListener('click', (e) => e.target instanceof HTMLInputElement && e.target.type === 'file' && (e.preventDefault(), log.blocked.push('file picker')), true);
  window.showOpenFilePicker = window.showSaveFilePicker = window.showDirectoryPicker = () => (log.blocked.push('file picker'), Promise.reject(new DOMException('no picker in the crawler', 'AbortError')));
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = () => (log.blocked.push('microphone'), Promise.reject(new DOMException('denied by the crawler', 'NotAllowedError')));
  window.open = (url) => (log.blocked.push(`window ${url}`), null);
  // A link to the outside is noted and kept from opening a browser.
  addEventListener('click', (e) => {
    const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
    if (a && /^(https?:|mailto:)/.test(a.getAttribute('href'))) (log.blocked.push(`link ${a.getAttribute('href')}`), e.preventDefault());
  }, true);

  const CONTROLS = 'button, a[href], input:not([type=hidden]):not([type=file]), select, textarea, summary, [role=button], [role=tab], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option], [role=switch], [role=checkbox], [role=radio], [role=link], [tabindex]:not([tabindex="-1"]), [contenteditable=true]';
  const LAYERS = 'dialog[open], [aria-modal=true], :popover-open, [role=menu], [role=listbox], [role=alertdialog]';
  const style = (el) => getComputedStyle(el);
  const rectOf = (el) => el.getBoundingClientRect();

  /** Drawn and reachable: it has a size, is not hidden, and no `inert` ancestor takes it out. `memo` holds one audit's answers. */
  let memo = null;
  const hiddenSelf = (n) => {
    if (memo?.has(n)) return memo.get(n);
    const s = style(n);
    const hidden = s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) < 0.05;
    memo?.set(n, hidden);
    return hidden;
  };
  function shown(el) {
    const r = rectOf(el);
    if (r.width < 2 || r.height < 2) return false;
    if (el.closest('[inert], [hidden]')) return false;
    for (let n = el; n && n !== document.body; n = n.parentElement) if (hiddenSelf(n)) return false;
    return true;
  }
  const enabled = (el) => !el.disabled && el.getAttribute('aria-disabled') !== 'true' && !el.closest('fieldset:disabled');

  function nameOf(el) {
    const own = el.getAttribute('aria-label') || el.textContent.trim() || el.getAttribute('title') || el.getAttribute('placeholder') || el.value || el.getAttribute('data-opt') || el.className;
    return short(own, 48).trim();
  }
  const signatureOf = (el) => `${el.tagName.toLowerCase()}|${el.getAttribute('role') || el.type || ''}|${nameOf(el)}`;

  /** The topmost layer a person could be working in (a modal, a menu, a popover), or the whole page. */
  function scope() {
    let top = [...document.querySelectorAll(LAYERS)].filter((el) => shown(el)).at(-1);
    // A dialog holds its own lists and menus: the layer is the outermost one around the last.
    for (let outer = top?.parentElement?.closest(LAYERS); outer; outer = top.parentElement?.closest(LAYERS)) top = outer;
    return top ?? document.body;
  }
  const layerKey = () => [...document.querySelectorAll(LAYERS)].filter((el) => shown(el)).map((el) => `${el.tagName}.${el.className}`.slice(0, 60)).join('>');

  function controls() {
    const seen = new Map();
    const out = [];
    for (const el of scope().querySelectorAll(CONTROLS)) {
      if (!shown(el) || !enabled(el) || el.closest('.sr-only')) continue;
      const sig = signatureOf(el);
      const nth = seen.get(sig) ?? 0;
      seen.set(sig, nth + 1);
      const r = rectOf(el);
      out.push({ sig: `${sig}|${nth}`, label: nameOf(el), tag: el.tagName.toLowerCase(), kind: el.getAttribute('role') || el.type || '', family: `${el.tagName}|${typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}`, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
    }
    return out;
  }

  /** A point that a scrolling or clipping ancestor keeps off screen: its control is a scroll away, not covered. */
  function outOfView(el, x, y) {
    for (let n = el.parentElement; n && n !== document.documentElement; n = n.parentElement) {
      if (!/auto|scroll|hidden|clip/.test(style(n).overflowX + style(n).overflowY)) continue;
      const r = rectOf(n);
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) return true;
    }
    return false;
  }

  /** The element a control signature names now, scrolled into view. */
  function find(sig) {
    const at = sig.lastIndexOf('|');
    const nth = Number(sig.slice(at + 1));
    const base = sig.slice(0, at);
    let n = 0;
    for (const el of scope().querySelectorAll(CONTROLS)) {
      if (!shown(el) || !enabled(el) || el.closest('.sr-only') || signatureOf(el) !== base) continue;
      if (n++ === nth) return el;
    }
    return null;
  }

  function locate(sig) {
    const el = find(sig);
    if (!el) return null;
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const r = rectOf(el);
    const x = Math.round(Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 1));
    const y = Math.round(Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1));
    const top = document.elementFromPoint(x, y);
    return { x, y, covered: !!top && !el.contains(top) && !top.contains(el), by: top ? signatureOf(top) : '', rect: { x: r.x, y: r.y, w: r.width, h: r.height } };
  }

  function hash(text) {
    let h = 5381;
    for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
    return h;
  }
  /** One number for what is on screen and what a person could tell apart: markup, values, focus, address. */
  function snapshot() {
    const values = [...document.querySelectorAll('input, textarea, select')].map((i) => `${i.checked ?? ''}${i.value ?? ''}`).join('|');
    const active = document.activeElement;
    return hash(`${document.body.innerHTML.length}${hash(document.body.innerHTML)}${values}${active ? signatureOf(active) : ''}${location.href}${layerKey()}`);
  }

  const busyNow = () => {
    const spinning = document.getAnimations().filter((a) => a.animationName === 'spin' && a.effect?.target && shown(a.effect.target)).map((a) => a.effect.target);
    const flagged = [...document.querySelectorAll('[aria-busy=true]')].filter((el) => shown(el) && !el.matches('input, textarea') && !el.closest('[inert]'));
    return [...spinning, ...flagged].map((el) => `${el.tagName.toLowerCase()}.${short(el.className, 40)} ${short(el.textContent, 40)}`.trim());
  };

  const active = () => {
    const el = document.activeElement;
    return { body: !el || el === document.body || el === document.documentElement, sig: el && el !== document.body ? signatureOf(el) : '', ring: el && el !== document.body ? ring(el) : false };
  };
  /** A visible focus indicator: an outline, or a shadow, or a border colour that differs from the resting one is not knowable
   *  here, so outline and box-shadow are what counts. */
  function ring(el) {
    const s = style(el);
    return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || (s.boxShadow !== 'none' && s.boxShadow !== '') || el.matches('input, textarea, select, [contenteditable]');
  }

  /** Text with its place: every text node a person sees, as { text, rect, el }. */
  function texts(root) {
    const out = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue.trim();
      const el = node.parentElement;
      if (!text || !el || /^(SCRIPT|STYLE|NOSCRIPT|OPTION)$/.test(el.tagName) || el.closest('.sr-only, [aria-hidden=true], svg') || !shown(el)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rects = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
      if (!rects.length) continue;
      out.push({ text, rects, el });
    }
    return out;
  }

  const keys = new Set(config.keys);
  const prefixes = new Set(config.prefixes);
  const FILE = /^(md|json|ts|tsx|js|jsx|mjs|css|html|png|jpg|jpeg|gif|svg|webp|txt|toml|lock|yml|yaml|rs|py|log|exe|zip|pdf|mp3|mp4|wav)$/i;
  function rawKey(text) {
    for (const token of text.split(/[\s,;:()"'`[\]{}<>]+/)) {
      const word = token.replace(/[.…!?]+$/, '');
      if (!/^[a-z][A-Za-z0-9]*(\.[A-Za-z0-9_-]+)+$/.test(word)) continue;
      const parts = word.split('.');
      if (keys.has(word) || (prefixes.has(parts[0]) && !FILE.test(parts.at(-1)) && !/^https?/.test(parts[0]))) return word;
    }
    return '';
  }

  const area = (r) => Math.max(0, r.width) * Math.max(0, r.height);
  const overlapOf = (a, b) => {
    const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    return w > 0 && h > 0 ? (w * h) / Math.min(area(a), area(b)) : 0;
  };
  const describe = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}`;

  /** What looks wrong on the screen now, as { kind, detail, rect }. A scroll area is not a clip: its text is one scroll away. */
  function audit() {
    memo = new Map();
    try {
      return auditNow();
    } finally {
      memo = null;
    }
  }
  function auditNow() {
    const root = scope();
    const found = [];
    const items = texts(root);
    const seen = new Set();
    const add = (kind, detail, rect) => {
      const id = `${kind}|${detail}`;
      if (!seen.has(id)) (seen.add(id), found.push({ kind, detail, rect }));
    };
    const view = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    for (const { text, rects, el } of items) {
      const raw = rawKey(text);
      if (raw) add('raw-key', `"${raw}" shows as text in ${describe(el)}`, rects[0]);
      for (const attr of ['placeholder', 'aria-label', 'title']) {
        const v = el.getAttribute(attr);
        const raw2 = v ? rawKey(v) : '';
        if (raw2) add('raw-key', `"${raw2}" is the ${attr} of ${describe(el)}`, rectOf(el));
      }
      const box = { left: Math.min(...rects.map((r) => r.left)), right: Math.max(...rects.map((r) => r.right)), top: Math.min(...rects.map((r) => r.top)), bottom: Math.max(...rects.map((r) => r.bottom)) };
      // The clip: what the ancestors that hide overflow leave of the text's place. A scroll area stops the walk: the rest is a scroll away.
      let clip = null;
      let by = '';
      let skip = false;
      let scrolled = false;
      for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
        const s = style(n);
        if (/auto|scroll/.test(s.overflowX + s.overflowY)) { scrolled = true; break; }
        if (!/hidden|clip/.test(s.overflowX + s.overflowY)) continue;
        if (s.textOverflow === 'ellipsis' && n.scrollWidth > n.clientWidth + 1 && n.clientWidth < 36 && n.textContent.trim().length > 5) add('clipped', `"${n.textContent.trim().slice(0, 30)}" in ${describe(n)} is squeezed to ${n.clientWidth}px: only a sliver of it shows`, rectOf(n));
        if (s.textOverflow === 'ellipsis' || (s.webkitLineClamp && s.webkitLineClamp !== 'none') || n.hasAttribute('data-crawl-ok')) { skip = true; break; }
        const r = rectOf(n);
        clip = clip ? { left: Math.max(clip.left, r.left), top: Math.max(clip.top, r.top), right: Math.min(clip.right, r.right), bottom: Math.min(clip.bottom, r.bottom) } : r;
        by = describe(n);
      }
      if (skip) continue;
      if (!scrolled) (clip ??= view, by ||= 'the window');
      if (!clip) continue;
      const out = box.left < clip.left - 1.5 || box.right > clip.right + 1.5 || box.top < clip.top - 1.5 || box.bottom > clip.bottom + 1.5;
      if (out && !el.closest('[data-crawl-ok]')) add('clipped', `"${text.slice(0, 40)}" in ${describe(el)} runs outside ${by} (${Math.round(box.right - clip.right)}px right, ${Math.round(clip.left - box.left)}px left, ${Math.round(box.bottom - clip.bottom)}px below)`, rects[0]);
    }
    // Text on text: two lines of different elements that sit over each other.
    const lines = items.flatMap((item) => item.rects.map((r) => ({ r, item }))).filter(({ r }) => r.height < 120).sort((a, b) => a.r.top - b.r.top);
    for (let i = 0; i < lines.length; i++) {
      for (let j = i + 1; j < lines.length && lines[j].r.top < lines[i].r.bottom; j++) {
        const a = lines[i];
        const b = lines[j];
        if (a.item === b.item || a.item.el.contains(b.item.el) || b.item.el.contains(a.item.el)) continue;
        if (overlapOf(a.r, b.r) <= 0.35) continue;
        // Something opaque over one of them (a bar above scrolled text) hides it: no collision a person can see.
        const cx = (Math.max(a.r.left, b.r.left) + Math.min(a.r.right, b.r.right)) / 2;
        const cy = (Math.max(a.r.top, b.r.top) + Math.min(a.r.bottom, b.r.bottom)) / 2;
        const top = document.elementFromPoint(cx, cy);
        const [over, under] = a.item.el.contains(top) ? [a, b] : b.item.el.contains(top) ? [b, a] : [];
        if (!over) continue;
        // With the upper one taken away, the lower must show at that point: if a bar's background is there, it was hidden all along.
        const kept = over.item.el.style.visibility;
        over.item.el.style.visibility = 'hidden';
        const below = document.elementFromPoint(cx, cy);
        over.item.el.style.visibility = kept;
        if (!below || !under.item.el.contains(below)) continue;
        add('overlap', `"${a.item.text.slice(0, 30)}" (${describe(a.item.el)}) is over "${b.item.text.slice(0, 30)}" (${describe(b.item.el)})`, a.r);
      }
    }
    // Controls: one covered by something else, or two on top of each other.
    const list = [...root.querySelectorAll(CONTROLS)].filter((el) => shown(el) && !el.closest('.sr-only'));
    for (const el of list) {
      const r = rectOf(el);
      if (r.right < 0 || r.left > innerWidth || r.bottom < 0 || r.top > innerHeight) continue;
      const x = Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 1);
      const y = Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1);
      if (outOfView(el, x, y)) continue;
      const top = document.elementFromPoint(x, y);
      if (top && !el.contains(top) && !top.contains(el) && !top.closest('[inert]') && !(top.closest(LAYERS) && !root.contains(top))) add('covered', `${describe(el)} "${nameOf(el)}" is under ${describe(top)}`, r);
    }
    list.sort((a, b) => rectOf(a).top - rectOf(b).top);
    for (let i = 0; i < list.length; i++) {
      const a = rectOf(list[i]);
      for (let j = i + 1; j < list.length && rectOf(list[j]).top < a.bottom; j++) {
        if (list[i].contains(list[j]) || list[j].contains(list[i])) continue;
        const b = rectOf(list[j]);
        // One inside the other is a layer on purpose (a delete cross on its row, an action on its card); a partial overlap is a collision.
        const share = overlapOf(a, b);
        if (share <= 0.3 || share >= 0.9) continue;
        // Both must show where they meet: a row cut by its scroll area does not reach the footer under which its box runs on.
        const cx = (Math.max(a.left, b.left) + Math.min(a.right, b.right)) / 2;
        const cy = (Math.max(a.top, b.top) + Math.min(a.bottom, b.bottom)) / 2;
        const top = document.elementFromPoint(cx, cy);
        const [over, under] = list[i].contains(top) ? [list[i], list[j]] : list[j].contains(top) ? [list[j], list[i]] : [];
        if (!over) continue;
        const kept = over.style.visibility;
        over.style.visibility = 'hidden';
        const below = document.elementFromPoint(cx, cy);
        over.style.visibility = kept;
        if (!below || !under.contains(below)) continue;
        add('overlap', `control ${describe(list[i])} "${nameOf(list[i])}" overlaps ${describe(list[j])} "${nameOf(list[j])}"`, a);
      }
    }
    // The page itself wider or taller than the window.
    const page = document.scrollingElement;
    if (page.scrollWidth > innerWidth + 1) add('clipped', `the page is ${page.scrollWidth - innerWidth}px wider than the window`, { left: 0, top: 0, width: innerWidth, height: 20 });
    return found.map((f) => ({ ...f, rect: f.rect && { x: Math.round(f.rect.left ?? f.rect.x), y: Math.round(f.rect.top ?? f.rect.y), w: Math.round(f.rect.width), h: Math.round(f.rect.height) } }));
  }

  function mark(rect) {
    unmark();
    if (!rect) return;
    const box = document.createElement('div');
    box.id = '__crawl-mark';
    box.style.cssText = `position:fixed;z-index:2147483647;pointer-events:none;outline:3px solid #ff2d55;outline-offset:2px;left:${rect.x}px;top:${rect.y}px;width:${Math.max(rect.w, 4)}px;height:${Math.max(rect.h, 4)}px`;
    document.body.append(box);
  }
  const unmark = () => document.getElementById('__crawl-mark')?.remove();

  /** Settled: nothing the app animates is still moving, or `limit` ms went by. */
  async function settle(limit = 700) {
    const until = performance.now() + limit;
    while (performance.now() < until) {
      if (!document.getAnimations().some((a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity)) break;
      await new Promise((d) => setTimeout(d, 50));
    }
    await new Promise((d) => requestAnimationFrame(() => requestAnimationFrame(d)));
  }

  window.__crawl = {
    screen: () => (document.querySelector('.settings') ? 'settings' : document.querySelector('.shell')?.dataset.screen ?? ''),
    controls, locate, snapshot, busy: busyNow, active, audit, mark, unmark, settle, layers: layerKey,
    drain: () => ({ errors: log.errors.splice(0), ipc: log.ipc.splice(0), blocked: log.blocked.splice(0) }),
    text: () => document.body.innerText,
  };
}

/** Engine commands that would leave the sandbox: native dialogs, links and folders, sign-in, installs, restarts. */
export const BLOCKED_COMMANDS = '^(open_link$|open_folders$|open_log_folder$|open_terminal$|open_theme$|show_file$|add_project$|storage_choose$|storage_move|update_restart$|setup_sign_in$|setup_install$|tools_install$|tools_replace$|dictation_model_install$|run_app_start$)';

/** The page code with its settings, ready for /eval. `keys` are every key of the English texts. */
export function probeSource(keys) {
  const prefixes = [...new Set(keys.map((k) => k.split('.')[0]))];
  return `(${probe.toString()})(${JSON.stringify({ block: BLOCKED_COMMANDS, keys, prefixes })}); true`;
}
