// The screens the crawler visits: a name, `go` (from any state, gets there with real keys and clicks; answers whether it did),
// and `here` (a page expression: is this screen still in front?). `expand` turns one entry into one per live part (each
// Settings page, each tab of the side panel). Selectors are the app's own structure, never a sentence, so a language does not matter.

const SHELL = "(document.querySelector('.settings') ? 'settings' : (document.querySelector('.shell')?.dataset.screen ?? ''))";
const NO_LAYER = "!document.querySelector('.pal, dialog[open], [aria-modal=true], [role=menu]')";

/** Waits (at most `ms`) until the page expression is true. */
async function until(ctx, expression, ms = 4000) {
  for (let waited = 0; waited < ms; waited += 150) {
    if (await ctx.m.eval(expression).catch(() => false)) return true;
    await ctx.sleep(150);
  }
  return false;
}

async function chatHome(ctx) {
  await ctx.closeLayers();
  await ctx.m.chord('1', ['Control']);
  await ctx.sleep(200);
  await ctx.m.chord('n', ['Control']);
  return until(ctx, `${SHELL} === 'chat.new'`);
}

async function projectHome(ctx) {
  await ctx.closeLayers();
  await ctx.m.chord('2', ['Control']);
  await ctx.sleep(200);
  if (!(await ctx.exists('.projects .prow .item'))) return false;
  // The project's own page is its new-task page: from a conversation it is Ctrl N, not a second click on the project.
  if (!(await until(ctx, `${SHELL} === 'project.new'`, 300))) {
    await ctx.clickSelector('.projects .prow .item');
    await ctx.sleep(300);
    await ctx.m.chord('n', ['Control']);
  }
  return until(ctx, `${SHELL} === 'project.new'`);
}

/** The first conversation with an answer in it: the boards' "Login com Google" when there, else the first row of the sidebar. */
async function conversation(ctx) {
  await ctx.closeLayers();
  if (!(await ctx.exists('.projects .prow .item'))) {
    await ctx.m.chord('1', ['Control']);
    await ctx.sleep(200);
    if (!(await ctx.clickSelector('.chat-groups .item, .side section .item:not(.s-back)'))) return false;
  } else {
    await ctx.m.chord('2', ['Control']);
    await ctx.sleep(200);
    if (!(await ctx.exists('.projects .conversation-title'))) await ctx.clickSelector('.projects .prow .item');
    const wanted = await ctx.m.eval(`(() => { const rows = [...document.querySelectorAll('.projects .item .conversation-title')];
      const row = rows.find((r) => /Login com Google/.test(r.textContent)) ?? rows[0]; if (!row) return null; row.scrollIntoView({ block: 'nearest' });
      const r = row.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!wanted) return false;
    await ctx.m.click(wanted.x, wanted.y);
  }
  return until(ctx, `/thread$/.test(${SHELL}) && !!document.querySelector('.composer')`);
}

const openSettings = async (ctx) => {
  await ctx.closeLayers();
  await ctx.m.key(',', ['Control']);
  return until(ctx, "!!document.querySelector('.settings')");
};

const openPane = async (ctx) => {
  if (!(await conversation(ctx))) return false;
  await ctx.m.key('.', ['Control']);
  return until(ctx, "!!document.querySelector('.runcol [role=tab]')");
};

/** A composer chip's menu: click the nth control with a popup in the composer's bar. */
const chip = (name, where, selector) => ({
  name,
  go: async (ctx) => {
    if (!(await where(ctx))) return false;
    if (!(await ctx.clickSelector(selector))) return false;
    return until(ctx, "!!document.querySelector('[popover]:popover-open, [role=menu], [role=listbox], [role=dialog]:not(.ctx-panel)')");
  },
  here: "!!document.querySelector('[popover]:popover-open, [role=menu], [role=listbox], [role=alertdialog]')",
});

export const screens = [
  { name: 'chat home', go: chatHome, here: `${SHELL} === 'chat.new' && ${NO_LAYER}` },
  { name: 'project home', go: projectHome, here: `${SHELL} === 'project.new' && ${NO_LAYER}` },
  { name: 'conversation', go: conversation, here: `/thread$/.test(${SHELL}) && ${NO_LAYER}` },
  {
    name: 'side panel',
    go: openPane,
    here: "!!document.querySelector('.runcol') && " + NO_LAYER,
    // One screen per tab.
    async expand(ctx) {
      const count = await ctx.m.eval("document.querySelectorAll('.runcol [role=tab]').length");
      return Array.from({ length: count }, (_, i) => ({
        name: `side panel tab ${i + 1}`,
        go: async (c) => (await openPane(c)) && (await c.clickNth('.runcol [role=tab]', i)) && (await c.sleep(600), true),
        here: `document.querySelectorAll('.runcol [role=tab]')[${i}]?.getAttribute('aria-selected') === 'true' && ${NO_LAYER}`,
      }));
    },
  },
  {
    name: 'settings',
    go: openSettings,
    here: "!!document.querySelector('.settings')",
    // One screen per page of Settings (the catalog and the shortcut sheet have screens of their own).
    async expand(ctx) {
      const pages = await ctx.m.eval("[...document.querySelectorAll('.s-nav .item')].map((b, i) => ({ i, name: b.textContent.replace(/Esc$/, '').trim(), back: b.classList.contains('s-back') })).filter((p) => !p.back)");
      return pages.map(({ i, name }) => ({
        name: `settings: ${name}`,
        go: async (c) => (await openSettings(c)) && (await c.clickNth('.s-nav .item', i)) && (await c.sleep(500), true),
        here: "!!document.querySelector('.settings')",
      }));
    },
  },
  {
    name: 'palette',
    go: async (ctx) => {
      await ctx.closeLayers();
      // From the message box, as a person has it: the palette gives focus back there.
      await ctx.clickSelector('.composer textarea');
      await ctx.m.key('k', ['Control']);
      return until(ctx, "!!document.querySelector('.pal')");
    },
    here: "!!document.querySelector('.pal')",
  },
  {
    name: 'catalog',
    go: async (ctx) => {
      await ctx.closeLayers();
      await ctx.m.chord('3', ['Control']);
      return until(ctx, `${SHELL} === 'catalog'`);
    },
    here: `${SHELL} === 'catalog' && ${NO_LAYER}`,
  },
  {
    name: 'shortcut sheet',
    go: async (ctx) => {
      await ctx.closeLayers();
      await ctx.m.chord('?', ['Shift']);
      return until(ctx, "!!document.querySelector('.keys-sheet')");
    },
    here: "!!document.querySelector('.keys-sheet')",
  },
  chip('chat home: model menu', chatHome, '.composer .model-chip'),
  chip('chat home: access menu', chatHome, '.composer .permission-chip button'),
  chip('conversation: model menu', conversation, '.composer .model-chip'),
  chip('conversation: access menu', conversation, '.composer .permission-chip button'),
  {
    name: 'conversation row menu',
    go: async (ctx) => {
      await ctx.closeLayers();
      if (!(await conversation(ctx))) return false;
      const at = await ctx.centerOf('.projects .item[aria-current=true], .item[aria-current=true]');
      if (!at) return false;
      await ctx.m.rightClick(at.x, at.y);
      return until(ctx, "!!document.querySelector('[role=menu]')");
    },
    here: "!!document.querySelector('[role=menu]')",
  },
  {
    name: 'first run',
    go: async (ctx) => (await ctx.exists('.fr-stage')),
    here: "!!document.querySelector('.fr-stage')",
  },
];
