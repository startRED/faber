import { createComponent, createSignal } from 'solid-js';
import { delegateEvents, render } from 'solid-js/web';
import themes from '../../assets/themes.json';
import { type Choice, type Command, type Message, type Summary, type PermissionMode, type Vendor } from '../../ui/api.ts';
import { Composer, type Draft, PermissionChip, StopAsk } from '../../ui/Composer.tsx';
import { PALETTE_COMMANDS } from '../../ui/Palette.tsx';
import { readAs } from '../../ui/attachments.ts';
import { Sidebar } from '../../ui/Sidebar.tsx';
import titleWords from '../../ui/locales/conversation-titles.json';
import { autoDecision, modelOptions } from '../../ui/models.ts';
import { t, useLanguage } from '../../ui/i18n.ts';
import { pressed, SHORTCUTS, type ShortcutId } from '../../ui/keys.ts';
import { check, deepEqual, equal, frames, ok } from './check.ts';

check('composer: the short attachment panel keeps the draft clear and returns keyboard focus', async () => {
  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'position:fixed;top:0;left:0;width:720px;height:520px;border:0;z-index:100';
  document.body.append(iframe);
  let dispose = () => {};
  try {
    const page = iframe.contentDocument!;
    ok(page?.body, 'the local frame has a document');
    page.body.innerHTML = '<div class="work" style="position:fixed;inset:0"><div class="thread"><div class="col">Conversation</div></div><div class="dock"></div></div>';
    delegateEvents(['click'], page);
    const style = page.createElement('style');
    style.textContent = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules].map(rule => rule.cssText)).join('\n');
    page.head.append(style);
    page.documentElement.dataset.motion = 'none';
    for (const [key, value] of Object.entries(themes.css.base)) page.documentElement.style.setProperty(`--${key}`, value);
    let restore!: (draft: Draft) => boolean;
    const [busy, setBusy] = createSignal(false);
    dispose = render(() => createComponent(Composer, {
      vendors: ['codex'], options: [], choice: { vendor: 'auto' }, get busy() { return busy(); },
      get helpers() { return busy() ? 1 : undefined; }, temporary: true, placeholder: '',
      onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => {},
      onRestore: (receive) => { restore = receive; },
    }), page.querySelector('.dock')!);
    ok(restore({ text: 'Keep this draft.', images: [{ mediaType: 'image/png', base64: PNG }], files: [] }));
    const field = page.querySelector('textarea')!;
    const thread = page.querySelector('.thread')!;
    const chip = page.querySelector<HTMLButtonElement>('.attachment-count')!;
    ok(chip, 'the count control exists for an attached image');
    ok(chip.querySelector('svg')?.innerHTML !== page.querySelector('.send svg')?.innerHTML, 'the attachment and send glyphs are distinct');
    const panel = page.getElementById(chip.getAttribute('aria-controls')!)!;
    const remove = panel.querySelector<HTMLButtonElement>('.thumb-x')!;
    for (const height of [520, 480]) {
      iframe.style.height = `${height}px`;
      await frames();
      equal(iframe.contentWindow!.innerHeight, height);
      ok(chip.getBoundingClientRect().height >= 28, 'the count control fits the compact bar');
      equal(panel.getBoundingClientRect().height, 0, 'the panel starts closed');
      chip.focus(); chip.click();
      equal(chip.getAttribute('aria-expanded'), 'true', 'activating the count opens the panel');
      await frames();
      equal(page.activeElement, remove, 'opening moves focus to a removal target');
      const box = panel.getBoundingClientRect();
      ok(box.top >= thread.getBoundingClientRect().bottom && box.bottom <= field.getBoundingClientRect().top,
        'the panel reserves its own row between the transcript and draft');
      const notice = page.querySelector('[data-temporary-chat]')!.getBoundingClientRect();
      ok(notice.top >= box.bottom && notice.bottom <= field.getBoundingClientRect().top,
        'composer notices stay with the draft below the attachment panel');
      const target = remove.getBoundingClientRect();
      ok(target.width >= 28 && target.height >= 28 && target.bottom <= height, 'the full removal target fits');
      const thumbnail = panel.querySelector('.thumb-open')!.getBoundingClientRect();
      ok(thumbnail.width >= 40 && thumbnail.right <= target.left, 'the removal target leaves the thumbnail visible');
      chip.click();
      equal(chip.getAttribute('aria-expanded'), 'false', 'activating the open count closes the attachment panel');
      equal(page.activeElement, chip, 'closing returns focus to the count control');
      equal(field.value, 'Keep this draft.');
    }
    iframe.style.height = '800px';
    await frames();
    remove.focus();
    remove.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    iframe.style.height = '480px';
    await frames();
    // The fixture changes its own viewport. The composer normally receives resize from the app window.
    window.dispatchEvent(new Event('resize'));
    equal(page.activeElement, chip, 'shrinking with a focused attachment moves focus to the count');
    chip.click();
    await frames();
    setBusy(true);
    page.querySelector<HTMLButtonElement>('.cbar-end > .send.stop')!.click();
    await frames();
    page.querySelector<HTMLButtonElement>('.stop-ask .send:last-child')!.click();
    await frames();
    equal(page.querySelector('.stop-ask'), null, 'Keep working closes the stop confirmation');
    equal(chip.getAttribute('aria-expanded'), 'true', 'dismissing the confirmation keeps attachments open');
    equal(page.activeElement, page.querySelector('.cbar-end > .send.stop'), 'focus returns to Stop');
    setBusy(false);
    remove.click();
    equal(page.querySelector('.attachment-count'), null, 'the last removal clears the count');
    equal(page.activeElement, field, 'the draft gets focus once there is no count control');
    equal(field.value, 'Keep this draft.');
    ok(restore({ text: field.value, images: [], files: [{ name: 'notes.pdf', base64: 'eA==' }] }));
    page.querySelector<HTMLButtonElement>('.attachment-count')!.click();
    await frames();
    const removeFile = page.querySelector<HTMLButtonElement>('.thumb.file .thumb-x')!;
    equal(page.activeElement, removeFile, 'the compact tray also opens for a file-only draft');
    removeFile.click();
    equal(page.querySelector('.attachment-count'), null);
  } finally {
    dispose(); iframe.remove();
  }
});

check('composer: beside an open panel the choices wrap, and dictation and Send stay together at the end of the row', async () => {
  const root = document.createElement('div');
  root.className = 'work';
  root.dataset.motion = 'none';
  root.innerHTML = '<div class="dock"></div>';
  document.body.append(root);
  const [busy, setBusy] = createSignal(false);
  const [gone, setGone] = createSignal<string>();
  const dispose = render(() => createComponent(Composer, {
    vendors: ['codex'], options: [], choice: { vendor: 'auto' }, get busy() { return busy(); }, get helpers() { return busy() ? 1 : undefined; }, placeholder: '',
    get modelContext() { return gone() ? { vendors: ['codex'] as Vendor[], gone: gone(), openAccounts: () => {} } : undefined; },
    mode: 'ask', onMode: () => {}, onSettings: () => {}, keepGoing: true, onKeepGoing: () => {},
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => {},
  }), root.querySelector('.dock')!);
  const box = (selector: string) => root.querySelector(selector)!.getBoundingClientRect();
  try {
    let wrapped = false;
    for (const width of [900, 520, 440, 380, 340]) {
      root.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:400px`;
      await frames();
      const [mic, send, row] = [box('.voice-btn'), box('.cbar .send'), box('.cbar')];
      const choices = [...root.querySelectorAll('.cbar .chip.choose')].map((el) => el.getBoundingClientRect());
      ok(choices.length >= 3, 'the model, the access and keep going');
      wrapped ||= new Set(choices.map((c) => Math.round(c.top))).size > 1;
      equal(Math.round(mic.top + mic.height / 2), Math.round(send.top + send.height / 2), `one line at ${width}px`);
      ok(send.left >= mic.right && send.left - mic.right <= 12, `side by side at ${width}px`);
      ok(Math.abs(row.right - send.right) <= 20 && Math.abs(Math.max(...choices.map((c) => c.bottom)) - send.bottom) <= 8, `at the end of the last line at ${width}px`);
      ok(choices.every((c) => c.right <= mic.left + 1) && row.right <= width, `clear of the choices at ${width}px`);
    }
    ok(wrapped, 'the narrow boxes did wrap the choices');
    // What the box says about the model is a sentence: it wraps under the choices and never runs out of the box.
    setGone('claude-opus-4');
    await frames();
    const [said, room] = [box('.model-next'), box('.cbar')];
    ok(said.height > 20 && said.right <= room.right, `the note about the model wraps: ${Math.round(said.right)} of ${Math.round(room.right)}`);
    ok(root.querySelector('.model-next')!.scrollWidth <= Math.ceil(said.width), 'and none of its words runs past its own line');
    setGone(undefined);
    // The question of Full access opens over the row and moves nothing in it.
    const mic = box('.voice-btn').left;
    root.querySelector<HTMLButtonElement>('.permission-chip button')!.click();
    await frames();
    [...root.querySelectorAll<HTMLElement>('.permission-chip [role="option"]')].find((o) => o.querySelector('b')!.textContent === t('access.level.dontAsk'))!.click();
    await frames();
    ok(root.querySelector('.access-confirm'), 'the question of Full access is open');
    equal(Math.round(box('.voice-btn').left), Math.round(mic), 'dictation stays beside Send');
    root.querySelector<HTMLButtonElement>('.access-confirm .send:last-child')!.click();
    await frames();
    // The question of Stop is a sentence with two buttons: it fits the box too, below the choices when it has to.
    setBusy(true);
    await frames();
    root.querySelector<HTMLButtonElement>('.send.stop')!.click();
    await frames();
    const [ask, row] = [box('.stop-ask'), box('.cbar')];
    ok(ask.left >= row.left && ask.right <= row.right + 1, `the question of Stop stays inside the box: ${Math.round(ask.right)} of ${Math.round(row.right)}`);
  } finally { dispose(); root.remove(); }
});

check('composer: a paste that brings words and a picture of them keeps the words; a file alone attaches', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  delegateEvents(['paste']);
  const dispose = render(() => createComponent(Composer, {
    vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: '',
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => {},
  }), root);
  try {
    const paste = async (words: string, file = new File([Uint8Array.from(atob(PNG), (c) => c.charCodeAt(0))], 'image.png', { type: 'image/png' })) => {
      const data = new DataTransfer();
      data.items.add(file);
      if (words) data.setData('text/plain', words);
      const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
      root.querySelector('textarea')!.dispatchEvent(event);
      for (let tries = 0; tries < 20; tries++) await frames();
      return { taken: event.defaultPrevented, pictures: root.querySelectorAll('.attach-row .thumb-x').length };
    };
    deepEqual(await paste('Name\tTotal'), { taken: false, pictures: 0 }, 'the words paste as words');
    deepEqual(await paste(''), { taken: true, pictures: 1 }, 'a copied picture attaches');
    ok((await paste('', new File(['%PDF-1.4'], 'menu.pdf', { type: 'application/pdf' }))).taken && root.querySelector('.attach-row')!.textContent!.includes('menu.pdf'), 'and so does any file copied in the file manager');
  } finally { dispose(); root.remove(); }
});

check('composer: a temporary chat takes what a reply or the browser sends to the box, with nothing kept', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => createComponent(Composer, {
    vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: '', temporary: true, conversationId: 'private',
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => {},
  }), root);
  try {
    for (let tries = 0; tries < 5; tries++) await frames();
    document.dispatchEvent(new CustomEvent('faber:piece-fill', { detail: { conversationId: 'private', text: 'Plan: the small one' } }));
    equal(root.querySelector('textarea')!.value, 'Plan: the small one');
    const picked = { conversationId: 'private', name: 'button', block: 'the Save button' };
    document.dispatchEvent(new CustomEvent('faber:page-pick', { detail: picked }));
    ok((picked as { taken?: boolean }).taken, 'the pick is taken');
  } finally { dispose(); root.remove(); }
});

check('composer: Escape is handled by Stop confirmation before the containing surface', () => {
  const host = document.createElement('div');
  document.body.append(host);
  let kept = 0;
  let bubbled = 0;
  host.addEventListener('keydown', () => bubbled++);
  const dispose = render(() => createComponent(StopAsk, { helpers: 1, onKeep: () => kept++, onStop: () => {} }), host);
  try {
    host.querySelector('button:last-child')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    equal(kept, 1, 'Escape chooses Keep working');
    equal(bubbled, 0, 'the containing attachment panel does not receive the same key');
  } finally {
    dispose(); host.remove();
  }
});

check('composer: attachment read errors include the file on error abort and synchronous failure', async () => {
  const read = FileReader.prototype.readAsDataURL;
  try {
    for (const mode of ['error', 'abort', 'throw']) {
      FileReader.prototype.readAsDataURL = function () {
        if (mode === 'throw') throw new DOMException('Unreadable', 'NotReadableError');
        queueMicrotask(() => {
          const event = new ProgressEvent(mode) as ProgressEvent<FileReader>;
          if (mode === 'abort') this.onabort?.call(this, event);
          else this.onerror?.call(this, event);
        });
      };
      let failure: unknown;
      try { await readAs(new File(['bytes'], 'unreadable.pdf'), 'dataUrl'); }
      catch (err) { failure = err; }
      deepEqual(failure, { key: 'error.attachmentRead', detail: 'unreadable.pdf' }, mode);
    }
  } finally { FileReader.prototype.readAsDataURL = read; }
});

check('composer: a file that is too large or unreadable is refused alone, the rest of the drop attaches', async () => {
  const read = FileReader.prototype.readAsDataURL;
  FileReader.prototype.readAsDataURL = function (file: Blob) {
    if ((file as File).name !== 'Photos') return read.call(this, file);
    queueMicrotask(() => this.onerror?.call(this, new ProgressEvent('error') as ProgressEvent<FileReader>));
  };
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => createComponent(Composer, {
    vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: '',
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => {},
  }), root);
  try {
    const drop = async (files: File[], shown: number) => {
      const transfer = new DataTransfer();
      for (const file of files) transfer.items.add(file);
      root.querySelector('form')!.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
      for (let i = 0; i < 100 && (root.querySelectorAll('.attach-row .thumb').length < shown || !root.querySelector('.composer-attachment-error')); i++) await new Promise((done) => setTimeout(done, 20));
      equal(root.querySelectorAll('.attach-row .thumb').length, shown);
      return root.querySelector('.composer-attachment-error')?.textContent;
    };
    const pdf = (name: string, size = 4) => new File([new Uint8Array(size)], name, { type: 'application/pdf' });
    equal(await drop([new File([], 'Photos'), pdf('one.pdf')], 1), t('error.attachmentRead', { detail: 'Photos' }));
    equal(await drop([pdf('huge.pdf', 9 * 1024 * 1024), pdf('two.pdf')], 2), t('error.attachmentTooLarge', { detail: 'huge.pdf' }));
  } finally { FileReader.prototype.readAsDataURL = read; dispose(); root.remove(); }
});

check('composer: access for this conversation shows four levels, the current one, the default and returns focus without sending', async () => {
  try {
    for (const language of ['en', 'pt-BR', 'es', 'fr', 'de'] as const) {
      useLanguage(language);
      const root = document.createElement('div');
      root.style.cssText = 'position:fixed;left:0;bottom:0;width:720px';
      for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
      root.dataset.motion = 'none';
      document.body.append(root);
      const [mode, setMode] = createSignal<PermissionMode>('plan');
      let sends = 0;
      let settings = 0;
      const dispose = render(() => createComponent(Composer, {
        vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: '',
        get mode() { return mode(); }, onMode: setMode, defaultMode: 'ask', onSettings: () => { settings++; },
        onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => { sends++; },
      }), root);
      try {
        const button = root.querySelector<HTMLButtonElement>('.permission-chip [role="combobox"]')!;
        const field = root.querySelector('textarea')!;
        const before = field.getBoundingClientRect();
        button.focus();
        button.click();
        await frames(2);
        const modes = ['plan', 'ask', 'auto', 'dontAsk'] as const;
        const options = [...root.querySelectorAll<HTMLElement>('.permission-chip [role="option"]')];
        const menu = root.querySelector<HTMLElement>('.permission-chip .st-menu')!;
        equal(menu.querySelector('.st-menu-head')?.textContent, t('access.title'), `${language}: the menu has its title`);
        equal(menu.querySelector('.st-menu-foot span')?.textContent, t('access.default', { level: t('access.level.ask') }), `${language}: the footer names the default`);
        equal(menu.querySelector('.st-menu-foot button')?.textContent, t('access.changeDefault'));
        ok(menu.getBoundingClientRect().left <= button.getBoundingClientRect().left + 1 || menu.getBoundingClientRect().right >= root.querySelector('.composer')!.getBoundingClientRect().right - 1, 'the menu starts at the chip, or ends at the composer when it would not fit');
        deepEqual(options.map((o) => o.querySelector('b')!.textContent), modes.map((m) => t(`access.level.${m}`)));
        deepEqual(options.map((o) => o.querySelector('small')!.textContent), modes.map((m) => t(`access.level.${m}.line`)));
        equal(options.find((o) => o.getAttribute('aria-selected') === 'true')!.querySelector('b')!.textContent, t('access.level.plan'));
        for (const option of options) {
          const line = option.querySelector('small')!;
          ok(line.getBoundingClientRect().height > 0 && getComputedStyle(line).visibility === 'visible', `${language}: the description is visible`);
          ok(line.scrollWidth <= line.clientWidth + 1, `${language}: long descriptions wrap`);
        }
        equal(field.getBoundingClientRect().top, before.top, 'the menu does not move the composer');
        menu.style.maxHeight = '120px';
        button.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
        await frames(2);
        const last = options.at(-1)!.getBoundingClientRect();
        const bounds = menu.getBoundingClientRect();
        const geo = JSON.stringify({ scrollTop: menu.scrollTop, scrollHeight: menu.scrollHeight, clientHeight: menu.clientHeight, maxHeight: menu.style.maxHeight, menuTop: bounds.top, menuBottom: bounds.bottom, lastTop: last.top, lastBottom: last.bottom, rows: options.map((o) => Math.round(o.getBoundingClientRect().height)), head: menu.querySelector('.st-menu-head') && getComputedStyle(menu.querySelector('.st-menu-head')!).position, foot: menu.querySelector('.st-menu-foot') && getComputedStyle(menu.querySelector('.st-menu-foot')!).position, viewport: innerHeight });
        // Faber's browser is Windows only: macOS WebKit leaves this menu at scrollTop 0 under a forced max-height (CI run 48942395044).
        if (navigator.userAgent.includes('Windows')) ok(menu.scrollTop > 0 && last.top >= bounds.top && last.bottom <= bounds.bottom + 1, `the active choice scrolls fully into a short menu ${geo}`);
        button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        equal(button.getAttribute('aria-expanded'), 'false');
        equal(mode(), 'plan', 'Escape keeps the current choice');
        equal(document.activeElement, button);
        button.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        button.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
        button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        // Full access asks first, says it is for this conversation only and names the default the others keep.
        await frames(2);
        const confirm = root.querySelector<HTMLElement>('.access-confirm')!;
        ok(confirm, `${language}: turning on Full access asks first`);
        equal(confirm.querySelector('span')!.textContent, t('access.fullConfirm.conversation', { level: t('access.level.ask') }));
        equal(mode(), 'plan', 'nothing changes before the answer');
        equal(document.activeElement, confirm.querySelector('button:last-child'), 'the safe answer has the focus');
        confirm.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await frames(1);
        equal(root.querySelector('.access-confirm'), null, 'Escape keeps it as it was');
        equal(mode(), 'plan');
        equal(document.activeElement, button, 'Escape on the confirmation returns focus to the access chip');
        button.click();
        await frames(2);
        root.querySelectorAll<HTMLElement>('[role="option"]')[3]!.click();
        await frames(2);
        root.querySelector<HTMLButtonElement>('.access-confirm .stop')!.click();
        await frames(1);
        equal(mode(), 'dontAsk', 'confirmed, Full access applies');
        button.click();
        await frames(2);
        root.querySelectorAll<HTMLElement>('[role="option"]')[0]!.click();
        equal(mode(), 'plan', 'a stricter level never asks to confirm here');
        button.click();
        await frames(2);
        root.querySelectorAll<HTMLElement>('[role="option"]')[3]!.click();
        await frames(2);
        root.querySelector<HTMLButtonElement>('.access-confirm .stop')!.click();
        await frames(1);
        equal(mode(), 'dontAsk');
        button.focus();
        equal(sends, 0, 'choosing access never sends a message');
        button.click();
        root.querySelectorAll<HTMLElement>('[role="option"]')[1]!.click();
        equal(mode(), 'ask', 'pointer selection uses the same mode values');
        button.click();
        await frames(2);
        root.querySelector<HTMLButtonElement>('.st-menu-foot button')!.click();
        equal(settings, 1, 'Change default opens where the default is changed');
        equal(button.getAttribute('aria-expanded'), 'false');
        settings = 0;
      } finally { dispose(); root.remove(); }
    }
  } finally { useLanguage('en'); }
});

check('composer: the access menu opens where there is room, whole inside the window', async () => {
  const root = document.createElement('div');
  root.dataset.motion = 'none';
  document.body.append(root);
  const dispose = render(() => createComponent(Composer, {
    vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: '', mode: 'ask', onMode: () => {}, defaultMode: 'ask',
    onSettings: () => {}, onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => {},
  }), root);
  try {
    const composer = root.querySelector<HTMLElement>('.composer')!;
    const button = root.querySelector<HTMLButtonElement>('.permission-chip [role="combobox"]')!;
    // High in the window, as on the home of a short one, then low, as under a conversation.
    for (const [top, bottom, down] of [['60px', 'auto', true], ['auto', '0px', false]] as const) {
      Object.assign(composer.style, { position: 'fixed', left: '0', right: '0', top, bottom });
      button.click();
      await frames(2);
      const menu = root.querySelector('.permission-chip .st-menu')!.getBoundingClientRect();
      const box = composer.getBoundingClientRect();
      equal(down ? menu.top >= box.bottom : menu.bottom <= box.top, true, `the menu opens ${down ? 'down' : 'up'}`);
      ok(menu.top >= 0 && menu.bottom <= innerHeight, 'and stays inside the window');
      button.click();
      await frames(2);
    }
  } finally { dispose(); root.remove(); }
});

check('composer: a stored Accept edits stays listed while chosen, and Ctrl Shift A is the access menu key', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const picks: PermissionMode[] = [];
  const dispose = render(() => createComponent(PermissionChip, { mode: 'acceptEdits', onMode: (m) => { picks.push(m); }, onSettings: () => {}, defaultMode: 'dontAsk' }), root);
  try {
    const button = root.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    equal(button.textContent, t('access.level.acceptEdits'), 'the chip names the stored level as it runs');
    button.click();
    await frames(2);
    const options = [...root.querySelectorAll<HTMLElement>('[role="option"]')];
    deepEqual(options.map((o) => o.dataset.value), ['plan', 'ask', 'auto', 'dontAsk', 'acceptEdits']);
    equal(options.find((o) => o.getAttribute('aria-selected') === 'true')!.dataset.value, 'acceptEdits');
    deepEqual(picks, [], 'opening the menu changes nothing');
    const press = (init: KeyboardEventInit) => pressed(new KeyboardEvent('keydown', init), 'access');
    ok(press({ key: 'A', ctrlKey: true, shiftKey: true }), 'Ctrl Shift A');
    ok(!press({ key: 'a', ctrlKey: true }), 'Ctrl A alone still selects text');
    const key = new KeyboardEvent('keydown', { key: 'A', ctrlKey: true, shiftKey: true });
    deepEqual((Object.keys(SHORTCUTS) as ShortcutId[]).filter((id) => id !== 'access' && pressed(key, id)), [], 'no other key takes it');
  } finally { dispose(); root.remove(); }
});

check('composer: the Full access question gives focus back to the access chip however it ends', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const picks: PermissionMode[] = [];
  const dispose = render(() => createComponent(PermissionChip, { mode: 'ask', onMode: (m) => { picks.push(m); }, onSettings: () => {}, defaultMode: 'ask' }), root);
  try {
    const chip = root.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    for (const how of ['Escape', 'keep', 'yes'] as const) {
      chip.click();
      await frames(2);
      root.querySelector<HTMLElement>('[role="option"][data-value="dontAsk"]')!.click();
      await frames(2);
      const question = root.querySelector<HTMLElement>('.access-confirm');
      ok(question, `Full access asks first (${how})`);
      ok(question.contains(document.activeElement), 'the question takes the focus');
      if (how === 'Escape') question.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      else question.querySelector<HTMLButtonElement>(how === 'yes' ? 'button.stop' : 'button:not(.stop)')!.click();
      await frames(2);
      ok(!root.querySelector('.access-confirm'), `the question is gone (${how})`);
      ok(document.activeElement === chip, `focus is back on the access chip, not on the page (${how})`);
    }
    deepEqual(picks, ['dontAsk'], 'only a yes changes the level');
  } finally { dispose(); root.remove(); }
});

check('composer: choosing an access level while it saves puts focus back on the access chip when the save ends', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const [saving, setSaving] = createSignal(false);
  const dispose = render(() => createComponent(PermissionChip, {
    mode: 'ask', defaultMode: 'ask', onSettings: () => {},
    // The save disables the chip until it answers, like the conversation's own setting does.
    onMode: () => { setSaving(true); return new Promise<void>((done) => setTimeout(() => { setSaving(false); done(); }, 40)); },
    get disabled() { return saving(); },
  }), root);
  try {
    const chip = root.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    chip.click();
    await frames(2);
    // A click on an option (not a control) leaves the focus on the page before the menu hands it back.
    (document.activeElement as HTMLElement | null)?.blur();
    root.querySelector<HTMLElement>('[role="option"]:not([data-value="ask"]):not([data-value="dontAsk"])')!.click();
    await frames(2);
    ok(chip.disabled, 'the chip waits for the save');
    await new Promise((done) => setTimeout(done, 120));
    await frames(2);
    ok(!chip.disabled, 'and is ready again');
    ok(document.activeElement === chip, 'focus is on the access chip, not on the page');
    // Someone who moved on meanwhile is left where they are.
    const elsewhere = document.createElement('input');
    root.append(elsewhere);
    chip.click();
    await frames(2);
    root.querySelector<HTMLElement>('[role="option"]:not([data-value="ask"]):not([data-value="dontAsk"])')!.click();
    await frames(2);
    elsewhere.focus();
    await new Promise((done) => setTimeout(done, 120));
    await frames(2);
    ok(document.activeElement === elsewhere, 'focus the person moved to is kept');
  } finally { dispose(); root.remove(); }
});

check('composer: the access menu closes when focus moves to another control, and a click on one of its options still lands', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const picks: PermissionMode[] = [];
  const dispose = render(() => createComponent(PermissionChip, { mode: 'ask', defaultMode: 'ask', onSettings: () => {}, onMode: (m) => { picks.push(m); } }), root);
  const elsewhere = document.createElement('input');
  root.append(elsewhere);
  try {
    const chip = root.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    chip.focus();
    chip.click();
    await frames(2);
    equal(chip.getAttribute('aria-expanded'), 'true', 'the menu is open');
    elsewhere.focus();
    // The checks page may not hold the system's focus, and then the browser sends no focus events: send the one that a real move sends.
    chip.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: elsewhere }));
    await frames(2);
    equal(chip.getAttribute('aria-expanded'), 'false', 'focus went to the box and took the menu with it');
    chip.focus();
    chip.click();
    await frames(2);
    // A click on an option leaves focus on nothing before it lands: the menu has to be there for it.
    (document.activeElement as HTMLElement).blur();
    root.querySelector<HTMLElement>('[role="option"]:not([data-value="ask"]):not([data-value="dontAsk"])')!.click();
    await frames(2);
    equal(picks.length, 1, 'the click on an option chose it');
  } finally { dispose(); root.remove(); }
});

check('composer: an access choice keeps its restricted choices, caption and disabled state', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  let picked = false;
  const [disabled, setDisabled] = createSignal(true);
  const dispose = render(() => createComponent(PermissionChip, {
    mode: 'ask', modes: ['ask', 'dontAsk'], caption: 'Access', get disabled() { return disabled(); }, onMode: () => { picked = true; },
  }), root);
  try {
    const button = root.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    ok(button.disabled);
    equal(button.getAttribute('aria-label'), 'Access');
    button.click();
    equal(button.getAttribute('aria-expanded'), 'false');
    setDisabled(false);
    button.click();
    await frames(2);
    const options = [...root.querySelectorAll<HTMLElement>('[role="option"]')];
    equal(options.length, 2, 'only the allowed modes are offered');
    setDisabled(true);
    equal(button.getAttribute('aria-expanded'), 'false', 'disabling an open choice closes it');
    options[1]!.click();
    equal(picked, false);
  } finally { dispose(); root.remove(); }
});

check('composer: a localized first-exchange title updates the existing sidebar row without changing the draft', async () => {
  const root = document.createElement('div');
  root.style.width = '720px';
  root.dataset.motion = 'none';
  document.body.append(root);
  const [conversations, setConversations] = createSignal<Summary[]>([
    { id: 'first-exchange-title', title: 'https://example.com/private', area: 'chat', updatedAt: 1_800_000_000_000 },
  ]);
  let fill!: (text: string) => void;
  const closeSidebar = render(() => createComponent(Sidebar, {
    get conversations() { return conversations(); }, projects: [], vendors: [], version: '1',
    place: { area: 'chat' }, running: [], quotas: {}, now: 1_800_000_000_000,
    onNew: () => {}, onArea: () => {}, onProject: () => {}, onNewIn: () => {}, onAddProject: () => {},
    onOpen: () => {}, onRemove: () => {}, onSettings: () => {},
  }), root);
  const composer = document.createElement('div');
  root.append(composer);
  const closeComposer = render(() => createComponent(Composer, {
    vendors: [], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: '',
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => {},
    onReady: (ready) => { fill = ready; },
  }), composer);
  try {
    fill('Keep my next message');
    for (const [language, template] of Object.entries(titleWords)) {
      useLanguage(language);
      const title = template.replace('{host}', 'example.com');
      setConversations((rows) => rows.map((row) => ({ ...row, title })));
      await new Promise((resolve) => setTimeout(resolve, 0));
      const row = root.querySelector('[data-conversation-id="first-exchange-title"]')!;
      ok(row.textContent!.includes(title), `the ${language} title is visible in the same conversation`);
      equal(root.querySelectorAll('[data-conversation-id="first-exchange-title"]').length, 1);
      equal(composer.querySelector('textarea')!.value, 'Keep my next message');
    }
    setConversations((rows) => rows.map((row) => ({ ...row, title: 'Consertar o computador' })));
    await new Promise((resolve) => setTimeout(resolve, 0));
    ok(root.querySelector('[data-conversation-id="first-exchange-title"]')!.textContent!.includes('Consertar o computador'));
  } finally {
    useLanguage('en');
    closeComposer();
    closeSidebar();
    root.remove();
  }
});

check('composer: one model and effort chip preserves the draft and warms the newly chosen model', async () => {
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:min(720px,100vw)';
  document.body.append(root);
  const [choice, setChoice] = createSignal<Choice>({ vendor: 'claude', model: 'sonnet', effort: 'high' });
  let warmed = 0;
  const dispose = render(() => createComponent(Composer, {
    vendors: ['claude'], options: modelOptions(['claude']), get choice() { return choice(); },
    busy: false, placeholder: '', onChoice: setChoice, onStop: () => {}, onSend: () => {}, onPause: () => {}, onWarm: () => { warmed++; },
  }), root);
  const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
  try {
    await tick();
    const field = root.querySelector('textarea')!;
    field.value = 'Keep this draft'; field.dispatchEvent(new Event('input', { bubbles: true }));
    equal(warmed, 1);
    equal(root.querySelectorAll('.model-chip').length, 1);
    equal(root.querySelectorAll('.effort').length, 0, 'there is no separate effort chip');
    root.querySelector<HTMLButtonElement>('.model-chip')!.click(); await tick();
    const opus = [...root.querySelectorAll<HTMLButtonElement>('.model-option')].find((button) => button.textContent!.startsWith('Claude Opus'))!;
    opus.click();
    equal(choice().model, 'opus'); equal(choice().effort, 'medium');
    equal(field.value, 'Keep this draft');
    field.value += '!'; field.dispatchEvent(new Event('input', { bubbles: true }));
    equal(warmed, 2, 'the next edit warms the new model');
  } finally { dispose(); root.remove(); }
});

check('composer: Antigravity models appear only for a connected account', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const [vendors, setVendors] = createSignal<Vendor[]>(['claude', 'codex']);
  const [choice, setChoice] = createSignal<Choice>({ vendor: 'auto' });
  const dispose = render(() => createComponent(Composer, {
    get vendors() { return vendors(); },
    get options() { return modelOptions(vendors(), [{ id: 'gpt-6-luna', label: 'Luna', isDefault: true }]); },
    get choice() { return choice(); },
    busy: false, placeholder: '', onChoice: setChoice, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => {},
  }), root);
  try {
    root.querySelector<HTMLButtonElement>('.model-chip')!.click();
    await frames();
    const group = () => root.querySelector('[role="group"][aria-label="Antigravity"]');
    equal(group(), null);
    setVendors(['claude', 'codex', 'gemini']);
    await frames();
    ok(group()?.querySelector('.mk.gemini'), 'the account group shows the Antigravity mark');
    const choices = [...group()!.querySelectorAll<HTMLButtonElement>('.model-option')];
    deepEqual(choices.map((button) => button.textContent), ['Gemini 4 Neon', 'Gemini Helium', 'Gemini 4 Hydrogen', 'Gemini 4 Carbon']);
    choices[1]!.click();
    deepEqual(choice(), { vendor: 'gemini', model: 'gemini-helium', effort: 'medium' });
    ok(root.querySelector('.model-chip .mk.gemini'), 'the chosen model shows the Antigravity mark');
  } finally { dispose(); root.remove(); }
});

check('composer: the conversation model menu explains Auto and applies a searchable manual choice', async () => {
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:24px;top:100px;width:500px';
  document.body.append(root);
  const [choice, setChoice] = createSignal<Choice>({ vendor: 'auto' });
  const accountOpens: Vendor[] = [];
  const [reply, setReply] = createSignal<Message>({
    id: 'a', role: 'assistant', at: 0, text: '', vendor: 'claude', model: 'claude-haiku-5-5', effort: 'low', reason: 'reason.autoDefault',
    acts: [{
      kind: 'route', actor: { who: 'faber' }, what: 'act.route.chose', why: 'reason.autoDefault',
      params: { vendor: 'claude', model: 'claude-sonnet-5-5', effort: 'medium' },
    }],
  });
  const dispose = render(() => createComponent(Composer, {
    vendors: ['claude'],
    options: modelOptions(['claude']),
    get choice() { return choice(); },
    modelContext: {
      vendors: ['claude'],
      get autoReply() { return autoDecision(reply()); },
      openAccounts: (vendor: Vendor) => { accountOpens.push(vendor); },
    },
    busy: false, placeholder: '', onChoice: setChoice, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => {},
  }), root);
  const chip = root.querySelector<HTMLButtonElement>('.model-chip')!;
  const click = (selector: string) => {
    const button = root.querySelector<HTMLButtonElement>(selector);
    ok(button, `${selector} is available`);
    button.click();
  };
  try {
    ok(chip.getAttribute('aria-label')?.includes(`Auto · Sonnet 5.5 · ${t('effort.medium')}`));
    equal(root.querySelector('button[type="submit"]')?.getAttribute('aria-label'), t('composer.send'));
    equal(root.querySelector('button[type="submit"]')?.textContent.trim(), '');
    chip.click();
    await frames(2);
    ok(root.querySelector('.model-auto-note')?.textContent.includes(t('reason.autoDefault')));
    for (const reason of ['reason.autoSimple', 'reason.autoLate'] as const) {
      setReply({ ...reply(), reason, acts: reply().acts?.map((act) => ({ ...act, why: reason })) });
      ok(root.querySelector('.model-auto-note')?.textContent.includes(t(reason)), `${reason} is a sentence`);
    }
    setReply({ ...reply(), vendor: 'codex', model: 'gpt-6.1-sol', reason: 'reason.moved.full', movedFrom: 'claude' });
    ok(root.querySelector('.model-auto-note')?.textContent.includes(t('reason.moved.full', { from: 'Claude', to: 'Codex' })));
    ok(chip.getAttribute('aria-label')?.includes('GPT-6.1 Sol'));
    click('.model-group.gemini');
    deepEqual(accountOpens, ['gemini'], 'missing AI goes to the existing accounts screen, on that AI');
    chip.click();
    await frames(2);
    click('.model-group.claude');
    const search = root.querySelector<HTMLInputElement>('.model-search')!;
    search.value = 'opus';
    search.dispatchEvent(new InputEvent('input', { bubbles: true }));
    equal(root.querySelectorAll('.model-content .model-option').length, 1);
    click('.model-content .model-option');
    deepEqual(choice(), { vendor: 'claude', model: 'opus', effort: 'medium' });
    ok(!chip.getAttribute('aria-label')?.includes('Sonnet'), 'the pill immediately shows the manual choice');
    equal(document.activeElement, chip);
    chip.click();
    await frames(2);
    ok(root.querySelector('.model-content .seg-ctl button[aria-pressed="true"]'));
    equal(root.querySelector('.model-content > header b')?.textContent, t('model.conversation'));
    ok(root.querySelector('.model-content > header .model-find > svg'), 'the search has its magnifier');
    equal(root.querySelector('.model-efforts b')?.textContent, t('effort.of', { model: 'Claude Opus' }), 'the effort title names the model');
    equal(root.querySelector('.model-efforts .seg-ctl')?.getAttribute('aria-labelledby'), root.querySelector('.model-efforts b')?.id);
  } finally { dispose(); root.remove(); }
});

check('composer: wrapped text grows to 40vh, scrolls inside and shrinks after sending', async () => {
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:500px';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  root.dataset.motion = 'none';
  document.body.append(root);
  let fill!: (text: string) => void;
  let sent = '';
  const dispose = render(() => createComponent(Composer, {
    vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: 'A placeholder that wraps over multiple lines. '.repeat(8),
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {},
    onSend: (draft) => { sent = draft.text; }, onReady: (ready) => { fill = ready; },
  }), root);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  try {
    await settle();
    const field = root.querySelector('textarea')!;
    const initial = field.clientHeight;
    equal(initial, 40, 'a wrapped placeholder must not grow an empty field');
    // No newlines: wrapping must grow the field too.
    fill('A long prompt with several words. '.repeat(12));
    await settle();
    ok(field.clientHeight > initial, 'wrapped text grows the field');
    const long = 'A very long prompt. '.repeat(500);
    fill(long);
    await settle();
    ok(field.clientHeight <= innerHeight * 0.4 + 1, 'height stays within 40vh');
    ok(field.scrollHeight > field.clientHeight, 'overflow scrolls inside the field');
    field.scrollTop = field.scrollHeight;
    ok(field.scrollTop > 0, 'the overflow can actually be scrolled');
    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    equal(sent, long);
    equal(field.value, '');
    equal(field.clientHeight, initial, 'sending restores the empty height');
    equal(field.scrollTop, 0, 'sending resets the internal scroll');
  } finally {
    dispose();
    root.remove();
  }
});

check('composer: typing in a tall draft keeps the scrolled page where it is', async () => {
  const page = document.createElement('div');
  page.style.cssText = 'position:fixed;left:0;top:0;width:500px;height:300px;overflow-y:auto';
  for (const [key, value] of Object.entries(themes.css.base)) page.style.setProperty(`--${key}`, value);
  page.dataset.motion = 'none';
  const root = document.createElement('div');
  const below = document.createElement('div');
  below.style.height = '120px';
  page.append(root, below);
  document.body.append(page);
  let fill!: (text: string) => void;
  const dispose = render(() => createComponent(Composer, {
    vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: '',
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => {},
    onReady: (ready) => { fill = ready; },
  }), root);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  try {
    await settle();
    const text = 'A long prompt with several words. '.repeat(14);
    fill(text);
    await settle();
    ok(page.scrollHeight > page.clientHeight, 'the draft makes the page scroll');
    page.scrollTop = page.scrollHeight;
    const top = page.scrollTop;
    ok(top > 0, 'the page is scrolled down');
    fill(`${text}x`);
    await settle();
    equal(page.scrollTop, top, 'one more letter must not move the page');
  } finally {
    dispose();
    page.remove();
  }
});

check('composer: typed text survives a reload and is forgotten once sent', async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  let sent = '';
  const open = () => {
    const root = document.createElement('div');
    root.dataset.motion = 'none';
    document.body.append(root);
    let fill!: (text: string) => void;
    const dispose = render(() => createComponent(Composer, {
      draftKey: 'check-reload', vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: 'Ask',
      onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {},
      onSend: (draft) => { sent = draft.text; }, onReady: (ready) => { fill = ready; },
    }), root);
    return { root, fill, close: () => (dispose(), root.remove()) };
  };
  try {
    const first = open();
    await settle();
    first.fill('an unsent thought');
    await settle();
    first.close(); // the window goes away, as it does for an update
    const second = open();
    await settle();
    equal(second.root.querySelector('textarea')!.value, 'an unsent thought', 'the text is back after the reload');
    second.root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    equal(sent, 'an unsent thought');
    second.close();
    const third = open();
    await settle();
    equal(third.root.querySelector('textarea')!.value, '', 'a sent message is not restored');
    third.close();
  } finally {
    localStorage.removeItem('faber.unsent.check-reload');
  }
});

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

check('composer: removing a picked file allows picking the same file again', async () => {
  const root = document.createElement('div');
  root.dataset.motion = 'none';
  document.body.append(root);
  let sent: Draft | undefined;
  const dispose = render(() => createComponent(Composer, {
    vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: '',
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: (draft) => { sent = draft; },
  }), root);
  try {
    const input = root.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(['%PDF-1.4'], 'same.pdf', { type: 'application/pdf' });
    const pick = () => {
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      equal(input.value, '', 'reset the native selection so choosing the same file can fire change again');
    };
    const attached = () => root.querySelector<HTMLButtonElement>('.thumb-x');
    const waitForFile = async () => {
      for (let i = 0; i < 100 && !attached(); i++) await new Promise((resolve) => setTimeout(resolve, 20));
      ok(attached(), 'the picked file is attached after its asynchronous read');
    };
    pick();
    await waitForFile();
    attached()!.click();
    equal(attached(), null, 'removing the file clears its card');
    pick();
    await waitForFile();
    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    equal(sent?.files.length, 1, 'the reselected file is sent once');
    equal(sent?.files[0]?.name, 'same.pdf');
    equal(sent?.files[0]?.base64, 'JVBERi0xLjQ=', 'resetting selection preserves the file bytes');
  } finally {
    dispose();
    root.remove();
  }
});

check('composer: images show thumbnails and files small cards, each with its own x that removes only it', async () => {
  const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
  const root = document.createElement('div');
  // Pointer-hit checks must reach this isolated fixture, not the running app's title bar underneath it.
  root.style.cssText = 'position:fixed;left:0;top:0;width:700px;z-index:1000';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  root.dataset.motion = 'none';
  document.body.append(root);
  let sent: Draft | undefined;
  const dispose = render(() => createComponent(Composer, {
    vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: '',
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: (draft) => { sent = draft; },
  }), root);
  try {
    await settle();
    equal(root.querySelector('.attach-row'), null, 'nothing attached, no row');
    const form = root.querySelector('form')!;
    const image = (name: string) => new File([Uint8Array.from(atob(PNG), (c) => c.charCodeAt(0))], name, { type: 'image/png' });
    const transfer = new DataTransfer();
    for (const file of [image('one.png'), image('two.png'), new File(['%PDF-1.4'], 'doc.pdf', { type: 'application/pdf' }), new File(['hello notes'], 'notes.txt', { type: 'text/plain' })]) transfer.items.add(file);
    form.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
    const thumbs = () => [...root.querySelectorAll<HTMLElement>('.attach-row .thumb')];
    // Reading the dropped files is asynchronous, and slower in WebKit: wait for them instead of a fixed time.
    for (let i = 0; i < 100 && thumbs().length < 4; i++) await settle(20);
    const nameOf = (el: HTMLElement) => el.querySelector('img')?.alt ?? el.querySelector('b')!.textContent;
    equal(thumbs().map(nameOf).join(), 'one.png,two.png,doc.pdf,notes.txt');
    equal(thumbs().filter((el) => el.querySelector('img')).length, 2, 'the pictures are thumbnails');
    equal(thumbs().filter((el) => el.classList.contains('file')).length, 2, 'the others are cards');
    for (const el of thumbs().filter((e) => e.querySelector('img'))) ok(el.getBoundingClientRect().width <= 64, 'a thumbnail is small');
    const field = root.querySelector('textarea')!;
    ok(field.value.includes('hello notes'), 'a small text file goes inside the message');
    const x = (name: string) => root.querySelector<HTMLButtonElement>(`.thumb-x[aria-label="${t('composer.removeOne', { name })}"]`)!;
    equal(root.querySelectorAll('.thumb-x').length, 4, 'each one has its own x');
    for (const enlargedCorners of [false, true]) {
      if (enlargedCorners) {
        root.style.setProperty('--r-xs', '12px');
        root.style.setProperty('--r-md', '19px');
      }
      for (const button of root.querySelectorAll<HTMLButtonElement>('.thumb-x')) {
        const box = button.getBoundingClientRect();
        ok(box.width >= 24 && box.height >= 24, 'each attachment remove target is at least 24 by 24 CSS pixels');
        for (const dx of [-11.9, 11.9]) for (const dy of [-11.9, 11.9]) {
          const hit = document.elementFromPoint(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy);
          ok(hit === button || (hit !== null && button.contains(hit)), `the remove target contains a full 24-pixel square, including its rounded corners (${button.getAttribute('aria-label')}, enlarged=${enlargedCorners}, box=${box.x},${box.y},${box.width},${box.height}, corner=${dx},${dy}, hit=${hit?.tagName}.${hit?.getAttribute('class')}, radius=${getComputedStyle(button).borderRadius})`);
        }
      }
    }
    root.dataset.motion = 'full';
    let pressRules = 0;
    for (const base of ['sala', 'oficina']) {
      root.dataset.base = base;
      // Synthetic events cannot hold :active; inspect the shipped selectors as if each button were pressed.
      const inspect = (rules: CSSRuleList) => { for (const rule of rules) {
        if (rule instanceof CSSStyleRule && rule.selectorText.includes(':active') && rule.style.transform) {
          pressRules++;
          for (const button of root.querySelectorAll('.thumb-x')) {
            if (button.matches(rule.selectorText.replaceAll(':active', ''))) equal(rule.style.transform, 'none', `a pressed removal target stays still in ${base}`);
          }
        }
        if ('cssRules' in rule) inspect((rule as CSSGroupingRule).cssRules);
      } };
      for (const sheet of document.styleSheets) { let rules: CSSRuleList; try { rules = sheet.cssRules; } catch { continue; } inspect(rules); }
    }
    ok(pressRules > 0, 'the shipped press transforms were inspected');
    root.dataset.motion = 'none';
    equal(getComputedStyle(x('two.png')).opacity, '0', 'shown only for the pointer or the keyboard');
    equal(getComputedStyle(x('two.png')).visibility, 'visible', 'so the keyboard still reaches it');
    // A hidden test window never has the focus or a pointer, so the rule that shows it is read.
    const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).filter((r): r is CSSStyleRule => r instanceof CSSStyleRule);
    ok(rules.some((r) => r.selectorText.includes('.thumb-x') && r.selectorText.includes(':focus-within') && r.style.opacity === '1'), 'and by hover or focus it shows');
    ok(root.querySelector('.attach-all'), 'with several, one quiet "remove all" remains');
    x('two.png').click();
    x('notes.txt').click();
    await settle();
    equal(thumbs().map(nameOf).join(), 'one.png,doc.pdf', 'only the ones pressed went');
    ok(!field.value.includes('hello notes'), 'a text file takes its words out of the message with it');
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle(400);
    equal(sent?.images.length, 1, 'one picture is sent');
    equal(sent?.files.map((f) => f.name).join(), 'doc.pdf');
    equal(root.querySelector('.attach-row'), null, 'and the row closes after sending');
    form.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
    await settle(150);
    root.querySelector<HTMLButtonElement>('.attach-all')!.click();
    await settle();
    equal(thumbs().length, 0, 'remove all clears the row');
  } finally {
    dispose();
    root.remove();
  }
});

check('composer: a rejected message comes back with its pictures, files and text files, each still with its own x', async () => {
  const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:700px';
  root.dataset.motion = 'none';
  document.body.append(root);
  let sent: Draft | undefined;
  let restore!: (draft: Draft) => boolean;
  const dispose = render(() => createComponent(Composer, {
    vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: '',
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: (draft) => { sent = draft; },
    onRestore: (put) => { restore = put; },
  }), root);
  try {
    await settle();
    const form = root.querySelector('form')!;
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(atob(PNG), (c) => c.charCodeAt(0))], 'shot.png', { type: 'image/png' }));
    transfer.items.add(new File(['hello notes'], 'notes.txt', { type: 'text/plain' }));
    form.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
    // Each state is waited for, not timed: a slow runner reads the dropped files later than a fixed pause.
    const thumbs = async (n: number) => {
      for (const start = Date.now(); root.querySelectorAll('.thumb').length !== n && Date.now() - start < 3000; ) await settle();
    };
    await thumbs(2);
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await thumbs(0);
    equal(root.querySelectorAll('.thumb').length, 0, 'sent, the box is empty');
    const field = root.querySelector('textarea')!;
    field.value = 'Synthetic newer words'; field.dispatchEvent(new Event('input', { bubbles: true }));
    ok(restore(sent!), 'the screen puts the rejected message back');
    await settle();
    equal(field.value, `Synthetic newer words\n\n${sent!.text}`, 'both newer and rejected words remain editable');
    const names = [...root.querySelectorAll('.attach-row .thumb')].map((el) => el.querySelector('img')?.alt ?? el.querySelector('b')!.textContent);
    equal(names.join(), 'shot.png,notes.txt', 'with the names it had, the text file too');
    equal(root.querySelectorAll('.thumb-x').length, 2);
  } finally {
    dispose();
    root.remove();
  }
});

check('t520b: rejected send during history search preserves the newer draft and rejected words', () => {
  const root = document.createElement('div'); document.body.append(root);
  let sent!: Draft;
  let restore!: (draft: Draft) => boolean;
  const dispose = render(() => createComponent(Composer, {
    vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: '',
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {},
    onHistory: async () => ['Synthetic earlier prompt'],
    onSend: (draft) => { sent = draft; }, onRestore: (receive) => { restore = receive; },
  }), root);
  try {
    const field = root.querySelector('textarea')!;
    const type = (text: string) => { field.value = text; field.dispatchEvent(new Event('input', { bubbles: true })); };
    type('Synthetic rejected A');
    root.querySelector('form')!.requestSubmit();
    equal(field.value, '');
    type('Synthetic newer B');
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', ctrlKey: true, bubbles: true, cancelable: true }));
    equal(field.value, '', 'Ctrl+R enters history search');
    type('Synthetic query Q');
    ok(restore(sent));
    equal(field.value, 'Synthetic newer B\n\nSynthetic rejected A', 'restore must merge the draft from before search, never its query');
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    equal(field.value, 'Synthetic newer B\n\nSynthetic rejected A', 'search is closed and cannot undo restoration');
  } finally { dispose(); root.remove(); }
});

check('t520: unchanged restored drafts survive repeated send failures', async () => {
  const root = document.createElement('div'); document.body.append(root);
  let sent!: Draft;
  let restore!: (draft: Draft) => boolean;
  const dispose = render(() => createComponent(Composer, {
    vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: '',
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {},
    onSend: (draft) => { sent = draft; }, onRestore: (receive) => { restore = receive; },
  }), root);
  try {
    const field = root.querySelector('textarea')!;
    field.value = 'Synthetic retry words'; field.dispatchEvent(new Event('input', { bubbles: true }));
    for (let attempt = 0; attempt < 3; attempt++) {
      root.querySelector('form')!.requestSubmit();
      equal(field.value, '');
      ok(restore(sent));
      equal(field.value, 'Synthetic retry words', 'each refusal must return the same unchanged draft');
    }
  } finally { dispose(); root.remove(); }
});

check('composer: a picture kind no AI takes goes as a file, not as a picture that refuses the message', async () => {
  const settle = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
  const root = document.createElement('div');
  document.body.append(root);
  let sent: Draft | undefined;
  const dispose = render(() => createComponent(Composer, {
    vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: '',
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: (draft) => { sent = draft; },
  }), root);
  try {
    await settle();
    const transfer = new DataTransfer();
    transfer.items.add(new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' }));
    transfer.items.add(new File([], 'empty.png', { type: 'image/png' }));
    transfer.items.add(new File([Uint8Array.from(atob(PNG), (c) => c.charCodeAt(0))], 'shot.png', { type: 'image/png' }));
    const form = root.querySelector('form')!;
    form.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
    for (let i = 0; i < 100 && root.querySelectorAll('.attach-row .thumb').length < 3; i++) await settle(20);
    form.requestSubmit();
    await settle();
    deepEqual(sent?.files.map((file) => file.name), ['logo.svg', 'empty.png']);
    deepEqual(sent?.images.map((image) => image.mediaType), ['image/png']);
  } finally { dispose(); root.remove(); }
});

check('composer: unsent attachments survive remount with names bytes and removable inline text', async () => {
  const key = 'check-durable-attachments';
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  let sent: Draft | undefined;
  const open = () => {
    const root = document.createElement('div');
    root.dataset.motion = 'none';
    document.body.append(root);
    const dispose = render(() => createComponent(Composer, {
      draftKey: key, vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: 'Ask',
      onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: (draft) => { sent = draft; },
    }), root);
    return { root, close: () => { dispose(); root.remove(); } };
  };
  const waitFor = async (root: HTMLElement, n: number) => {
    for (const start = Date.now(); root.querySelectorAll('.thumb').length !== n && Date.now() - start < 3000;) await settle();
    equal(root.querySelectorAll('.thumb').length, n, 'all attachments are restored');
  };
  let current = open();
  try {
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(atob(PNG), (c) => c.charCodeAt(0))], 'durable.png', { type: 'image/png' }));
    transfer.items.add(new File(['%PDF-1.4'], 'durable.pdf', { type: 'application/pdf' }));
    transfer.items.add(new File(['durable note'], 'durable.txt', { type: 'text/plain' }));
    current.root.querySelector('form')!.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
    await waitFor(current.root, 3);
    current.close();
    current = open();
    await waitFor(current.root, 3);
    equal([...current.root.querySelectorAll('.thumb')].map((el) => el.querySelector('img')?.alt ?? el.querySelector('b')!.textContent).join(), 'durable.png,durable.pdf,durable.txt');
    current.root.querySelector<HTMLButtonElement>(`.thumb-x[aria-label="${t('composer.removeOne', { name: 'durable.txt' })}"]`)!.click();
    ok(!current.root.querySelector('textarea')!.value.includes('durable note'), 'restored text file retains its removal block');
    current.root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    equal(sent?.images[0]?.base64, PNG, 'image bytes are intact');
    equal(sent?.files[0]?.base64, 'JVBERi0xLjQ=', 'binary bytes are intact');
    current.close();
    current = open();
    await settle();
    equal(current.root.querySelectorAll('.thumb').length, 0, 'sending never restores old attachments');
  } finally {
    current.close();
    localStorage.removeItem('faber.unsent.' + key);
  }
});

check('composer: a text only draft still sends when IndexedDB is unavailable', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const open = IDBFactory.prototype.open;
  let sent = '';
  let fill!: (text: string) => void;
  let dispose = () => {};
  try {
    IDBFactory.prototype.open = () => { throw new Error('storage unavailable'); };
    dispose = render(() => createComponent(Composer, {
      draftKey: 'check-no-attachment-storage', vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: 'Ask',
      onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {},
      onSend: (draft) => { sent = draft.text; }, onReady: (ready) => { fill = ready; },
    }), root);
    fill('text is independent of binary storage');
    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    equal(sent, 'text is independent of binary storage');
  } finally {
    IDBFactory.prototype.open = open;
    dispose(); root.remove();
    localStorage.removeItem('faber.unsent.check-no-attachment-storage');
  }
});

check('composer: slow attachment restoration preserves new typing and typing never rewrites bytes', async () => {
  const { keep, keepAttachments, forgetDraft } = await import('../../ui/unsent.ts');
  const key = 'check-slow-attachment-load';
  let restore!: (draft: Draft) => boolean;
  const root = document.createElement('div');
  document.body.append(root);
  const read = FileReader.prototype.readAsDataURL;
  const open = IDBFactory.prototype.open;
  const reads: (() => void)[] = [];
  let opens = 0;
  let dispose = () => {};
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  try {
    keep(key, '');
    ok(await keepAttachments(key, { images: [{ name: 'slow.png', mediaType: 'image/png', base64: PNG }], files: [], inlined: [] }));
    FileReader.prototype.readAsDataURL = function (blob) { reads.push(() => read.call(this, blob)); };
    IDBFactory.prototype.open = function (...args: Parameters<IDBFactory['open']>) { opens++; return open.apply(this, args); };
    dispose = render(() => createComponent(Composer, {
      draftKey: key, vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: 'Ask',
      onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => {}, onRestore: (put) => { restore = put; },
    }), root);
    for (const start = Date.now(); !reads.length && Date.now() - start < 3000;) await settle();
    ok(reads.length, 'the stored image read is held in flight');
    equal(restore({ text: '', images: [{ mediaType: 'image/png', base64: PNG }], files: [] }), false, 'an image-only saved draft is not empty while its bytes load');
    const field = root.querySelector('textarea')!;
    field.value = 'new words typed during recovery';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    reads.splice(0).forEach((resume) => resume());
    for (const start = Date.now(); !root.querySelector('.thumb') && Date.now() - start < 3000;) await settle();
    equal(root.querySelector('img')?.alt, 'slow.png');
    equal(field.value, 'new words typed during recovery');
    const before = opens;
    for (let i = 0; i < 10; i++) {
      field.value += 'x';
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await settle();
    equal(opens, before, 'typing stores text only, with no IndexedDB reads or writes');
  } finally {
    FileReader.prototype.readAsDataURL = read;
    IDBFactory.prototype.open = open;
    reads.splice(0).forEach((resume) => resume());
    dispose(); root.remove();
    await forgetDraft(key);
  }
});

check('composer: a failed attachment load preserves its saved record and offers explicit discard', async () => {
  const { keep, keepAttachments, keptAttachments, forgetDraft } = await import('../../ui/unsent.ts');
  const key = 'check-failed-attachment-load';
  const root = document.createElement('div');
  document.body.append(root);
  const open = IDBFactory.prototype.open;
  let dispose = () => {};
  let sent = false;
  try {
    keep(key, 'keep my words');
    ok(await keepAttachments(key, { images: [], files: [{ name: 'stored.dat', base64: 'AAE=' }], inlined: [] }));
    IDBFactory.prototype.open = () => { throw new Error('storage unavailable'); };
    dispose = render(() => createComponent(Composer, {
      draftKey: key, vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: 'Ask',
      onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => { sent = true; },
    }), root);
    await new Promise((resolve) => setTimeout(resolve, 30));
    ok(root.textContent?.includes(t('composer.draftLoadFailed')), 'the failed read is announced beside the field');
    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    equal(sent, false, 'sending cannot silently discard unread attachments');
    IDBFactory.prototype.open = open;
    equal((await keptAttachments(key))?.files[0]?.name, 'stored.dat', 'a failed load never writes an empty replacement');
    root.querySelector<HTMLButtonElement>('.hint button')!.click();
    equal(root.querySelector('textarea')!.value, 'keep my words');
    ok(await forgetDraft(key));
    equal(await keptAttachments(key), undefined, 'only the explicit discard removes the saved attachments');
  } finally {
    IDBFactory.prototype.open = open;
    dispose(); root.remove();
    await forgetDraft(key);
  }
});

check('composer: late file reads after remount preserve both additions and update the current box', async () => {
  const { forgetDraft, keptAttachments } = await import('../../ui/unsent.ts');
  const key = 'check-late-two-attachments';
  const read = FileReader.prototype.readAsDataURL;
  const reads: (() => void)[] = [];
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  const open = () => {
    const root = document.createElement('div');
    root.dataset.motion = 'none'; document.body.append(root);
    const dispose = render(() => createComponent(Composer, {
      draftKey: key, vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: 'Ask',
      onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => {},
    }), root);
    return { root, close: () => { dispose(); root.remove(); } };
  };
  let current = open();
  try {
    FileReader.prototype.readAsDataURL = function (blob) {
      const result = (blob as File).name === 'late.png' ? 'data:image/png;base64,' + PNG : 'data:application/pdf;base64,JVBERi0xLjQ=';
      reads.push(() => {
        Object.defineProperty(this, 'result', { value: result, configurable: true });
        this.onload?.call(this, new ProgressEvent('load') as ProgressEvent<FileReader>);
      });
    };
    for (const file of [new File(['image'], 'late.png', { type: 'image/png' }), new File(['pdf'], 'late.pdf', { type: 'application/pdf' })]) {
      const transfer = new DataTransfer(); transfer.items.add(file);
      current.root.querySelector('form')!.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
    }
    for (const start = Date.now(); reads.length !== 2 && Date.now() - start < 3000;) await settle();
    equal(reads.length, 2, 'both selected files are still reading');
    current.close();
    current = open();
    const field = current.root.querySelector('textarea')!;
    field.value = 'words typed after returning';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    FileReader.prototype.readAsDataURL = read;
    reads.splice(0).forEach((resume) => resume());
    for (const start = Date.now(); current.root.querySelectorAll('.thumb').length !== 2 && Date.now() - start < 3000;) await settle();
    const stored = await keptAttachments(key);
    equal((stored?.images.length ?? 0) + (stored?.files.length ?? 0), 2, 'two late read-modify-writes cannot overwrite one another');
    equal(current.root.querySelectorAll('.thumb').length, 2, 'the current composer sees attachments saved by its old instance');
    equal(field.value, 'words typed after returning');
    field.value += ' plus another word';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    equal(current.root.querySelectorAll('.thumb').length, 2, 'later typing cannot erase an invisible attachment');
  } finally {
    FileReader.prototype.readAsDataURL = read;
    reads.splice(0).forEach((resume) => resume());
    current.close(); await forgetDraft(key);
  }
});

check('composer: sending after remount cancels a file still being read by the old box', async () => {
  const { forgetDraft, keptAttachments } = await import('../../ui/unsent.ts');
  const key = 'check-send-before-old-file';
  const read = FileReader.prototype.readAsDataURL;
  let resume: (() => void) | undefined;
  let sent = '';
  const open = () => {
    const root = document.createElement('div'); document.body.append(root);
    const dispose = render(() => createComponent(Composer, {
      draftKey: key, vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: 'Ask',
      onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: (draft) => { sent = draft.text; },
    }), root);
    return { root, close: () => { dispose(); root.remove(); } };
  };
  let current = open();
  try {
    FileReader.prototype.readAsDataURL = function () {
      resume = () => {
        Object.defineProperty(this, 'result', { value: 'data:application/pdf;base64,JVBERi0xLjQ=', configurable: true });
        this.onload?.call(this, new ProgressEvent('load') as ProgressEvent<FileReader>);
      };
    };
    const transfer = new DataTransfer(); transfer.items.add(new File(['pdf'], 'late.pdf', { type: 'application/pdf' }));
    current.root.querySelector('form')!.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
    for (const start = Date.now(); !resume && Date.now() - start < 3000;) await new Promise((resolve) => setTimeout(resolve, 20));
    ok(resume, 'the file read is pending');
    current.close(); current = open();
    const field = current.root.querySelector('textarea')!;
    field.value = 'send these words'; field.dispatchEvent(new Event('input', { bubbles: true }));
    current.root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    equal(sent, 'send these words');
    FileReader.prototype.readAsDataURL = read;
    resume(); resume = undefined;
    await new Promise((resolve) => setTimeout(resolve, 30));
    equal(await keptAttachments(key), undefined, 'the previous box cannot restore a file after the new one sent');
    equal(current.root.querySelectorAll('.thumb').length, 0);
    equal(field.value, '');
  } finally {
    FileReader.prototype.readAsDataURL = read;
    resume?.(); current.close(); await forgetDraft(key);
  }
});

check('composer: cleaning edited inline metadata on reopen preserves a newly selected file still being read', async () => {
  const { keep, keepAttachments, keptAttachments, forgetDraft } = await import('../../ui/unsent.ts');
  const key = 'check-inline-cleanup-pending-file';
  const read = FileReader.prototype.readAsDataURL;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  let resume: (() => void) | undefined;
  const open = () => {
    const root = document.createElement('div'); root.dataset.motion = 'none'; document.body.append(root);
    const dispose = render(() => createComponent(Composer, {
      draftKey: key, vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: 'Ask',
      onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => {},
    }), root);
    return { root, close: () => { dispose(); root.remove(); } };
  };
  let current: ReturnType<typeof open> | undefined;
  try {
    const block = '\n\nprivate contents of the old text file';
    keep(key, 'Original words' + block);
    ok(await keepAttachments(key, { images: [], files: [], inlined: [{ name: 'old.txt', block }] }));
    current = open();
    for (const start = Date.now(); !current.root.querySelector('.thumb') && Date.now() - start < 3000;) await settle();
    equal(current.root.querySelector('.thumb b')?.textContent, 'old.txt', 'the original inline file has loaded');
    FileReader.prototype.readAsDataURL = function () {
      resume = () => {
        Object.defineProperty(this, 'result', { value: 'data:application/pdf;base64,JVBERi0xLjQ=', configurable: true });
        this.onload?.call(this, new ProgressEvent('load') as ProgressEvent<FileReader>);
      };
    };
    const transfer = new DataTransfer(); transfer.items.add(new File(['%PDF-1.4'], 'new.pdf', { type: 'application/pdf' }));
    current.root.querySelector('form')!.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
    for (const start = Date.now(); !resume && Date.now() - start < 3000;) await settle();
    ok(resume, 'the newly selected binary file is still being read');
    const field = current.root.querySelector('textarea')!;
    field.value = 'Edited words without the old private file';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    current.close(); current = open();
    // Reopening prunes the obsolete metadata and commits its deletion while the new file's reader is held.
    for (const start = Date.now(); localStorage.getItem('faber.unsent-attachments.' + key) !== null && Date.now() - start < 3000;) await settle();
    equal(localStorage.getItem('faber.unsent-attachments.' + key), null, 'the obsolete metadata was durably removed');
    equal(current.root.querySelectorAll('.thumb').length, 0);
    FileReader.prototype.readAsDataURL = read;
    resume(); resume = undefined;
    for (const start = Date.now(); !current.root.querySelector('.thumb') && Date.now() - start < 3000;) await settle();
    equal(current.root.querySelector('.thumb b')?.textContent, 'new.pdf', 'cleanup must not cancel the separate file selected before navigation');
    const saved = await keptAttachments(key);
    equal(saved?.files[0]?.name, 'new.pdf');
    equal(saved?.files[0]?.base64, 'JVBERi0xLjQ=', 'the new binary bytes are retained');
    equal(saved?.inlined.length, 0, 'the obsolete private metadata stays removed');
    equal(current.root.querySelector('textarea')!.value, 'Edited words without the old private file');
  } finally {
    FileReader.prototype.readAsDataURL = read;
    resume?.(); current?.close(); await forgetDraft(key);
  }
});

check('composer: attachment limits also reject older oversized restored drafts before sending', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  let restore!: (saved: Draft) => boolean;
  let sends = 0;
  const dispose = render(() => createComponent(Composer, {
    vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: '',
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => { sends++; },
    onRestore: (receive) => { restore = receive; },
  }), root);
  try {
    await frames();
    ok(restore({ text: 'Keep this restored message', images: [], files: [{ name: 'older.pdf', base64: 'A'.repeat((8 * 1024 * 1024 + 1) / 3 * 4) }] }));
    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    equal(sends, 0, 'restoring a draft is not a way around the current UI limit');
    const error = root.querySelector('.composer-attachment-error')!;
    ok(error.textContent?.includes('older.pdf') && error.textContent.includes('8'));
    equal(root.querySelector('textarea')!.value, 'Keep this restored message');
    equal(root.querySelectorAll('.thumb').length, 1, 'the file stays available for explicit removal');
    root.querySelector<HTMLButtonElement>('.thumb-x')!.click();
    equal(root.querySelector('.composer-attachment-error'), null, 'removing the refused restored file clears its stale error');
  } finally { dispose(); root.remove(); }
});

check('composer: attachment errors stay with the draft that rejected the file', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const [key, setKey] = createSignal(`attachment-error-${crypto.randomUUID()}`);
  const dispose = render(() => createComponent(Composer, {
    get draftKey() { return key(); }, vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: '',
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => {},
  }), root);
  try {
    const file = new File([], 'large.pdf');
    Object.defineProperty(file, 'size', { value: 8 * 1024 * 1024 + 1 });
    const input = root.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await frames();
    ok(root.querySelector('.composer-attachment-error'));
    setKey(`attachment-error-other-${crypto.randomUUID()}`);
    await frames();
    equal(root.querySelector('.composer-attachment-error'), null, 'another conversation does not inherit this error');
  } finally { dispose(); root.remove(); }
});

check('composer: attachment limits reject large and concurrent batches before reading and preserve a failed read', async () => {
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:720px';
  document.body.append(root);
  const read = FileReader.prototype.readAsDataURL;
  const pending: FileReader[] = [];
  let reads = 0;
  let sent: Draft | undefined;
  FileReader.prototype.readAsDataURL = function () { reads++; pending.push(this); };
  const dispose = render(() => createComponent(Composer, {
    vendors: ['codex'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: '',
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: (draft) => { sent = draft; },
  }), root);
  const settle = async () => { await frames(2); };
  const pick = (name: string, bytes: number) => {
    const file = new File(['pdf'], name, { type: 'application/pdf' });
    Object.defineProperty(file, 'size', { value: bytes });
    const input = root.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const complete = (reader: FileReader) => {
    Object.defineProperty(reader, 'result', { value: 'data:application/pdf;base64,cGRm' });
    reader.onload?.call(reader, new ProgressEvent('load') as ProgressEvent<FileReader>);
  };
  try {
    const field = root.querySelector('textarea')!;
    field.value = 'Keep these words';
    field.dispatchEvent(new InputEvent('input', { bubbles: true }));
    pick('large.pdf', 8 * 1024 * 1024 + 1);
    await settle();
    equal(reads, 0, 'the per-file limit applies before FileReader allocates a base64 string');
    ok(root.querySelector('.composer-attachment-error')?.textContent?.includes('8'), 'the limit is explained beside the composer');
    ok(root.querySelector('.composer-attachment-error')?.textContent?.includes('large.pdf'), 'the refused file is named');
    const longName = 'ConsolidatedFinancialStatementsAndNotesToTheFinancialStatementsForTheYearEndedDecemberThirtyFirstOfTwoThousandAndTwentySixForNorthwindIndustrialHoldingsInternational.pdf';
    for (const language of ['en', 'de'] as const) {
      useLanguage(language);
      pick(longName, 8 * 1024 * 1024 + 1);
      await settle();
      await document.fonts.ready;
      const error = root.querySelector<HTMLElement>('.composer-attachment-error')!;
      const range = document.createRange();
      range.selectNodeContents(error);
      const bounds = root.querySelector('form')!.getBoundingClientRect();
      for (const glyphs of range.getClientRects()) ok(glyphs.left >= bounds.left - 1 && glyphs.right <= bounds.right + 1, `${language}: long refused filenames wrap inside the composer`);
      equal(getComputedStyle(error).paddingLeft, getComputedStyle(field).paddingLeft, 'the error aligns with the message text');
    }
    useLanguage('en');
    pick('one.pdf', 4 * 1024 * 1024);
    pick('two.pdf', 4 * 1024 * 1024);
    await settle();
    equal(reads, 2, 'the inclusive message limit allows two files of 4 MiB');
    pick('third.pdf', 1);
    await settle();
    equal(reads, 2, 'in-flight reads reserve the batch total instead of each seeing an empty draft');
    for (const reader of pending.splice(0)) complete(reader);
    await settle();
    equal(root.querySelectorAll('.thumb').length, 2);
    pick('unreadable.pdf', 1);
    await settle();
    const failed = pending.shift()!;
    failed.onerror?.call(failed, new ProgressEvent('error') as ProgressEvent<FileReader>);
    await settle();
    ok(root.querySelector('.composer-attachment-error')?.textContent?.includes('unreadable.pdf'), 'a read failure names the file and offers retry');
    equal(field.value, 'Keep these words', 'a rejected file preserves entered text');
    equal(root.querySelectorAll('.thumb').length, 2, 'a rejected file preserves the already attached files');
    pick('unreadable.pdf', 1);
    await settle();
    complete(pending.shift()!);
    await settle();
    equal(root.querySelectorAll('.thumb').length, 3, 'the same file can be selected again after a failed read');
    equal(root.querySelector('.composer-attachment-error'), null, 'a successful retry clears the read error');
    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    equal(sent?.text, 'Keep these words');
    equal(sent?.files.length, 3);
  } finally { FileReader.prototype.readAsDataURL = read; dispose(); root.remove(); }
});

check('composer: the command list footer opens the palette in command mode, by click and by keyboard', async () => {
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const root = document.createElement('div');
  root.className = 'welcome-grid';
  root.style.cssText = 'position:fixed;left:0;top:0;width:640px';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  document.body.append(root);
  let opened = 0;
  const onOpen = () => { opened++; };
  document.addEventListener(PALETTE_COMMANDS, onOpen);
  const command = { vendor: 'claude', name: 'planejar', note: '' } as Command;
  const dispose = render(() => createComponent(Composer, {
    vendors: ['claude'], options: [], choice: { vendor: 'auto' }, busy: false, placeholder: 'Placeholder',
    onChoice: () => {}, onStop: () => {}, onWarm: () => {}, onPause: () => {}, onSend: () => {},
    onCommands: () => Promise.resolve([command]),
  }), root);
  try {
    await pause(30);
    const field = root.querySelector('textarea')!;
    const type = async (text: string) => {
      field.value = text;
      field.dispatchEvent(new InputEvent('input', { bubbles: true }));
      await pause(300);
    };
    await type('/');
    const foot = root.querySelector<HTMLButtonElement>('#mention-all');
    ok(foot, 'the command list ends with its footer row');
    equal(foot!.textContent?.trim(), t('composer.allCommands'), 'the footer names all commands');
    foot!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    equal(opened, 1, 'a click on the footer opens the palette in command mode');
    await type('/');
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    equal(root.querySelector('#mention-all')?.classList.contains('on'), true, 'the arrow key reaches the footer row');
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    equal(opened, 2, 'Enter on the footer opens the palette in command mode');
    equal(root.querySelector('#mention-all'), null, 'the list closes behind it');
  } finally {
    document.removeEventListener(PALETTE_COMMANDS, onOpen);
    dispose();
    root.remove();
  }
});
