import { atSize } from './at-size.ts';
import { escapeClosesList } from '../../ui/bar.ts';
import { check, equal, ok } from './check.ts';

// The checks that look at the real stylesheet (styles.css is part of the test build): a piece of markup is placed on the
// page for a moment, asked what the browser makes of it, and removed.

function onPage<T>(html: string, look: (root: HTMLElement) => T): T {
  const root = document.createElement('div');
  root.innerHTML = html;
  document.body.append(root);
  try {
    return look(root);
  } finally {
    root.remove();
  }
}

check('ambient: the promoted glow is bounded by its visible mask and keeps the beam aligned', () => {
  for (const width of [720, 1440]) {
    onPage(`<div class="ambient" style="position:relative;inset:auto;width:${width}px;height:900px;--amb-beam:block">
      <div class="amb amb-beam"><div class="beam"><i></i><i></i></div></div>
      <div class="amb amb-glow"><div class="amb-beam"><div class="beam"><i></i><i></i></div></div></div>
    </div>`, (root) => {
      const glow = root.querySelector<HTMLElement>('.amb-glow')!;
      const bounds = glow.getBoundingClientRect();
      // The existing mask's 170 px circle, centred 60 px above the stage, ends at y = 110.
      ok(bounds.width <= 340 && bounds.height <= 110, 'transparent mask pixels must not promote a stage-sized surface');
      const beam = root.querySelector('.amb-beam .beam')!.getBoundingClientRect();
      const highlight = glow.querySelector('.beam')!.getBoundingClientRect();
      for (const key of ['x', 'y', 'width', 'height'] as const) {
        ok(Math.abs(beam[key] - highlight[key]) < 0.5, `the clipped glow keeps the original beam ${key}`);
      }
    });
  }
});

check('sidebar: a row hides its buttons by opacity, so the keyboard can still reach them; the "+" of a heading always shows', () => {
  onPage('<section class="projects"><div class="group-h"><button class="plus">+</button></div><div class="prow"><button class="item">p</button><button class="more">⋯</button><button class="plus">+</button></div></section>', (root) => {
    equal(getComputedStyle(root.querySelector('.group-h .plus')!).opacity, '1', 'adding needs no hover');
    for (const plus of root.querySelectorAll<HTMLElement>('.prow > :is(.plus, .more)')) {
      const style = getComputedStyle(plus);
      equal(style.visibility, 'visible', 'visibility:hidden would take it out of the tab order');
      equal(style.opacity, '0', 'it is only invisible until the pointer or the focus comes near');
      plus.focus();
      equal(document.activeElement, plus, 'it takes the focus');
    }
  });
});

check('sidebar: the search box shows a focus outline for the keyboard', () => {
  // A hidden test window never has the focus, so :focus-within cannot be triggered; the rule itself is read instead.
  const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).filter((r): r is CSSStyleRule => r instanceof CSSStyleRule);
  const rule = rules.find((r) => r.selectorText === '.search:focus-within');
  ok(rule, 'a rule for the focused search box');
  // With a var() inside, the shorthand stays whole in the style sheet.
  const outline = rule.style.getPropertyValue('outline');
  ok(/[2-9]px solid/.test(outline) && outline.includes('--accent-text'), `a visible outline in the accent colour, not "${outline}"`);
});

check('thread: a numbered list keeps the number it starts at', () => {
  onPage('<div class="md"><ol start="5"><li>five</li><li value="9">nine</li></ol></div>', (root) => {
    const li = root.querySelector('li')!;
    // The marker is drawn from the list item's own counter, which follows `start` and `value`; a counter of the list's own
    // would begin at 1 whatever the list says.
    ok(getComputedStyle(li, '::before').content.includes('list-item'), getComputedStyle(li, '::before').content);
    ok(!getComputedStyle(root.querySelector('ol')!).counterReset.includes('step'));
  });
});

check('first run: the primary button stays inside the stage at 1440x900 and at the minimum window, however tall the step is', () => {
  for (const [w, h] of [[1440, 900], [720, 480]] as const) {
    // A step far taller than the stage must scroll under a footer that stays.
    onPage(
      `<div style="position:fixed;left:0;top:0;width:${w}px;height:${h}px;display:grid"><div class="fr-stage"><div class="firstrun"><div style="height:2000px"></div><div class="first-foot"><button class="btn primary big">Continue</button></div></div></div></div>`,
      (root) => {
        const frame = root.firstElementChild!.getBoundingClientRect();
        const button = root.querySelector('.btn.primary')!.getBoundingClientRect();
        ok(button.top >= frame.top && button.bottom <= frame.bottom, `${w}x${h}: the button is at ${button.top}-${button.bottom}, the window at ${frame.top}-${frame.bottom}`);
      },
    );
  }
});

check('forced colors: boundaries, selection and status remain visible', () => {
  const groups = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules])
    .filter((rule): rule is CSSMediaRule => rule instanceof CSSMediaRule && rule.media.mediaText === '(forced-colors: active)');
  ok(groups.length > 0, 'forced-colors rules exist');
  const original = groups.map((group) => group.media.mediaText);
  try {
    for (const group of groups) group.media.mediaText = 'all';
    onPage('<div class="st-card"></div><div class="composer"></div><div class="ask"><button class="btn primary">Allow</button><button class="q-opt on"><span class="q-mark"></span></button></div><button class="item" aria-current="true">Selected</button><div class="urow"><span class="meter"><i></i><b class="expected"></b></span></div><input class="sw2" type="checkbox" checked><span class="run-dot"></span><button class="dot" aria-pressed="true"></button><button class="preset" aria-pressed="true"><span class="thumb"></span></button>', (root) => {
      for (const selector of ['.st-card', '.composer', '.ask', '.ask .btn', '.q-opt', '.q-mark', '.meter', '.meter i', '.expected', '.run-dot', '.dot']) {
        const style = getComputedStyle(root.querySelector(selector)!);
        ok(parseFloat(style.borderTopWidth) > 0 || parseFloat(style.borderLeftWidth) > 0, selector + ' has a visible edge');
      }
      for (const selector of ['.item', '.dot', '.preset .thumb']) {
        const style = getComputedStyle(root.querySelector(selector)!);
        ok(parseFloat(style.outlineWidth) >= 2 && style.outlineStyle !== 'none', selector + ' has a selected outline');
      }
      equal(getComputedStyle(root.querySelector('.sw2')!).appearance, 'auto', 'switch uses the native control');
      const rules = groups.flatMap((group) => [...group.cssRules]).filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule);
      ok(rules.some((rule) => rule.selectorText === ':focus-visible' && rule.style.outline.toLowerCase().includes('highlight')), 'keyboard focus uses a system highlight');
      ok(rules.some((rule) => rule.selectorText.includes('.composer:focus-within') && rule.style.outline.toLowerCase().includes('highlight')), 'composer focus remains visible');
    });
  } finally {
    groups.forEach((group, i) => group.media.mediaText = original[i]!);
  }
});

check('home: the greeting stays at the same height however much sits under the composer', () => {
  for (const [width, height] of [[1920, 1080], [1280, 800]]) {
    const top = (below: number) =>
      onPage(`<div class="work" style="position:fixed;left:0;top:0;width:${width}px;height:${height}px">
        <div class="thread welcome"><div class="welcome-grid"><div class="w-main">
          <h1 class="display hello">Hello</h1><div style="height:120px"></div><div style="height:${below}px"></div>
        </div></div></div></div>`, (root) => root.querySelector('h1')!.getBoundingClientRect().top);
    equal(top(0), top(1600), `${width}x${height}: a tall block under the composer does not move the heading`);
  }
});

check('sidebar: the open conversation looks different from a row under the pointer', () => {
  // A check cannot hover, so the two rules are read, and the open row is then asked for its colour.
  const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).filter((r): r is CSSStyleRule => r instanceof CSSStyleRule);
  const ground = (selector: string) => rules.find((r) => r.selectorText === selector)?.style.getPropertyValue('background');
  const [hover, open] = [ground('.side-scroll .crow > .item:hover'), ground('.side-scroll .crow > .item[aria-current="true"]')];
  ok(hover && open && hover !== open, `under the pointer ${hover}, open ${open}`);
  onPage('<div class="side-scroll"><div class="crow"><button class="item" aria-current="true">a</button></div><i style="background:var(--s3)"></i></div>', (root) => {
    equal(getComputedStyle(root.querySelector('.item')!).backgroundColor, getComputedStyle(root.querySelector('i')!).backgroundColor, 'the same surface as the open page in Settings');
  });
});

check('work panel: the Activity tab does not outshine the open tab when something waits somewhere', () => {
  onPage(`<div class="dock-tabs"><button class="btn ghost dock-tab" aria-selected="true">Changes</button>
    <button class="btn ghost dock-tab" aria-selected="false">Terminal</button><button class="btn ghost dock-tab need" aria-selected="false">Activity</button></div>`, (root) => {
    const [open, other, activity] = [...root.querySelectorAll('.dock-tab')].map((tab) => getComputedStyle(tab).color);
    equal(activity, other, 'the same ink as its neighbour');
    ok(open !== other, 'and the open tab is the one that stands out');
  });
});

check('changes: every line of a diff ends on a whole pixel, so no hairline crosses a red or green block', () => {
  for (const size of [12, 13, 14, 16, 18]) {
    onPage(`<div class="dock-panel"><pre class="change-patch numbered-patch" style="font-size:${size}px"><span class="patch-line del" style="content-visibility:visible">-a</span></pre></div>`, (root) => {
      for (const line of root.querySelectorAll('.patch-line')) {
        const { height } = line.getBoundingClientRect();
        equal(height, Math.round(height), `text of ${size} px gives rows of ${height} px`);
      }
    });
  }
});

check('composer: its choices keep their text size when the conversation starts, on a full-HD window', async () => {
  const composer = '<form class="composer"><div class="cbar"><button type="button" class="chip model-chip">Auto</button><button type="button" class="send">Send</button></div></form>';
  await atSize(1920, 1000, `<div class="work"><div class="thread welcome"><div class="welcome-grid">${composer}</div></div><div class="dock">${composer}</div></div>`, (page) => {
    for (const part of ['.model-chip', '.send']) {
      const [home, conversation] = [...page.querySelectorAll(part)].map((el) => page.defaultView!.getComputedStyle(el).fontSize);
      equal(conversation, home, `${part} in a conversation against the home`);
    }
  });
});

check("fields: the faint words of an empty box take the look's ink, also in a box with no style of its own", () => {
  onPage('<div class="skill-ask" style="color:var(--ink-3)"><textarea placeholder="p"></textarea><input placeholder="p"></div>', (root) => {
    const ink = getComputedStyle(root.firstElementChild!).color;
    for (const box of root.querySelectorAll('textarea, input')) equal(getComputedStyle(box, '::placeholder').color, ink);
  });
});

check('sidebar: a quota sentence that wraps does not write over itself at a large text size', () => {
  onPage('<div class="foot-row" style="--fs-xs:16px"><button class="vendor unread"><span class="unavailable">Usage shows once it reports</span></button></div>', (root) => {
    const s = getComputedStyle(root.querySelector('.unavailable')!);
    ok(parseFloat(s.lineHeight) >= parseFloat(s.fontSize), `lines of ${s.lineHeight} for letters of ${s.fontSize}`);
  });
});

check('large text: a setting with a long explanation keeps its lines apart', () => {
  onPage('<div class="settings" style="--fs-sm:17px;--fs-ui:18px"><span class="st-name">n</span><span class="st-hint">h</span><div class="acct-who"><b>b</b></div><span class="acct-plan">p</span></div>', (root) => {
    for (const one of root.querySelectorAll('.st-name, .st-hint, b, .acct-plan')) {
      const s = getComputedStyle(one);
      ok(parseFloat(s.lineHeight) >= parseFloat(s.fontSize), `${one.className || one.tagName}: lines of ${s.lineHeight} for letters of ${s.fontSize}`);
    }
  });
});

check('catalog: a long pasted link that finds nothing wraps inside the screen', () => {
  onPage(`<div class="catalog-empty" style="width:400px"><p>${'w'.repeat(200)}</p></div>`, (root) => {
    const p = root.querySelector('p')!;
    ok(p.getBoundingClientRect().width <= 400 && p.scrollWidth <= 400, `the sentence is ${p.scrollWidth} wide`);
  });
});

check("catalog: the name of one of Faber's skills keeps its line beside a long explanation", () => {
  onPage(`<div class="catalog-guides" style="width:440px"><details class="catalog-fold"><summary><svg class="i sm"></svg><span>Test a screen</span><span class="hint">${'opens the screen on a phone '.repeat(5)}</span></summary></details></div>`, (root) => {
    const name = root.querySelector<HTMLElement>('summary > span')!;
    ok(name.getBoundingClientRect().height < 30, `the name is ${name.getBoundingClientRect().height} tall`);
  });
});

check("lists: each one opens in the app's own look, not the system's blue one", () => {
  const list = '<select><option>One</option></select>';
  const places = [
    '<select class="pill"></select>', '<select class="mode-pick"></select>', '<select class="field"></select>', `<label class="chip choose">${list}</label>`, `<label class="field catalog-scope"><span>Source</span>${list}</label>`,
    `<div class="always-places"><ul><li><label>${list}</label></li></ul></div>`,
  ];
  onPage(places.join(''), (root) => {
    const lists = [...root.querySelectorAll('select')];
    equal(lists.length, places.length);
    for (const one of lists) equal(getComputedStyle(one).appearance, 'base-select', one.parentElement!.className || one.className);
  });
});

check('lists: Escape on an open one leaves the page where it is', () => {
  let open: Element | null = document.body, heard = 0;
  const stop = escapeClosesList(() => open);
  const page = (e: KeyboardEvent) => { if (e.key === 'Escape') heard++; };
  document.addEventListener('keydown', page);
  const press = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  try {
    press();
    equal(heard, 0, 'the page did not hear it');
    open = null;
    press();
    equal(heard, 1, 'with no list open it did');
  } finally {
    document.removeEventListener('keydown', page);
    stop();
  }
});

check('answers: a table never cuts a word in the middle, and a long link still wraps inside it', () => {
  const long = 'Models with four burners usually ask for their own circuit, and a person has to check it first';
  onPage(`<div class="md" style="width:560px"><table><tr><td><b>Installation</b></td>${`<td>${long}</td>`.repeat(3)}</tr></table><table><tr><td><a href="#">https://example.com/${'a'.repeat(300)}</a></td></tr></table></div>`, (root) => {
    const lines = new Range(), [words, link] = root.querySelectorAll('table');
    lines.selectNodeContents(root.querySelector('b')!);
    equal(lines.getClientRects().length, 1, 'the first word stays whole');
    ok(link!.scrollWidth <= 560 && words!.getBoundingClientRect().width <= 560, `the link's table is ${link!.scrollWidth} wide`);
  });
});

check("folds: one with no arrow of its own takes the app's, never the browser's triangle", () => {
  onPage('<details><summary>Code</summary></details><details><summary><svg class="i sm"></svg><span>Skill</span></summary></details>', (root) => {
    const [plain, drawn] = root.querySelectorAll('summary');
    equal(getComputedStyle(plain!).listStyleType, 'none');
    equal(getComputedStyle(plain!, '::after').width, '5px');
    equal(getComputedStyle(drawn!, '::after').content, 'none', 'one arrow is enough');
  });
});

check('answers: the mark of an answer that stopped stays on the line of its words', () => {
  onPage(`<div class="faber-act" style="width:360px"><div class="faber-act-line"><span class="st"><svg class="i sm" viewBox="0 0 24 24"></svg></span><span>${'Faber was closed while this ran. '.repeat(5)}</span><button type="button">Continue</button></div></div>`, (root) => {
    const [mark, words] = root.querySelectorAll('.faber-act-line > span');
    ok(words!.getBoundingClientRect().left > mark!.getBoundingClientRect().left && words!.getBoundingClientRect().top < mark!.getBoundingClientRect().bottom, 'side by side');
  });
});

check('answers: beside an open panel, the card of a made file keeps both buttons in view and the cost is whole', () => {
  onPage(`<div style="width:403px"><div class="files"><div class="file"><div><span>orcamento-festa-30-pessoas-final.xlsx</span><small>5,7 kB</small><button class="btn">Salvar...</button><button class="btn">Mostrar</button></div></div></div>
    <article class="ai"><div class="actions"><span class="foot">Pronto · atualizado agora há pouco</span><button type="button" class="iconbtn"></button><button type="button" class="iconbtn"></button><button type="button" class="iconbtn"></button><span class="when">10:22 · 46 s</span><span class="cost">US$ 0,16</span></div></article></div>`, (root) => {
    const edge = root.querySelector('.files')!.getBoundingClientRect().right;
    ok(root.querySelector('.file .btn:last-child')!.getBoundingClientRect().right <= edge, 'the last button is inside');
    const cost = root.querySelector('.cost')!;
    ok(cost.scrollWidth <= cost.clientWidth && cost.getBoundingClientRect().right <= edge + 0.5, `the cost has ${cost.clientWidth} of ${cost.scrollWidth}`);
  });
});

check('answers: the card of a picture the AI made says its name once', () => {
  onPage('<div class="file"><div class="reply-media-shell"><figure><figcaption><span>loaf.png</span></figcaption></figure></div><div><span>loaf.png</span></div></div><div class="md"><div class="reply-media-shell"><figure><figcaption><span>loaf.png</span></figcaption></figure></div></div>', (root) => {
    const [card, inText] = root.querySelectorAll<HTMLElement>('figcaption');
    equal(card!.getClientRects().length, 0, 'the row under it has the name');
    ok(inText!.getClientRects().length > 0, 'one inside the words keeps its caption');
  });
});

check('menus: one with more rows than fit shows its scroll bar before the pointer comes', () => {
  onPage('<div class="st-menu" style="position:static;display:block;height:60px;overflow-y:auto"><div style="height:400px"></div></div><div class="side" style="height:60px;overflow-y:auto"><div style="height:400px"></div></div>', (root) => {
    const thumb = (el: Element) => getComputedStyle(el, '::-webkit-scrollbar-thumb').backgroundColor;
    ok(thumb(root.children[0]!) !== 'rgba(0, 0, 0, 0)', thumb(root.children[0]!));
    equal(thumb(root.children[1]!), 'rgba(0, 0, 0, 0)', 'the rest stays quiet until then');
  });
});
