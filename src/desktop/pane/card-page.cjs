// The page of a card (card.ts): runs in a view of Faber's own, over a page of the browser. Every word is set as text, never as
// markup, since a site wrote some of them. `faberCard.show` draws it and answers its height; `next` waits for what the person does.
(() => {
  // With no doctype a page stretches its body to the view, one pixel high while this is measured.
  document.open();
  document.write('<!doctype html><html><head></head><body></body></html>');
  document.close();
  const style = document.createElement('style');
  style.textContent = `
    :root { color-scheme: light; --ink: #1c1c1e; --soft: #5d5d62; --line: rgba(0,0,0,.2); --field: rgba(0,0,0,.05); }
    :root.dark { color-scheme: dark; --ink: #f3f2ee; --soft: #bab9b3; --line: rgba(255,255,255,.22); --field: rgba(255,255,255,.07); }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 14px 16px; background: var(--back); color: var(--ink); font: 14px/1.45 "Segoe UI", system-ui, sans-serif; }
    h1 { margin: 0 0 6px; font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
    p { margin: 0 0 10px; color: var(--soft); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 180px; overflow: auto; }
    label { display: block; margin: 0 0 10px; color: var(--soft); font-size: 13px; }
    label.check { display: flex; gap: 8px; align-items: center; }
    input:not([type=checkbox], [type=radio]) { display: block; width: 100%; margin-top: 4px; padding: 7px 9px; border: 1px solid var(--line); border-radius: 6px; background: var(--field); color: var(--ink); font: inherit; }
    .choices { max-height: 220px; overflow: auto; margin: 0 0 10px; }
    .choices label { display: flex; gap: 8px; padding: 7px 8px; margin: 0; border-radius: 6px; color: var(--ink); overflow-wrap: anywhere; }
    .choices label:hover { background: var(--field); }
    .choices small { display: block; color: var(--soft); }
    footer { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; margin-top: 4px; }
    button { min-width: 72px; padding: 6px 14px; border: 1px solid var(--line); border-radius: 6px; background: transparent; color: var(--ink); font: inherit; }
    button.main { background: var(--ink); color: var(--back); border-color: var(--ink); }
    button:disabled { opacity: .5; }
    :focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
    body.find { display: flex; align-items: center; gap: 6px; padding: 8px 10px; }
    body.find input { margin: 0; flex: 1; min-width: 0; }
    body.find output { color: var(--soft); font-size: 13px; white-space: nowrap; }
    body.find button { min-width: 30px; padding: 4px 6px; }`;
  document.head.append(style);
  const waiting = [];
  const said = [];
  const say = (what) => (waiting.length ? waiting.shift()(what) : said.push(what));
  const make = (name, text, given = {}) => Object.assign(document.createElement(name), given, text === null ? {} : { textContent: text });
  const look = ({ dark, back, language }) => {
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.lang = language;
    document.body.style.setProperty('--back', back);
  };

  function question({ title, text, fields = [], choices = [], check, buttons }) {
    const answers = () => ({
      values: [...document.querySelectorAll('input.field')].map((input) => input.value),
      choice: choices.length ? [...document.querySelectorAll('input[type=radio]')].findIndex((input) => input.checked) : -1,
      checked: document.querySelector('.check input')?.checked === true,
    });
    const press = (id) => say({ id, ...answers() });
    const body = [make('h1', title, { id: 'title' })];
    if (text) body.push(make('p', text, { id: 'text' }));
    if (choices.length) {
      const list = make('div', null, { className: 'choices' });
      for (const [index, choice] of choices.entries()) {
        const row = make('label', null);
        const words = make('span', choice.title);
        if (choice.detail) words.append(make('small', choice.detail));
        row.append(make('input', null, { type: 'radio', name: 'choice', checked: index === 0 }), words);
        list.append(row);
      }
      body.push(list);
    }
    for (const field of fields) {
      const row = make('label', field.label);
      row.append(make('input', null, { className: 'field', type: field.secret ? 'password' : 'text', value: field.value ?? '', autocomplete: 'off', spellcheck: false }));
      body.push(row);
    }
    if (check) {
      const row = make('label', null, { className: 'check' });
      row.append(make('input', null, { type: 'checkbox' }), make('span', check));
      body.push(row);
    }
    const foot = make('footer', null);
    for (const { id, label, main } of buttons) foot.append(make('button', label, { id, className: main ? 'main' : '', onclick: () => press(id) }));
    body.push(foot);
    document.body.replaceChildren(...body);
    document.body.setAttribute('role', 'alertdialog');
    document.body.setAttribute('aria-labelledby', 'title');
    if (text) document.body.setAttribute('aria-describedby', 'text');
    // A page that makes the person click or type fast must not have the click fall on an answer.
    const pressable = [...foot.children];
    for (const button of pressable) button.disabled = true;
    let ready = false;
    setTimeout(() => {
      ready = true;
      for (const button of pressable) button.disabled = false;
      if (!document.querySelector('.field')) document.querySelector('button.main, button')?.focus();
    }, 400);
    document.querySelector('.field')?.select();
    addEventListener('keydown', (event) => {
      if (event.key === 'Escape') press('');
      else if (event.key === 'Enter' && ready && event.target.tagName !== 'BUTTON') press(buttons.find((button) => button.main).id);
      else return;
      event.preventDefault();
    });
  }

  function find({ label, previous, next, close }) {
    const input = make('input', null, { type: 'text', placeholder: label, spellcheck: false });
    input.setAttribute('aria-label', label);
    const count = make('output', '');
    const button = (id, sign, name) => {
      const made = make('button', sign, { id, title: name, onclick: () => say({ id, values: [input.value] }) });
      made.setAttribute('aria-label', name);
      return made;
    };
    document.body.className = 'find';
    document.body.replaceChildren(input, count, button('previous', '↑', previous), button('next', '↓', next), button('close', '×', close));
    input.addEventListener('input', () => say({ id: 'typed', values: [input.value] }));
    addEventListener('keydown', (event) => {
      if (event.key === 'Escape') say({ id: 'close', values: [] });
      else if ((event.key === 'Enter' && event.target === input) || event.key === 'F3') say({ id: event.shiftKey ? 'previous' : 'next', values: [input.value] });
      else return;
      event.preventDefault();
    });
    input.focus();
  }

  globalThis.faberCard = {
    show(spec) {
      look(spec);
      if (spec.find) find(spec.find);
      else question(spec.question);
      return Math.ceil(document.documentElement.getBoundingClientRect().height);
    },
    next: () => (said.length ? said.shift() : new Promise((heard) => waiting.push(heard))),
    count: (text) => { document.querySelector('output').textContent = text; },
  };
  return true;
})();
