// What the agent's browser reads cost, and whether its numbers hit the right control, on the bench pages (`bench/browse/`,
// written by `bench/browse/make.mjs`): the read of `src/host/pane/act.js` as the host drives it, with the numbers and the
// hashes of the last read carried between calls (`memo`) like the host does per tab. Tokens are the estimate of
// `scripts/tool-tokens.mjs`, plus `HEADER` for the lines Faber adds to every answer. docs/dev/benchmark.md has the figures.

import { appliedLook, applyLook } from '../../ui/appearance.ts';
import { check, deepEqual, equal, frames, ok } from './check.ts';
import act from '../../src/host/pane/act.js';
import { mask } from '../../src/core/browser/mask.ts';
import shop from '../../bench/browse/shop.html?raw';
import article from '../../bench/browse/article.html?raw';
import signup from '../../bench/browse/signup.html?raw';
import secrets from '../../bench/browse/secrets.html?raw';

const tokens = (text: string) => {
  let total = 0;
  for (const [piece] of text.matchAll(/\p{L}+|\p{N}+|[^\s\p{L}\p{N}]/gu)) total += /^\p{L}/u.test(piece) ? Math.ceil(piece.length / 7) : /^\p{N}/u.test(piece) ? Math.ceil(piece.length / 3) : 1;
  return total;
};
const HEADER = 60;

type Out = { view: string; memo: unknown; diff: boolean };
type Answer = { ok: boolean; why?: string; turn?: string };

async function onBench(html: string, run: (root: HTMLElement) => void | Promise<void>) {
  const look = appliedLook();
  // A prior theme's view-transition snapshot intercepts point hits as <html>; this fixture needs its live page.
  if (look) { await applyLook({ ...look, motion: 'none' }); await frames(); }
  const root = document.createElement('div');
  root.style.cssText = 'position: fixed; left: 0; top: 0; width: 900px; height: 600px; overflow: auto;';
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const scripts = [...parsed.body.querySelectorAll('script')].map((s) => s.textContent ?? '');
  parsed.body.querySelectorAll('script').forEach((s) => s.remove());
  root.append(...parsed.body.childNodes);
  document.body.append(root);
  for (const code of scripts) { const s = document.createElement('script'); s.textContent = `{ ${code} }`; root.append(s); }
  try { await run(root); } finally { root.remove(); if (look) await applyLook(look); }
}

/** The agent's side: reads and acts as the host does, keeping each answer's memo for the next call. */
function agent(root: HTMLElement) {
  let memo: unknown = null;
  const spent: number[] = [];
  const read = (controls = false): Out => {
    const out = act({ kind: 'read', view: true, controls, within: root, memo, max: 24001 }) as unknown as Out;
    memo = out.memo;
    spent.push(tokens(out.view) + HEADER);
    return out;
  };
  const click = (ref: number): Answer => act({ kind: 'click', ref, memo }) as Answer;
  const type = (ref: number, text: string): Answer => act({ kind: 'type', ref, text, memo }) as Answer;
  const refOf = (view: string, role: string, name: string, row = '') => {
    const found = view.split('\n').map((l) => new RegExp(`^\\[(\\d+)\\] ${role} "${name}"${row ? ` in "${row}"` : ''}( |$)`).exec(l)).find(Boolean);
    if (!found) throw new Error(`no ${role} "${name}" in the read:\n${view.slice(0, 600)}`);
    return Number(found[1]);
  };
  return { read, click, type, refOf, spent, total: () => spent.reduce((a, b) => a + b, 0) };
}

const words = (el: Element) =>
  [(el as HTMLElement).innerText, (el as HTMLInputElement).value, el.getAttribute('aria-label'), ...[...((el as HTMLInputElement).labels ?? [])].map((l) => l.innerText)].join(' ').replace(/\s+/g, ' ');

check('browser reads: a repeat read of the same page is a fraction of the first, and the first lists every control with a number', () =>
  onBench(shop, (root) => {
    const a = agent(root);
    const first = a.read();
    ok(first.view.startsWith('Controls ('), first.view.slice(0, 80));
    const listed = first.view.split('\n').filter((l) => /^\[\d+\] /.test(l));
    ok(listed.length >= 60, `${listed.length} controls listed`);
    equal(new Set(listed.map((l) => l.match(/^\[(\d+)\]/)![1])).size, listed.length, 'every number is its own');
    ok(first.view.includes('Spring collection') && !first.view.includes('\nAdd to cart\n'), 'the text stays, and a button label is not repeated in it');
    const again = a.read();
    equal(again.view, 'Nothing changed since your last read.');
    ok(again.diff, 'the answer says it is only changes');
    ok(a.spent[1]! <= HEADER + 12, `a read with nothing new is ${a.spent[1]} tokens`);
    const add = a.refOf(first.view, 'button', 'Add to cart', 'Wool scarf');
    equal(a.click(add).ok, true);
    const after = a.read();
    ok(after.diff && after.view.includes('Added Wool scarf to your cart.'), after.view);
    ok(a.spent[2]! * 4 <= a.spent[0]!, `a read after one click is ${a.spent[2]} tokens against ${a.spent[0]} for the first`);
    equal(a.click(add).ok, true, 'the number from the first read still holds');
  }));

check('browser reads: a long page with few controls repeats as a short diff, and the controls-only read has no text', () =>
  onBench(article, (root) => {
    const a = agent(root);
    const first = a.read();
    equal(a.read().view, 'Nothing changed since your last read.');
    const yes = a.refOf(first.view, 'button', 'Yes');
    root.scrollTop = 0;
    equal(a.click(yes).ok, true);
    const after = a.read();
    ok(after.view.includes('Thanks for the feedback.') && after.diff, after.view);
    ok(a.spent[2]! * 6 <= a.spent[0]!, `${a.spent[2]} against ${a.spent[0]}`);
    const only = agent(root).read(true);
    ok(!only.view.includes('Section 3 explains') && only.view.includes('Introduction'), 'controls only');
    ok(tokens(only.view) * 4 < a.spent[0]!, 'and far smaller');
  }));

check('browser reads: a long page is read to its end in further reads, and nothing not given is called unchanged', () =>
  onBench(`<a href="#x">Go</a>${Array.from({ length: 4000 }, (_, i) => `<p>Line ${i} of a page far longer than one answer</p>`).join('')}<p>${'word '.repeat(12000)}</p><p>The very end</p>`, (root) => {
    const a = agent(root);
    const seen = new Set<string>();
    let reads = 0;
    for (let view = ''; reads < 40 && !view.startsWith('Nothing changed'); reads++) {
      view = a.read().view;
      ok(view.length <= 24000, `${view.length} characters in one answer`);
      const last = view.split('\n').at(-1)!;
      equal(/more text lines .* `read` again/.test(last), !seen.has('The very end') && !view.includes('\nThe very end'), last);
      for (const l of view.split('\n')) if (/^(Line|The very)/.test(l)) { ok(!seen.has(l), `given twice: ${l}`); seen.add(l); }
    }
    equal(seen.size, 4001);
    // Many new lines at once: the ones only counted come with the next read.
    root.insertAdjacentHTML('beforeend', Array.from({ length: 100 }, (_, i) => `<p>News ${i}</p>`).join(''));
    ok(!a.read().view.includes('News 99') && a.read().view.includes('News 99'));
    equal(a.read().view, 'Nothing changed since your last read.');
  }));

check('browser reads: a key or a card number is never cut in two by the end of an answer', () => {
  const key = ['-----BEGIN PRI\ufeffVATE\u200b\u00a0KEY-----', ...Array.from({ length: 30 }, (_, i) => `keypart${i}`), '-----END PRIVATE KEY-----'];
  const card = ['4111', '1111', '1111', '1111'];
  // As pages write them: odd spaces and invisible characters in the first line, prices right under the card.
  const both = [...key, 'Card', ...card, ...Array.from({ length: 25 }, () => '25.00'), 'Thanks'];
  // The end of the first answer falls on every line of them in turn.
  return onBench('<pre></pre>', (root) => {
    const pre = root.querySelector('pre')!;
    let split = 0;
    for (let before = 0; before < 100; before++) {
      pre.textContent = [...Array.from({ length: 355 }, () => 'x'.repeat(64)), 'z'.repeat(before * 5 + 1), ...both, ...Array.from({ length: 100 }, () => 'y'.repeat(60))].join('\n');
      const a = agent(root);
      const answers = [a.read().view, a.read().view, a.read().view];
      ok(!answers.some((view) => view.includes('keypart')), `a part of the key is shown at ${before}`);
      const digits = answers.map((view) => view.split('\n').filter((l) => /^\d{4}$/.test(l)).length);
      equal(Math.max(...digits), 4, `the card is split ${digits.join(' + ')} at ${before}`);
      if (answers[0]!.includes('[private key hidden]') && !answers[0]!.includes('Thanks')) split++;
    }
    ok(split >= 4, `${split} answers ended near them`);
  });
});

check('browser reads: a number holds on a page whose address ends in a fragment, and not once that changed', () =>
  onBench('<button>Go on</button><p>Text</p>', (root) => {
    const before = location.href;
    try {
      for (const long of ['', 'x'.repeat(5000)]) {
        history.replaceState(history.state, '', `#/one${long}`);
        const a = agent(root);
        const go = a.refOf(a.read().view, 'button', 'Go on');
        equal(a.click(go).ok, true);
        ok(a.read().diff, 'the same page, read again');
        history.replaceState(history.state, '', `#/two${long}`);
        deepEqual([a.click(go).ok, a.click(go).why], [false, 'moved']);
      }
    } finally { history.replaceState(history.state, '', before); }
  }));

check('browser reads: a token in a line longer than a piece stays whole, and a page made to stall the read does not', () =>
  onBench('<p></p>', (root) => {
    const p = root.querySelector('p')!;
    const read = (text: string) => { p.textContent = text; return agent(root).read().view.split('\n'); };
    const token = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';
    for (const before of [1950, 1960, 1970, 1980, 1990]) {
      ok(read(`${'x '.repeat(before / 2)}${token.slice(0, 12)}\u200b${token.slice(12)} end`).some((l) => l.includes(token)), `cut in two after ${before}`);
      ok(read(`{"a":"${'x'.repeat(before)}","b":"${token}","c":"${'y'.repeat(900)}"}`).some((l) => l.includes(token)), `cut in two in a line with no space after ${before}`);
    }
    ok(!read(`${'a-'.repeat(990)}${token} end`).join().includes('ghp_'), 'a word longer than a piece is left out');
    p.style.whiteSpace = 'pre';
    ok(read('-----BEGIN PUBLIC KEY-----\nabc\n-----END PUBLIC KEY-----\nKeep your PRIVATE KEY safe.\n----------\nThe rest').includes('The rest'), 'a public key hides nothing');
    const start = performance.now();
    read(`-----BEGIN ${'PRIVATE KEY '.repeat(40_000)}`);
    read(`${'x'.repeat(1998)} `.repeat(500));
    ok(performance.now() - start < 1000, `${Math.round(performance.now() - start)} ms`);
  }));

check('browser reads: a heading stays above its text when a link reads the same, and a secret in one does not', () =>
  onBench('<ul><li><a href="#join">path.join()</a></li></ul><h2 id="join">path.join() <a href="#join">#</a></h2><h3><a href="#sep">path.sep</a></h3><p>Joins the parts.</p><h2 contenteditable="true" autocomplete="one-time-code" aria-label="Code">481516</h2>', (root) => {
    const heading = root.querySelector('h2')!;
    (heading.firstElementChild as HTMLElement).style.display = 'block';
    const text = agent(root).read().view.split('\nText:\n')[1]!;
    equal(text, '## path.join()\n### path.sep\nJoins the parts.');
  }));

check('browser reads: headings, code and tables keep the shape a person sees, and what is hidden stays out', () =>
  onBench(`<main>Loose <b>words</b> here<br>and there
    <h1>Guide</h1><div role="heading" aria-level="3">Part</div><div role="heading" aria-level="-1">Odd</div>
    <div><pre><code>if (a) {\n    go();\n\n}</code></pre><p>After it.</p></div>
    <table><thead><tr><th>Plan</th><th>Price</th><th>Note</th></tr></thead><tbody><tr><td>Basic</td><td>10</td><td></td></tr><tr><td><a href="#t">Team</a></td><td>20<br>a month</td><td>best</td></tr><tr style="display: none"><td>Old</td><td>1</td></tr></tbody></table>
    <table><tr><td>Layout</td><td><h2>Inside</h2><p>Text</p></td></tr></table>
    <section style="display: none"><h2>Gone</h2><p>Unseen</p></section><section style="visibility: hidden">Unseen<h2>Gone</h2></section>
    <details><summary>More</summary><h2>Gone</h2><p>Unseen</p></details>
    <style>.unseen {}</style><textarea>Unseen</textarea>
  </main>`, (root) => {
    const a = agent(root);
    const text = a.read().view.split('\nText:\n')[1]!;
    equal(text, ['Loose words here', 'and there', '# Guide', '### Part', '# Odd', '```', 'if (a) {', '    go();', '}', '```', 'After it.',
      'Plan | Price | Note', 'Basic | 10 |', 'Team | 20 a month | best', 'Layout', '## Inside', 'Text'].join('\n'));
    equal(a.read().view, 'Nothing changed since your last read.');
  }));

check('browser reads: the shape of a table or of code never uncovers a card number or a secret box', () =>
  onBench(`<table><tr><td>Card</td><td>4111</td><td>1111</td><td>1111</td><td>1111</td></tr><tr><td>Code</td><td><div contenteditable="true" autocomplete="one-time-code">481516</div></td></tr></table>
    <pre>-----BEGIN PRI\ufeffVATE KEY-----\n  keypart\n-----END PRIVATE KEY-----</pre><pre>4111\n      1111\n      1111   1111</pre>`, (root) => {
    const text = agent(root).read().view.split('\nText:\n')[1]!;
    equal(text.split('Code |').length, 2, text);
    ok(!text.includes('481516') && !text.includes('keypart'), text);
    equal(mask(text).split('[card number hidden]').length, 3, mask(text));
  }));

check('browser reads: a page with structure hides what a plain one hides, wherever it stands', () => {
  const text = (html: string) => {
    let out = '';
    return onBench(html, (root) => {
      root.querySelectorAll('[data-shadow]').forEach((host) => { host.attachShadow({ mode: 'closed' }).innerHTML = '<p>Shadow</p>'; });
      out = mask(agent(root).read().view.split('\nText:\n')[1] ?? '');
    }).then(() => out);
  };
  return (async () => {
    // A card in cells that hold other words and digits too, or with empty cells between.
    for (const row of ['<td>Card 2: 4111 1111</td><td>1111 1111</td>', '<td>4111 1111</td><td>1111 1111 123</td>', '<td>4111</td><td></td><td></td><td>1111</td><td>1111</td><td>1111</td>']) {
      const out = await text(`<table><tr>${row}</tr></table>`);
      ok(out.includes('[card number hidden]') && !out.includes('1111'), out);
    }
    // Over two rows, and a table of plain numbers keeps its shape.
    const spread = await text('<table><tr><td>4111</td><td>1111</td></tr>\n<tr><td>1111</td><td>1111</td></tr></table>');
    equal(spread, '[card number hidden]');
    equal(await text('<table><tr><td>2024</td><td>31</td></tr><tr><td>2025</td><td>47</td></tr></table>'), '2024 | 31\n2025 | 47');
    equal(await text('<table><tr><td>World</td><td>8,021,407,192</td><td>8,091,734,930</td></tr></table>'), 'World | 8,021,407,192 | 8,091,734,930');
    // A secret box with structure inside it.
    for (const box of ['<div contenteditable="true" aria-label="password"><h3>hunter2</h3></div>', '<div role="textbox" aria-label="API token"><pre>hunter2</pre></div>',
      '<div style="height: 9000px"></div><section style="content-visibility: auto"><table><tr><td contenteditable="true" aria-label="password">hunter2</td><td></td></tr></table></section>'])
      ok(/^# Title[\s|]*$/.test(await text(`<h1>Title</h1>${box}`)), box);
    // Words nobody sees.
    for (const hidden of ['<details><summary>s</summary>Unseen<h2>in</h2></details>', '<details><summary>s</summary><div style="display: contents">Unseen<h2>in</h2></div></details>',
      '<details><summary>s</summary><div style="display: contents">Unseen</div><h2>in</h2></details>', '<div style="content-visibility: hidden">Unseen<h2>in</h2></div>',
      '<div data-shadow>Unseen<h2>in</h2></div>', '<div data-shadow><b style="display: contents">Unseen</b><h2>in</h2></div>', '<svg><text style="display: none">Unseen</text><title>Unseen</title></svg>', '<my-box data-shadow>Unseen</my-box>',
      '<div style="height: 9000px"></div><div style="content-visibility: auto"><canvas>Unseen</canvas><details><summary>s</summary>Unseen</details><i style="visibility: hidden">Unseen</i><input value="Unseen"></div>']) {
      const out = await text(`<h1>Title</h1>${hidden}`);
      ok(out.startsWith('# Title') && !out.includes('Unseen') && !out.includes('in\n') && !out.includes('## in'), `${hidden}: ${out}`);
    }
    // Words that must stay.
    for (const [html, kept] of [['<svg width="99" height="99"><foreignObject width="99" height="99"><div>Kept</div></foreignObject></svg>', 'Kept'], ['<svg><text y="20">Kept</text></svg>', 'Kept'],
      ['<table><tr><td style="display: contents">Kept</td><td>b</td></tr></table>', 'Kept | b'], ['<div style="display: contents">Kept</div>', 'Kept'], ['<div style="height: 9000px"></div><div style="content-visibility: auto">Kept<h2>Far</h2></div>', 'Kept\n## Far'],
      ['<div style="height: 9000px"></div><div style="content-visibility: auto"><p>Kept <b>on</b></p><table><tr><td>a</td><td>b</td></tr></table><pre>x\n  y</pre><p style="display: none">Unseen</p></div>', 'Kept on\na | b\n```\nx\n  y\n```']] as const) {
      const out = await text(`<h1>Title</h1>${html}`);
      ok(out.includes(kept) && !out.includes('Unseen'), `${html}: ${out}`);
    }
    ok((await text('<h1>Title</h1><img name="createRange"><p>Kept</p>')).includes('Kept'));
    // Fields named like what the read asks a form.
    for (const name of ['childNodes', 'nodeType', 'tagName', 'checkVisibility', 'innerText', 'shadowRoot', 'parentElement', 'contains', 'getAttribute', 'querySelector'])
      for (const html of [`<form>Kept<h2>Sign</h2><input name="${name}"></form>`, `<form id="f">Kept<h2>Sign</h2></form><input form="f" id="${name}">`])
        ok((await text(html)).includes('Kept'), name);
  })();
});

check('browser reads: the shape of a very long page costs little', () =>
  onBench(`<table>${'<tr><td>One</td><td>Two</td><td>Three</td></tr>'.repeat(3000)}</table>${'<h2>Title</h2><p>Words</p><pre>code</pre>'.repeat(1000)}<table><tr>${'<td>a</td>'.repeat(10_000)}</tr><tr>${'<td>1</td>'.repeat(2000)}</tr></table>${'<div style="content-visibility: auto"><h3>b</h3><p>a</p><pre>c</pre></div>'.repeat(4000)}`, (root) => {
    void root.innerText;
    const start = performance.now();
    agent(root).read();
    const spent = Math.round(performance.now() - start);
    ok(spent < 5000, `${spent} ms`);
  }));

check('browser reads: a number only ever reaches the control it was given for, and one that went is refused', () =>
  onBench(shop, (root) => {
    const a = agent(root);
    const first = a.read();
    const hit: Element[] = [];
    root.addEventListener('click', (e) => { hit.push(e.target as Element); e.preventDefault(); }, true);
    let wrong = 0;
    let tried = 0;
    for (const line of first.view.split('\n')) {
      const m = /^\[(\d+)\] (button|link|checkbox|radio) "([^"]*)"(?: in "([^"]*)")?/.exec(line);
      if (!m || / disabled/.test(line)) continue;
      hit.length = 0;
      const r = a.click(Number(m[1]));
      tried++;
      const t = hit[0];
      const good = r.ok && t && words(t).includes(m[3]!) && (!m[4] || (t.closest('article')?.querySelector('h3')?.textContent ?? '').startsWith(m[4]));
      if (!good) wrong++;
    }
    ok(tried >= 50, `${tried} controls clicked by number`);
    equal(wrong, 0, 'no click landed on another control');
    // A control that changed its name is not the one the number was given for.
    const card = root.querySelector('#p3 button')!;
    card.textContent = 'Sold out';
    hit.length = 0;
    const stale = a.click(a.refOf(first.view, 'button', 'Add to cart', 'Wool scarf'));
    deepEqual([stale.ok, stale.why, hit.length], [false, 'ref', 0]);
    const nothing = act({ kind: 'click', ref: 5 }) as Answer;
    deepEqual([nothing.ok, nothing.why], [false, 'noref'], 'a number means nothing before a read');
  }));

check('browser reads: a form flow on the smallest page costs about what whole-page reads did (its text is tiny), by numbers', () =>
  onBench(signup, (root) => {
    const a = agent(root);
    const first = a.read();
    const set = (name: string, text: string) => equal(a.type(a.refOf(first.view, 'textbox', name), text).ok, true, name);
    set('Full name', 'Ana Souza');
    a.read();
    set('Work email', 'ana@example.org');
    a.read();
    equal(a.click(a.refOf(first.view, 'radio', 'Team')).ok, true);
    a.read();
    equal(a.click(a.refOf(first.view, 'checkbox', 'I accept the terms of service')).ok, true);
    const ready = a.read();
    ok(/Create workspace/.test(ready.view) && ready.diff, ready.view);
    equal(a.click(a.refOf(first.view, 'button', 'Create workspace')).ok, true);
    const done = a.read();
    ok(done.view.includes('Workspace created for ana@example.org on the team plan.'), done.view);
    ok(a.total() < (tokens(root.innerText) + HEADER) * a.spent.length * 1.2, `${a.total()} tokens for the flow, against whole-page reads`);
    equal(root.querySelector<HTMLInputElement>('#email')!.value, 'ana@example.org');
  }));

check('browser reads: the same form as one flow costs one first read, a short log and one read of what changed', () =>
  onBench(signup, (root) => {
    const a = agent(root);
    const first = a.read();
    const log: string[] = [];
    const step = (label: string, answer: Answer) => { equal(answer.ok, true, label); log.push(`${log.length + 1}. ${label} - done`); };
    step('type into [name]', a.type(a.refOf(first.view, 'textbox', 'Full name'), 'Ana Souza'));
    step('type into [email]', a.type(a.refOf(first.view, 'textbox', 'Work email'), 'ana@example.org'));
    step('click [team]', a.click(a.refOf(first.view, 'radio', 'Team')));
    step('click [terms]', a.click(a.refOf(first.view, 'checkbox', 'I accept the terms of service')));
    step('click [create]', a.click(a.refOf(first.view, 'button', 'Create workspace')));
    const done = a.read();
    ok(done.view.includes('Workspace created for ana@example.org'), done.view);
    const flow = a.total() + tokens(log.join('\n'));
    ok(flow < 700, `${flow} tokens for the whole flow in one call (${a.spent.length} reads)`);
    equal(a.spent.length, 2, 'two reads: the first one, and the one at the end');
  }));

check('browser reads: a password or a card is never in the read, and a list takes the option that reads so', () =>
  onBench(secrets, (root) => {
    const a = agent(root);
    const first = a.read();
    ok(!first.view.includes('correct horse'), first.view);
    ok(/Recovery phrase" .*= "\[hidden\]"/.test(first.view), first.view);
    ok(/Display name" = "Ana"/.test(first.view), 'an ordinary field shows its value');
    const secret = a.refOf(first.view, 'textbox', 'Recovery phrase');
    equal(a.type(secret, 'x').ok, false, 'and is never typed in');
    equal(root.querySelector<HTMLInputElement>('#rec')!.value, 'correct horse battery staple');
  }));

check('browser reads: a custom box and a field named by another element are hidden like a password field', () =>
  onBench(secrets, (root) => {
    root.insertAdjacentHTML('beforeend', '<div role="textbox" contenteditable="true" aria-label="Recovery code">hunter2-word</div><span id="lbl">API key</span><input type="text" aria-labelledby="lbl" value="plainvalue99">');
    const view = agent(root).read().view;
    ok(!view.includes('hunter2-word') && !view.includes('plainvalue99'), view);
    ok(/"Recovery code" .*= "\[hidden\]"/.test(view) && /"API key" .*= "\[hidden\]"/.test(view), view);
  }));

check('browser reads: a click waits for a control that is on view, enabled and still, and a flow can check the text', () =>
  onBench(signup, (root) => {
    root.insertAdjacentHTML('beforeend', '<button id="go" style="position: relative">Go ahead</button><button disabled>Stuck</button><p>Order sent</p>');
    const a = agent(root);
    const view = a.read().view;
    const go = a.refOf(view, 'button', 'Go ahead');
    const clicks: Event[] = [];
    root.addEventListener('click', (e) => { clicks.push(e); e.preventDefault(); }, true);
    const probe = act({ kind: 'click', ref: go, memo: null as unknown, probe: true } as never) as unknown as { ok: boolean; why?: string };
    equal(probe.why, 'noref', 'a number needs the memo, as for a click');
    const read = act({ kind: 'click', ref: go, memo: a.read().memo, probe: true } as never) as unknown as { ok: boolean; rect?: number[] };
    ok(read.ok && read.rect?.length === 4 && clicks.length === 0, 'a probe reads the box and does not click');
    // The box it read is not where the control is now: the control moved after the look.
    const moved = act({ kind: 'click', ref: go, memo: a.read().memo, rect: read.rect!.map((v) => v + 10) } as never) as Answer;
    deepEqual([moved.ok, moved.why, clicks.length], [false, 'moving', 0]);
    equal((act({ kind: 'click', ref: go, memo: a.read().memo } as never) as Answer).ok, true);
    equal(clicks.length, 1);
    const stuck = a.refOf(view, 'button', 'Stuck');
    deepEqual((act({ kind: 'click', ref: stuck, memo: a.read().memo } as never) as Answer).why, 'disabled');
    equal((act({ kind: 'has', text: 'order  SENT' }) as Answer).ok, true);
    equal((act({ kind: 'has', text: 'order lost' }) as Answer).ok, false);
  }));

check('browser reads: numbers can be drawn on the controls for a picture and taken off, one control has its box, and a point with a control on it is refused', () =>
  onBench(signup, (root) => {
    root.insertAdjacentHTML('beforeend', '<div id="map" style="position: fixed; left: 500px; top: 300px; width: 120px; height: 80px; background: #cde;"></div>');
    const a = agent(root);
    const first = a.read();
    const mark = 'zz';
    const drawn = act({ kind: 'label', memo: a.read().memo, mark } as never) as unknown as { ok: boolean; count?: number };
    const layer = document.getElementById(`${mark}-labels`);
    ok(drawn.ok && (drawn.count ?? 0) >= 5 && layer && layer.children.length === drawn.count, `${drawn.count} numbers drawn`);
    ok(!!layer!.textContent?.includes(String(a.refOf(first.view, 'button', 'Create workspace'))), 'each is the number of its control');
    act({ kind: 'unlabel', mark } as never);
    equal(document.getElementById(`${mark}-labels`), null, 'and taken off again');
    const create = a.refOf(first.view, 'button', 'Create workspace');
    const box = act({ kind: 'click', ref: create, memo: a.read().memo, box: true } as never) as unknown as { ok: boolean; rect?: number[] };
    ok(box.ok && box.rect!.length === 4 && box.rect![2]! > 0, 'a disabled control still has a box to see');
    const button = root.querySelector('button')!.getBoundingClientRect();
    const onControl = act({ kind: 'at', x: Math.round(button.x + 2), y: Math.round(button.y + 2) } as never) as Answer;
    deepEqual([onControl.ok, onControl.why], [false, 'control']);
    equal((act({ kind: 'at', x: 520, y: 320 } as never) as Answer).ok, true, 'a map has no control');
  }));

check('browser reads: a list takes the option that reads so', () =>
  onBench(shop, (root) => {
    const a = agent(root);
    const first = a.read();
    const sort = a.refOf(first.view, 'combobox', 'Sort by');
    equal(a.type(sort, 'price: high').ok, true);
    equal(root.querySelector<HTMLSelectElement>('select[name=sort]')!.value, 'Price: high to low');
    equal(a.type(sort, 'free shipping').ok, false);
  }));
