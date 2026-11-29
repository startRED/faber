import { check, equal, ok } from './check.ts';

// Each state is said in one place (R593). The reply's foot and the details line have their own checks (foot, background).

check('one place: a sidebar row that waits stays one line, its wait in the tooltip and a small mark, amber when it needs a look', () => {
  const list = document.createElement('div');
  list.className = 'list';
  list.style.width = '240px';
  document.body.append(list);
  const row = (wait?: string, attention = false) => {
    const item = document.createElement('button');
    item.className = 'item';
    const title = document.createElement('span');
    title.textContent = 'Tentativas por parte do mapa';
    if (wait) {
      title.title = wait;
      const words = document.createElement('small');
      words.className = 'conversation-wait';
      words.classList.toggle('wait-attention', attention);
      words.textContent = wait;
      title.append(words);
    }
    item.append(title);
    list.append(item);
    return item;
  };
  try {
    const plain = row();
    const wait = 'Ajudante 4 · Nova conferência até 28/11/2026, 18:23:48';
    const waiting = row(wait);
    const late = row(wait, true);
    equal(waiting.getBoundingClientRect().height, plain.getBoundingClientRect().height, 'no second line under the title');
    ok(waiting.querySelector('.conversation-wait')!.getBoundingClientRect().width <= 1, 'the words are not drawn');
    ok(waiting.textContent!.includes(wait), 'a screen reader still hears them');
    equal(waiting.querySelector('span')!.title, wait, 'and the pointer finds them in the tooltip');
    const mark = (item: HTMLElement) => getComputedStyle(item, '::after');
    equal(mark(plain).content, 'none', 'a row with no wait has no mark');
    ok(mark(waiting).content !== 'none' && parseFloat(mark(waiting).borderTopWidth) > 0, 'a waiting row has its mark');
    ok(mark(late).borderTopColor !== mark(waiting).borderTopColor, 'a wait that needs a look has another colour');
  } finally { list.remove(); }
});
