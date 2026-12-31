import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type BackgroundCommand, type Message, type RunAppView } from '../../ui/api.ts';
import { t, useLanguage } from '../../ui/i18n.ts';
import { Terminal } from '../../ui/Terminal.tsx';
import { allowedLink, PENDING_MAX } from '../../ui/terminal-flow.ts';
import type { TerminalHeard, TerminalLink } from '../../ui/terminal-link.ts';
import { composeRuns } from '../../ui/terminal-runs.ts';
import { check, deepEqual, equal, ok } from './check.ts';

// The terminal batches output on a frame and the emulator paints it on another.
function painted(host: HTMLElement, text: string) {
  return new Promise<void>((resolve, reject) => {
    const observer = new MutationObserver(checkRows);
    const timeout = setTimeout(() => {
      observer.disconnect();
      reject(new Error(`The terminal did not paint "${text}"`));
    }, 4000);
    function checkRows() {
      if (!host.querySelector('.xterm-rows')?.textContent?.includes(text)) return;
      clearTimeout(timeout);
      observer.disconnect();
      resolve();
    }
    observer.observe(host, { subtree: true, childList: true, characterData: true });
    checkRows();
  });
}

const command = (id: string, over: Partial<BackgroundCommand> = {}): BackgroundCommand => ({ id, conversationId: 'term', vendor: 'codex', command: 'npm test', started: 1, output: 'ok', state: 'done', stoppable: false, ...over });
const reply = (over: Partial<Message> = {}): Message => ({ id: 'r', role: 'assistant', at: 1_000, text: 'done', ...over });

check('terminal tab: the runs are composed from the server, the newest checks and the conversation\'s commands', () => {
  const running: RunAppView = { phase: 'running', url: 'http://localhost:5173/' };
  const rows = composeRuns({
    view: running, output: 'ready', command: 'npm run dev', since: 5_000,
    messages: [reply({ checks: { state: 'failed', passed: 1, failed: [{ command: 'npm test' }] } }), reply({ id: 's', at: 9_000, checks: { state: 'passed', passed: 3 } })],
    background: [command('a', { started: 1 }), command('b', { started: 2, state: 'failed' })],
  });
  deepEqual(rows.map((row) => [row.id, row.state]), [['server', 'running'], ['checks', 'passed'], ['ai', 'failed']]);
  equal(rows[0].command, 'npm run dev');
  equal(rows[1].at, 9_000, 'the top says the state now, the older failure stays in the history');
  equal(rows[2].count, 2);
  deepEqual(composeRuns({ view: { phase: 'idle' }, output: '', command: '', since: 0, messages: [], background: [] }), [], 'a conversation that ran nothing lists nothing');
  deepEqual(composeRuns({ view: { phase: 'idle' }, output: '', command: '', since: 0, messages: [reply({ checks: { state: 'passed', passed: 0 } })], background: [] }), [], 'a pass that had nothing to check is no run');
  equal(composeRuns({ view: { phase: 'idle' }, output: 'old lines', command: 'npm run dev', since: 1, messages: [], background: [] })[0].state, 'stopped', 'an ended server keeps its last lines');
  equal(composeRuns({ view: undefined, output: '', command: '', since: 0, messages: [], background: [command('r', { state: 'running', stoppable: true })] })[0].state, 'running');
});

check('terminal tab: lists the runs, shows the chosen output read-only and stops the server by its Stop', async () => {
  useLanguage('en');
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  const host = document.createElement('div');
  document.body.append(host);
  const before = { runAppStatus: api.runAppStatus, runAppOutput: api.runAppOutput, runAppStop: api.runAppStop, stopBackground: api.stopBackground };
  const stopped: string[] = [];
  api.runAppStatus = async () => ({ phase: 'running', url: 'http://localhost:5173/' });
  api.runAppOutput = async () => ({ text: '<script>alert(1)</script>\nVITE ready', since: Date.now() - 60_000, command: 'npm run dev' });
  api.runAppStop = async (id) => { stopped.push(id); return { phase: 'stopping' }; };
  api.stopBackground = async () => {};
  const opened: string[] = [];
  const dispose = render(() => createComponent(Terminal, {
    conversationId: 'term',
    messages: [reply({ checks: { state: 'failed', passed: 2, failed: [{ command: 'npm run lint', lines: ['a.ts:3 unused import'] }] } })],
    background: [command('mine', { state: 'running', stoppable: true }), command('other', { conversationId: 'elsewhere' })],
    onPreview: async (url) => opened.push(url) > 0,
  }), host);
  try {
    await settle();
    const rows = [...host.querySelectorAll<HTMLButtonElement>('.term-run')];
    equal(rows.length, 3);
    ok(rows[0].getAttribute('aria-label')!.startsWith('npm run dev, ' + t('terminal.state.running')), 'each run has a name and a state for a screen reader');
    equal(rows[0].getAttribute('aria-current'), 'true', 'the server is chosen first');
    const out = host.querySelector('.term-output')!;
    equal(out.querySelector('script'), null, 'output is plain text');
    ok(out.textContent!.includes('VITE ready'));
    ok(host.textContent!.includes(t('terminal.readOnly')));
    equal(host.querySelector('.term-detail input, .term-detail textarea'), null, 'a run of Faber takes no typing');
    host.querySelector<HTMLButtonElement>('.term-actions .btn:not(.ghost)')!.click();
    deepEqual(opened, ['http://localhost:5173/'], 'Open preview hands the address to the browser tab');
    host.querySelector<HTMLButtonElement>('.term-actions .btn.ghost')!.click();
    await settle();
    deepEqual(stopped, ['term']);
    const again = () => [...host.querySelectorAll<HTMLButtonElement>('.term-run')];
    again()[1].click();
    await settle();
    ok(host.querySelector('.term-output')!.textContent!.includes('a.ts:3 unused import'), 'a failed check shows its first lines');
    equal(host.querySelector('.term-actions'), null, 'Stop server only belongs to the server');
    again()[2].click();
    await settle();
    equal(host.querySelectorAll('.term-ai li').length, 1, 'only this conversation\'s commands');
    equal(host.querySelectorAll('.command-stop').length, 1);
  } finally {
    dispose(); host.remove(); Object.assign(api, before);
  }
});

check('terminal tab: the interactive terminal loads its emulator on demand, types, pastes plain text, repaints and lets go of everything', async () => {
  useLanguage('en');
  const settle = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
  const host = document.createElement('div');
  // The test app's root fills the viewport. An offscreen xterm suspends rendering after its first paint.
  host.style.cssText = 'position: fixed; inset: 0 auto auto 0; width: 640px; height: 480px';
  document.body.append(host);
  const before = { runAppStatus: api.runAppStatus, runAppOutput: api.runAppOutput };
  api.runAppStatus = async () => ({ phase: 'idle' });
  api.runAppOutput = async () => ({ text: '', since: 0, command: '' });
  const calls: string[] = [];
  const typed: string[] = [];
  let listener: ((heard: TerminalHeard) => void) | undefined;
  let listening = 0;
  let alive = false;
  const link: TerminalLink = {
    open: async (id, cols, rows) => { calls.push(`open ${id} ${cols > 0 && rows > 0 ? 'sized' : 'unsized'}`); alive = true; return { shell: 'PowerShell', cwd: 'x', replay: 'earlier output\r\n', fresh: true }; },
    write: async (_id, data) => { typed.push(data); },
    resize: async () => {},
    detach: async (id) => { calls.push(`detach ${id}`); },
    close: async (id) => { calls.push(`close ${id}`); alive = false; },
    status: async () => alive,
    hear: async (next) => { listener = next; listening++; return () => { listening--; listener = undefined; }; },
  };
  const dispose = render(() => createComponent(Terminal, { conversationId: 'term', messages: [], background: [], onPreview: async () => true, link, windows: true, settings: { shell: 'auto', fontSize: 13, scrollback: 500 } }), host);
  try {
    await settle();
    equal(host.querySelector('.xterm'), null, 'no emulator exists before the person opens the terminal');
    equal(calls.length, 0, 'the tab alone opens nothing');
    host.querySelector<HTMLButtonElement>('.term-open')!.click();
    await painted(host, 'earlier output');
    ok(host.querySelector('.xterm') !== null, 'the emulator appears once the person opens the terminal');
    deepEqual(calls, ['open term sized']);
    equal(listening, 1);
    const rows = () => host.querySelector('.xterm-rows')?.textContent ?? '';
    ok(rows().includes('earlier output'), 'the replay of what it printed is repainted');
    listener!({ type: 'data', id: 'term', data: 'hello from the shell\r\n' });
    listener!({ type: 'data', id: 'other', data: 'not mine\r\n' });
    await painted(host, 'hello from the shell');
    ok(!rows().includes('not mine'), "another conversation's output is ignored");
    const input = host.querySelector<HTMLTextAreaElement>('.xterm-helper-textarea')!;
    equal(input.getAttribute('aria-label'), t('terminal.inputName'), 'the input has an accessible name');
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', keyCode: 65, bubbles: true, cancelable: true }));
    await settle();
    ok(typed.join('').includes('a'), 'a typed key reaches the shell');
    const data = new DataTransfer();
    data.setData('text/plain', 'pa\u001bste');
    host.querySelector('.term-emulator')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    await settle();
    ok(typed.join('').includes('paste') && !typed.join('').includes('\u001b'), 'a paste is plain text: no escape character reaches the shell');
    listener!({ type: 'exit', id: 'term', code: 0 });
    await painted(host, 'ended');
    ok(host.querySelector('.term-open') !== null, 'the person can open it again');
    host.querySelector<HTMLButtonElement>('.term-open')!.click();
    await settle(400);
    host.querySelector<HTMLButtonElement>('.term-shell .btn.ghost')!.click();
    await settle();
    ok(calls.includes('close term'), 'Close terminal asks the engine to end the tree');
    equal(host.querySelector('.xterm'), null, 'closing takes the emulator away');
    equal(listening, 0, 'closing releases the listener');
  } finally {
    dispose(); host.remove(); Object.assign(api, before);
  }
  ok(calls.some((c) => c.startsWith('detach')), 'letting go of the emulator tells the engine the screen is gone, not the shell');
});

check('terminal tab: a terminal left open is found again on coming back, and choosing it repaints its output', async () => {
  useLanguage('en');
  const settle = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
  const host = document.createElement('div');
  host.style.cssText = 'position: fixed; inset: 0 auto auto 0; width: 640px; height: 480px';
  document.body.append(host);
  const before = { runAppStatus: api.runAppStatus, runAppOutput: api.runAppOutput };
  api.runAppStatus = async () => ({ phase: 'idle' });
  api.runAppOutput = async () => ({ text: '', since: 0, command: '' });
  const calls: string[] = [];
  const link: TerminalLink = {
    open: async (id) => { calls.push(`open ${id}`); return { shell: 'PowerShell', cwd: 'x', replay: 'what it printed before\r\n', fresh: false }; },
    write: async () => {}, resize: async () => {}, detach: async () => {}, close: async () => {},
    status: async () => true,
    hear: async () => () => {},
  };
  const dispose = render(() => createComponent(Terminal, { conversationId: 'back', messages: [], background: [], onPreview: async () => true, link, windows: true }), host);
  try {
    await settle();
    equal(host.querySelector('.xterm'), null, 'coming back shows the list first, with no emulator');
    const rows = [...host.querySelectorAll<HTMLButtonElement>('.term-list .term-run')];
    rows[rows.length - 1].click();
    await settle(400);
    ok(host.querySelector('.xterm') !== null, 'choosing the open terminal mounts the emulator');
    ok((host.querySelector('.xterm-rows')?.textContent ?? '').includes('what it printed before'), 'its output is repainted');
    deepEqual(calls, ['open back']);
  } finally {
    dispose(); host.remove(); Object.assign(api, before);
  }
});

check('terminal tab: asked for by name, the person gets their terminal and not one more button', async () => {
  useLanguage('en');
  const settle = (ms = 400) => new Promise((resolve) => setTimeout(resolve, ms));
  const before = { runAppStatus: api.runAppStatus, runAppOutput: api.runAppOutput };
  api.runAppStatus = async () => ({ phase: 'idle' });
  api.runAppOutput = async () => ({ text: '', since: 0, command: '' });
  try {
    for (const running of [false, true]) {
      const host = document.createElement('div');
      host.style.cssText = 'position: fixed; inset: 0 auto auto 0; width: 640px; height: 480px';
      document.body.append(host);
      const calls: string[] = [];
      const link: TerminalLink = {
        open: async (id) => { calls.push(`open ${id}`); return { shell: 'PowerShell', cwd: 'x', replay: '', fresh: !running }; },
        write: async () => {}, resize: async () => {}, detach: async () => {}, close: async () => {},
        status: async () => running,
        hear: async () => () => {},
      };
      const [wanted, want] = createSignal(true);
      const dispose = render(() => createComponent(Terminal, { conversationId: 'asked', messages: [], background: [], onPreview: async () => true, link, windows: true, get wanted() { return wanted(); }, onWanted: () => want(false) }), host);
      try {
        await settle();
        ok(host.querySelector('.xterm') !== null, 'the terminal is on screen');
        deepEqual([calls, wanted()], [['open asked'], false], 'opened once, and the asking is spent');
      } finally {
        dispose(); host.remove();
      }
    }
  } finally {
    Object.assign(api, before);
  }
});

check('terminal tab: a failed open releases the emulator and its listener', async () => {
  const { mountShell } = await import('../../ui/TerminalScreen.tsx');
  const host = document.createElement('div');
  document.body.append(host);
  let listening = false;
  const link: TerminalLink = {
    open: async () => { throw new Error('open failed'); },
    hear: async () => { listening = true; return () => { listening = false; }; },
    write: async () => {}, resize: async () => {}, detach: async () => {}, close: async () => {}, status: async () => false,
  };
  try {
    const failure = await mountShell(host, {
      link, conversationId: 'failed', windows: true, fontSize: 14, scrollback: 5000, onExit: () => {},
    }).then(() => '', (err: Error) => err.message);
    equal(failure, 'open failed');
    equal(listening, false, 'the engine listener was released');
    equal(host.querySelector('.xterm'), null, 'no abandoned emulator remains');
  } finally {
    host.remove();
  }
});

check('terminal tab: a link in the output opens only as a web page', () => {
  equal(allowedLink('https://example.org/a?b=1'), 'https://example.org/a?b=1');
  equal(allowedLink('http://localhost:5173/'), 'http://localhost:5173/');
  for (const uri of ['file:///C:/Windows/System32/calc.exe', 'javascript:alert(1)', 'ms-settings:privacy', 'vscode://file/x', 'data:text/html,hi', '//host/share', 'C:/x.exe', 'not a link', '']) {
    equal(allowedLink(uri), undefined, `${uri} never opens`);
  }
});

check('terminal tab: output piled up past the cap is dropped whole and the engine\'s replay is painted again, never a cut of it', async () => {
  useLanguage('en');
  const settle = (ms = 120) => new Promise((resolve) => setTimeout(resolve, ms));
  const host = document.createElement('div');
  host.style.cssText = 'position: fixed; inset: 0 auto auto 0; width: 640px; height: 480px';
  document.body.append(host);
  const before = { runAppStatus: api.runAppStatus, runAppOutput: api.runAppOutput };
  api.runAppStatus = async () => ({ phase: 'idle' });
  api.runAppOutput = async () => ({ text: '', since: 0, command: '' });
  let opens = 0;
  let listener: ((heard: TerminalHeard) => void) | undefined;
  const link: TerminalLink = {
    open: async () => ({ shell: 'PowerShell', cwd: 'x', replay: opens++ ? 'the replay after the flood\r\n' : 'first replay\r\n', fresh: opens === 1 }),
    write: async () => {}, resize: async () => {}, detach: async () => {}, close: async () => {},
    status: async () => false,
    hear: async (next) => { listener = next; return () => { listener = undefined; }; },
  };
  const dispose = render(() => createComponent(Terminal, { conversationId: 'flood', messages: [], background: [], onPreview: async () => true, link, windows: true }), host);
  try {
    await settle();
    host.querySelector<HTMLButtonElement>('.term-open')!.click();
    await painted(host, 'first replay');
    const rows = () => host.querySelector('.xterm-rows')?.textContent ?? '';
    ok(rows().includes('first replay'));
    // Five chunks in one turn, before a frame can draw any of them, are more than the screen holds.
    for (let n = 0; n < 5; n++) listener!({ type: 'data', id: 'flood', data: `\u001b]0;${'t'.repeat(PENDING_MAX / 4)}` });
    await painted(host, 'the replay after the flood');
    equal(opens, 2, 'the replay was read again');
    ok(rows().includes('the replay after the flood'), 'the screen shows what the engine kept');
    ok(!rows().includes('first replay'), 'the emulator was reset, not written over');
    listener!({ type: 'data', id: 'flood', data: 'and then more\r\n' });
    await painted(host, 'and then more');
  } finally {
    dispose(); host.remove(); Object.assign(api, before);
  }
});

check('terminal tab: with nothing to show, the panel says what it is for and offers the shell once', async () => {
  const settle = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));
  const before = { runAppStatus: api.runAppStatus, runAppOutput: api.runAppOutput };
  api.runAppStatus = async () => ({ phase: 'idle' });
  api.runAppOutput = async () => ({ text: '', since: 0, command: '' });
  let asked = 0;
  const link: TerminalLink = {
    open: async () => { asked++; throw new Error('The shell could not start'); },
    write: async () => {}, resize: async () => {}, detach: async () => {}, close: async () => {}, status: async () => false,
    hear: async () => () => {},
  };
  const failed = async (host: HTMLElement) => {
    for (let tries = 0; tries < 100 && !host.querySelector('[role="alert"]'); tries++) await settle(40);
    return host.querySelector('[role="alert"]')?.textContent ?? '';
  };
  try {
    // The longest language in the narrowest panel, then the same failure in a conversation that already ran something.
    for (const messages of [[], [reply({ checks: { state: 'passed', passed: 3 } })]]) {
      useLanguage('de');
      const host = document.createElement('div');
      host.className = 'dock-panel';
      host.style.cssText = 'position:fixed;left:0;top:0;width:460px;height:420px';
      document.body.append(host);
      const dispose = render(() => createComponent(Terminal, { conversationId: 'blank', messages, background: [], onPreview: async () => true, link, windows: true }), host);
      try {
        await settle();
        const opener = () => [...host.querySelectorAll<HTMLButtonElement>('button')].filter((button) => button.textContent!.includes(t('terminal.openShell', { shell: 'PowerShell' })));
        equal(opener().length, 1, 'one button opens the shell');
        const detail = host.querySelector<HTMLElement>('.term-detail')!;
        if (!messages.length) {
          ok(detail.contains(opener()[0]!), 'it is in the empty panel, not in a corner');
          ok(detail.textContent!.includes(t('terminal.empty')) && detail.querySelector('svg'), 'under what the panel is for');
          ok(detail.scrollWidth <= detail.clientWidth && detail.scrollHeight <= detail.clientHeight, 'and it fits');
          const [inner, outer] = [opener()[0]!.getBoundingClientRect(), detail.getBoundingClientRect()];
          ok(Math.abs(inner.left - outer.left - (outer.right - inner.right)) < 2, 'centred');
        }
        for (const named of host.querySelectorAll('[aria-labelledby]')) ok(host.querySelector(`#${named.getAttribute('aria-labelledby')}`), `${named.getAttribute('aria-labelledby')} names something on the page`);
        const times = asked;
        opener()[0]!.click();
        ok((await failed(host)).includes('The shell could not start'), 'a shell that did not start says why');
        equal(asked, times + 1);
        equal(host.querySelectorAll('[role="alert"]').length, 1, 'once');
        equal(opener().length, 1, 'and can be tried again');
      } finally { dispose(); host.remove(); }
    }
  } finally { Object.assign(api, before); useLanguage('en'); }
});

check('terminal tab: what is selected shows in a light look', async () => {
  useLanguage('en');
  const root = document.documentElement, kept = root.style.cssText;
  root.style.setProperty('--s1', '#ecf0ea');
  root.style.setProperty('--accent', '#28604f');
  root.style.setProperty('--accent-soft', 'color-mix(in srgb,#28604f 11%,transparent)');
  const host = document.createElement('div');
  host.style.cssText = 'position: fixed; inset: 0 auto auto 0; width: 640px; height: 480px';
  document.body.append(host);
  const before = { runAppStatus: api.runAppStatus, runAppOutput: api.runAppOutput };
  api.runAppStatus = async () => ({ phase: 'idle' });
  api.runAppOutput = async () => ({ text: '', since: 0, command: '' });
  const link: TerminalLink = {
    open: async () => ({ shell: 'PowerShell', cwd: 'x', replay: 'words to select\r\n', fresh: true }),
    write: async () => {}, resize: async () => {}, detach: async () => {}, close: async () => {}, status: async () => true, hear: async () => () => {},
  };
  const dispose = render(() => createComponent(Terminal, { conversationId: 'light', messages: [], background: [], onPreview: async () => true, link, windows: true, settings: { shell: 'auto', fontSize: 13, scrollback: 500 } }), host);
  try {
    await new Promise((resolve) => setTimeout(resolve, 120));
    host.querySelector<HTMLButtonElement>('.term-open')!.click();
    await painted(host, 'words to select');
    const sheet = [...host.querySelectorAll('style')].map((style) => style.textContent).join('');
    const shade = /\.xterm-selection div[^}]*background-color:\s*#([0-9a-f]{6})/.exec(sheet)?.[1];
    ok(shade, 'the emulator says how it shades a selection');
    // The ground's green is f0: a shade a person can see is well away from it.
    ok(0xf0 - parseInt(shade.slice(2, 4), 16) > 25, `#${shade} can hardly be told from the ground`);
  } finally {
    dispose(); host.remove(); Object.assign(api, before); root.style.cssText = kept;
  }
});

