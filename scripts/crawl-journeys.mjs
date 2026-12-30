// The journeys: what a person does when things go wrong, scripted against the mirror with real mouse and key events. Each is
// { name, run(ctx) }; a failed expectation is written down as a "journey" finding with a picture, and the page's own errors,
// layout checks and stuck spinners are looked at after every step like in the crawl. Selectors are the app's structure, never a
// sentence, so a language does not matter.

const SHELL = "(document.querySelector('.settings') ? 'settings' : (document.querySelector('.shell')?.dataset.screen ?? ''))";
const LAYER = "!!document.querySelector('.pal, dialog[open], [aria-modal=true], [popover]:popover-open, [role=menu], [role=alertdialog], .st-menu:not(.leaving)')";
const COMPOSER = '.composer textarea';

async function until(ctx, expression, ms = 4000) {
  for (let waited = 0; waited < ms; waited += 150) {
    if (await ctx.m.eval(expression).catch(() => false)) return true;
    await ctx.sleep(150);
  }
  return false;
}

/** A failed expectation: written down with a picture, never thrown, so the journey goes on. */
async function expect(ctx, ok, detail, rect) {
  if (!ok) await ctx.add('journey', detail, rect);
  return ok;
}

/** After a step: the page's errors, anything stuck, anything laid out wrong. */
async function look(ctx, step) {
  ctx.step = step;
  await ctx.page('settle()');
  await ctx.drain();
  const busy = await ctx.page('busy()');
  if (busy.length) {
    await ctx.sleep(5200);
    const still = await ctx.page('busy()');
    if (still.length) await ctx.add('stuck-busy', `still busy 5 s after ${step}: ${still.slice(0, 2).join('; ')}`);
  }
  await ctx.audit();
}

const chatHome = async (ctx) => {
  await ctx.closeLayers();
  await ctx.m.chord('1', ['Control']);
  await ctx.sleep(200);
  await ctx.m.chord('n', ['Control']);
  return until(ctx, `${SHELL} === 'chat.new'`);
};

/** A conversation of the sidebar by (part of) its title, in the projects area; any one when none has that title (a seed of other data). */
async function openConversation(ctx, title) {
  await ctx.closeLayers();
  await ctx.m.chord('2', ['Control']);
  await until(ctx, "!!document.querySelector('.projects .prow .item')");
  // A project the person was in is open already, and a second click on it folds it: look once the list has settled.
  await ctx.sleep(500);
  if (!(await ctx.exists('.projects .conversation-title'))) await ctx.clickSelector('.projects .prow .item');
  await until(ctx, "!!document.querySelector('.projects .conversation-title')", 2000);
  const at = await ctx.m.eval(`(() => { const rows = [...document.querySelectorAll('.projects .item .conversation-title')];
    const row = rows.find((r) => r.textContent.includes(${JSON.stringify(title)})) ?? rows[0];
    if (!row) return null; row.scrollIntoView({ block: 'nearest' }); const r = row.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!at) return false;
  await ctx.m.click(at.x, at.y);
  return until(ctx, `/thread$/.test(${SHELL}) && !!document.querySelector('.composer')`);
}

const count = (ctx, selector, text) => ctx.m.eval(`[...document.querySelectorAll(${JSON.stringify(selector)})].filter((e) => e.textContent.includes(${JSON.stringify(text)})).length`);
const focusBox = (ctx) => ctx.clickSelector(COMPOSER);

async function typeAndSend(ctx, text) {
  await focusBox(ctx);
  await ctx.m.type(text);
  await ctx.sleep(150);
}

/** The one message the test build's fake AI answers (tests/fixtures/claude/chat.jsonl); any other text is never answered. */
const PROMPT = 'In one sentence: why is the sky blue?';
const WORST = `Ωmega-${'W'.repeat(80)} 🙂 مرحبا بالعالم ${'supercalifragilistic'.repeat(4)}`;

export const journeys = [
  {
    name: 'double send',
    async run(ctx) {
      if (!(await expect(ctx, await chatHome(ctx), 'the chat home did not open'))) return;
      const token = PROMPT;
      await typeAndSend(ctx, token);
      const at = await ctx.centerOf('.composer button.send:not(.stop)');
      if (!(await expect(ctx, !!at, 'no Send button once a message is typed'))) return;
      await ctx.m.doubleClick(at.x, at.y);
      // Auto may read the message for up to ten seconds before the answer starts.
      const answered = "[...document.querySelectorAll('.thread, main')].some((e) => /Sunlight/.test(e.textContent))";
      for (let i = 0; i < 30 && !(await ctx.m.eval(answered)); i++) await ctx.sleep(500);
      await look(ctx, 'a double-click on Send');
      await expect(ctx, (await ctx.m.eval(SHELL)) === 'chat.thread', `a double-click on Send ends on "${await ctx.m.eval(SHELL)}", not in the conversation it started`);
      const shown = await count(ctx, '.mine .you', token);
      await expect(ctx, shown === 1, `a double-click on Send put the message in the thread ${shown} times`);
      await expect(ctx, await ctx.m.eval(answered), 'the answer never showed after a double-click on Send (the second click may have stopped it)');
      // Enter twice in a row, quickly.
      await chatHome(ctx);
      const again = PROMPT;
      await typeAndSend(ctx, again);
      await ctx.m.key('Enter');
      await ctx.m.key('Enter');
      await ctx.sleep(3500);
      await look(ctx, 'Enter pressed twice');
      const twice = await count(ctx, '.mine .you', again);
      await expect(ctx, twice === 1, `Enter pressed twice put the message in the thread ${twice} times`);
    },
  },
  {
    name: 'close midway',
    async run(ctx) {
      // Each opener, closed with Escape, must leave nothing open and focus on something.
      const openers = [
        ['the palette', async () => { await ctx.m.key('k', ['Control']); }],
        ['the model menu', async () => { await ctx.clickSelector('.composer .model-chip'); }],
        ['the access menu', async () => { await ctx.clickSelector('.composer .permission-chip button'); }],
        ['Settings', async () => { await ctx.m.key(',', ['Control']); }],
        ['the shortcut sheet', async () => { await ctx.m.chord('?', ['Shift']); }],
        ['a row menu', async () => {
          const at = await ctx.centerOf('.side .item[aria-current=true], .side section .item');
          if (at) await ctx.m.rightClick(at.x, at.y);
        }],
      ];
      for (const [name, open] of openers) {
        await chatHome(ctx);
        await focusBox(ctx);
        await open();
        await ctx.sleep(500);
        await ctx.m.eval("document.querySelector('.pal input, .s-search')?.focus()");
        await ctx.m.type('x');
        await ctx.press('Escape');
        await ctx.sleep(300);
        // Escape clears a search in Settings first and leaves it from an empty field: one more press, no more.
        if (await ctx.m.eval("!!document.querySelector('.settings') && !document.querySelector('.s-search')?.value")) await ctx.press('Escape');
        await ctx.sleep(500);
        await look(ctx, `${name} closed with Escape midway`);
        await expect(ctx, !(await ctx.m.eval(LAYER)) && !(await ctx.exists('.settings')), `${name} is still open after Escape`);
        const focus = await ctx.page('active()');
        await expect(ctx, !focus.body, `focus fell to the page after ${name} closed with Escape`);
        // Still alive: the box takes text.
        await focusBox(ctx);
        await ctx.m.type('ok');
        await expect(ctx, (await ctx.m.eval(`document.querySelector(${JSON.stringify(COMPOSER)})?.value ?? ''`)).endsWith('ok'), `the message box does not take text after ${name} was closed`);
      }
      // A dialog closed by a click outside it.
      await chatHome(ctx);
      await ctx.m.key('k', ['Control']);
      await ctx.sleep(400);
      await ctx.m.click(20, 600);
      await ctx.sleep(500);
      await look(ctx, 'the palette closed by a click outside');
      await expect(ctx, !(await ctx.m.eval(LAYER)), 'a click outside the palette does not close it');
      await expect(ctx, !(await ctx.page('active()')).body, 'focus fell to the page after a click outside closed the palette');
    },
  },
  {
    // In the Chat area: the test build's fake AI answers only the one prompt above, and only there.
    name: 'switch while loading',
    async run(ctx) {
      if (!(await expect(ctx, await chatHome(ctx), 'the chat home did not open'))) return;
      const token = PROMPT;
      await typeAndSend(ctx, token);
      await ctx.m.key('Enter');
      // At once, three other conversations in a row, quicker than a person but not by much.
      // Rows are found by their id: a title can repeat, and its wait text changes while the answer runs.
      const rows = await ctx.m.eval("[...document.querySelectorAll('.side [data-conversation-id]')].map((e) => ({ id: e.dataset.conversationId, title: e.querySelector('.conversation-title')?.textContent.trim() ?? '' })).filter((r) => r.title && !r.title.startsWith('In one sentence')).slice(0, 3)");
      if (rows.length < 3) return void (await ctx.add('note', 'fewer than three other conversations in the Chat area: nothing to switch between'));
      for (const row of rows) {
        const at = await ctx.m.eval(`(() => { const r = [...document.querySelectorAll('.side [data-conversation-id]')].find((e) => e.dataset.conversationId === ${JSON.stringify(row.id)})?.querySelector('.item');
          if (!r) return null; const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
        if (!(await expect(ctx, at, `the conversation "${row.title}" left the sidebar before it could be clicked`))) return;
        await ctx.m.click(at.x, at.y);
        await ctx.sleep(120);
      }
      await ctx.sleep(3500);
      await look(ctx, 'switching conversations while one answers');
      const current = await ctx.m.eval("(() => { const r = document.querySelector('.side .item[aria-current=true]')?.closest('[data-conversation-id]'); return { id: r?.dataset.conversationId ?? '', title: r?.querySelector('.conversation-title')?.textContent.trim() ?? '' }; })()");
      await expect(ctx, current.id === rows.at(-1).id, `after switching three times the open conversation is "${current.title}", not the last one clicked ("${rows.at(-1).title}")`);
      await expect(ctx, (await count(ctx, '.mine .you', token)) === 0, 'the message sent in one conversation shows in another');
      // Back to the first: its message and the answer are there.
      const back = await ctx.m.eval(`(() => { const r = [...document.querySelectorAll('.side .item .conversation-title')].find((e) => e.textContent.includes('In one sentence'));
        if (!r) return null; const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
      if (await expect(ctx, !!back, 'the conversation that was left while answering is not in the list')) {
        await ctx.m.click(back.x, back.y);
        await ctx.sleep(1500);
        await look(ctx, 'going back to the conversation that answered');
        await expect(ctx, (await count(ctx, '.mine .you', token)) === 1, 'the conversation that was left while answering lost its message');
        await expect(ctx, await ctx.m.eval("[...document.querySelectorAll('main')].some((e) => /Sunlight/.test(e.textContent))"), 'the answer that came while the conversation was out of sight is not there');
      }
    },
  },
  ...[[720, 900], [1024, 768]].map(([w, h]) => ({
    name: `narrow ${w}x${h}`,
    async run(ctx) {
      const full = ctx.opts.size;
      const stops = [
        ['chat home', chatHome],
        ['a conversation', (c) => openConversation(c, 'Login com Google')],
        ['the side panel', async (c) => { if (await openConversation(c, 'Login com Google')) { await c.m.key('.', ['Control']); await c.sleep(600); return true; } return false; }],
        ['Settings', async (c) => { await c.closeLayers(); await c.m.key(',', ['Control']); return until(c, "!!document.querySelector('.settings')"); }],
        ['the palette', async (c) => { await c.closeLayers(); await c.m.key('k', ['Control']); return until(c, "!!document.querySelector('.pal')"); }],
        ['the catalog', async (c) => { await c.closeLayers(); await c.m.chord('3', ['Control']); return until(c, `${SHELL} === 'catalog'`); }],
      ];
      for (const [name, go] of stops) {
        // Get there at full size (the way is the same for everyone), then narrow the window onto it.
        await ctx.m.resize(full.w, full.h);
        if (!(await go(ctx))) { await ctx.add('journey', `${name} did not open at full size`); continue; }
        await ctx.m.resize(w, h);
        await ctx.sleep(500);
        await look(ctx, `${name} at ${w}x${h}`);
        if (name === 'chat home' || name === 'a conversation') {
          await expect(ctx, (await ctx.centerOf(COMPOSER))?.y < h, `the message box is below the window at ${w}x${h}`);
        }
      }
      await ctx.m.resize(full.w, full.h);
    },
  })),
  {
    name: 'keyboard only',
    async run(ctx) {
      await chatHome(ctx);
      await focusBox(ctx);
      // Tab through the home: every stop has a name and a visible mark, and the page never takes the focus.
      const seen = new Set();
      let wrapped = 0;
      for (let i = 0; i < 40; i++) {
        await ctx.press('Tab');
        const now = await ctx.page('active()');
        // Past the last stop the focus leaves the page and comes back at the first: once is the browser, twice is a trap.
        if (now.body) { if (wrapped++) await expect(ctx, false, `Tab number ${i + 1} from the message box lands on the page itself again`); continue; }
        if (!/\|[^|]+$/.test(now.sig) || /\|$/.test(now.sig)) await expect(ctx, false, `Tab stop ${now.sig} has no name for a screen reader`);
        if (!now.ring) await expect(ctx, false, `Tab stop ${now.sig} shows no focus mark`);
        if (seen.has(now.sig)) break;
        seen.add(now.sig);
      }
      await look(ctx, 'Tab through the chat home');
      // The model menu from the keyboard: open, move, pick, back on its button.
      await chatHome(ctx);
      await ctx.m.eval("document.querySelector('.composer .model-chip')?.focus()");
      await ctx.press('Enter');
      await ctx.sleep(400);
      await expect(ctx, await ctx.m.eval(LAYER), 'Enter on the model chip does not open its menu');
      await ctx.press('Tab');
      await ctx.press('Escape');
      await ctx.sleep(400);
      await look(ctx, 'the model menu from the keyboard');
      await expect(ctx, !(await ctx.m.eval(LAYER)), 'Escape does not close the model menu');
      const back = await ctx.page('active()');
      await expect(ctx, !back.body, 'focus fell to the page after the model menu closed from the keyboard');
      // The palette from the keyboard: open, type, move, choose.
      await ctx.m.key('k', ['Control']);
      await ctx.sleep(400);
      await ctx.m.type('conf');
      await ctx.sleep(300);
      await ctx.press('ArrowDown');
      await ctx.press('Enter');
      await ctx.sleep(700);
      await look(ctx, 'the palette from the keyboard');
      await expect(ctx, !(await ctx.m.eval("!!document.querySelector('.pal')")), 'Enter in the palette leaves it open');
      await expect(ctx, !(await ctx.page('active()')).body, 'focus fell to the page after the palette closed by Enter');
      // Settings from the keyboard: Tab to a page, Enter, Escape out.
      await ctx.closeLayers();
      await ctx.m.key(',', ['Control']);
      await ctx.sleep(600);
      for (let i = 0; i < 4; i++) await ctx.press('Tab');
      await ctx.press('Enter');
      await ctx.sleep(500);
      await look(ctx, 'Settings from the keyboard');
      await ctx.press('Escape');
      await ctx.sleep(500);
      await expect(ctx, !(await ctx.exists('.settings')), 'Escape does not leave Settings');
      await expect(ctx, !(await ctx.page('active()')).body, 'focus fell to the page after Settings closed with Escape');
    },
  },
  {
    name: 'rapid keys',
    async run(ctx) {
      // Shortcuts pressed faster than the screen answers: it ends on a screen, with nothing half open and no error.
      await chatHome(ctx);
      const strokes = [['2', ['Control']], ['1', ['Control']], ['k', ['Control']], ['Escape', []], [',', ['Control']], ['Escape', []], ['3', ['Control']], ['k', ['Control']], ['k', ['Control']],
        ['1', ['Control']], ['n', ['Control']], ['b', ['Control']], ['b', ['Control']], ['2', ['Control']], ['3', ['Control']], ['1', ['Control']], [',', ['Control']], ['k', ['Control']], ['Escape', []], ['Escape', []]];
      for (const [key, modifiers] of strokes) {
        await (key === 'Escape' ? ctx.m.key('Escape') : ctx.m.chord(key, modifiers));
        await ctx.sleep(35);
      }
      await ctx.sleep(900);
      await look(ctx, 'twenty shortcuts in a row');
      await ctx.closeLayers();
      await ctx.sleep(500);
      await expect(ctx, !(await ctx.m.eval(LAYER)) && !(await ctx.exists('.settings')), 'something stays open after twenty shortcuts and Escape');
      const place = await ctx.m.eval(SHELL);
      await expect(ctx, /^(chat|project)\.|^catalog$/.test(place), `twenty shortcuts end on "${place}", not on a screen`);
    },
  },
  {
    name: 'resize with something open',
    async run(ctx) {
      const full = ctx.opts.size;
      const openers = [
        ['the model menu', async () => { await ctx.clickSelector('.composer .model-chip'); }],
        ['the access menu', async () => { await ctx.clickSelector('.composer .permission-chip button'); }],
        ['the palette', async () => { await ctx.m.key('k', ['Control']); await ctx.sleep(400); }],
        ['Settings', async () => { await ctx.m.key(',', ['Control']); await ctx.sleep(600); }],
      ];
      for (const [name, open] of openers) {
        await chatHome(ctx);
        await ctx.m.resize(full.w, full.h);
        await open();
        await ctx.sleep(300);
        if (!(await expect(ctx, (await ctx.m.eval(LAYER)) || (await ctx.exists('.settings')), `${name} did not open`))) continue;
        for (const [w, h] of [[720, 900], [1024, 768], [full.w, full.h]]) {
          await ctx.m.resize(w, h);
          await ctx.sleep(500);
          await look(ctx, `${name} open while the window becomes ${w}x${h}`);
        }
        await ctx.closeLayers();
      }
    },
  },
  {
    name: 'long names',
    async run(ctx) {
      // A conversation renamed to the worst name, seen everywhere a name is shown.
      if (!(await expect(ctx, await openConversation(ctx, 'Login com Google'), 'a conversation did not open'))) return;
      const at = await ctx.centerOf('.projects .item[aria-current=true]:has(.conversation-title)');
      if (at) await ctx.m.rightClick(at.x, at.y);
      await ctx.sleep(1000);
      const renamed = await ctx.clickLabel(/Mudar o nome|Rename|Renombrar|Renommer|Umbenennen/i);
      if (await expect(ctx, renamed, 'the row menu has no rename')) {
        await ctx.sleep(300);
        await ctx.m.chord('a', ['Control']);
        await ctx.m.type(WORST);
        await ctx.press('Enter');
        await ctx.sleep(600);
        await look(ctx, 'a conversation with the worst name: its sidebar row and top bar');
        // The name is longer than any window: the window's own buttons must stay in it at the narrow sizes.
        for (const [w, h] of [[1024, 768], [720, 900]]) {
          await ctx.m.resize(w, h);
          await ctx.sleep(500);
          await look(ctx, `the worst name in the top bar at ${w}x${h}`);
          await expect(ctx, await ctx.m.eval('document.scrollingElement.scrollWidth <= innerWidth'), `the worst name makes the page wider than the window at ${w}x${h}`);
          await expect(ctx, await ctx.m.eval('(() => { const b = document.querySelector(".caption button:last-child"); return !b || b.getBoundingClientRect().right <= innerWidth; })()'), `the window's buttons are out of the window at ${w}x${h}`);
        }
        await ctx.m.resize(ctx.opts.size.w, ctx.opts.size.h);
        await ctx.m.key('k', ['Control']);
        await ctx.sleep(500);
        await look(ctx, 'the worst name in the palette');
        await ctx.closeLayers();
        await chatHome(ctx);
        await look(ctx, 'the worst name on the chat home');
      }
      // A very long message with no spaces and many lines, in the box and then in the thread.
      await chatHome(ctx);
      await focusBox(ctx);
      await ctx.m.type(`${'x'.repeat(600)}\n${'y '.repeat(400)}\n${WORST}`);
      await ctx.sleep(300);
      await look(ctx, 'a long message in the message box');
      const box = await ctx.centerOf(COMPOSER);
      await expect(ctx, !!box && box.h < ctx.opts.size.h * 0.6, `the message box grows to ${Math.round(box?.h ?? 0)} px, more than 60% of the window`);
      await ctx.m.key('Enter');
      await ctx.sleep(3500);
      await look(ctx, 'a long message in the thread');
      await expect(ctx, await ctx.m.eval('document.scrollingElement.scrollWidth <= innerWidth'), 'the page is wider than the window after a long message');
    },
  },
];
