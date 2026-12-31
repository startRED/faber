import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { Asks } from '../../ui/Ask.tsx';
import { visible } from '../../ui/PermissionDetails.tsx';
import { check, equal, ok } from './check.ts';
import { t } from '../../ui/i18n.ts';

check('permission cards: PowerShell shows its command and the reason without JSON', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => createComponent(Asks, {
    conversationId: 'card', turnId: 'turn', permissions: [{ requestId: 'r', tool: 'PowerShell', input: { command: 'Get-ChildItem -LiteralPath .', description: 'Read the project folders' } }],
  }), root);
  try {
    equal(root.querySelector('b')?.textContent, t('ask.command'));
    equal(root.querySelector('pre')?.textContent, 'Get-ChildItem -LiteralPath .');
    ok(root.textContent?.includes('Read the project folders'));
  } finally { dispose(); root.remove(); }
});

check('permission cards: edits expose every proposed line without hiding them from assistive technology', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => createComponent(Asks, {
    conversationId: 'edit', turnId: 'turn', permissions: [{ requestId: 'r', tool: 'Edit', input: { file_path: 'ui/title.ts', old_string: 'old title', new_string: 'new title' } }],
  }), root);
  try {
    ok(root.querySelector('.permission-diff')?.textContent?.includes('old title'));
    ok(root.querySelector('.permission-diff')?.textContent?.includes('new title'));
    equal(root.querySelector('.permission-diff')?.getAttribute('aria-hidden'), null);
  } finally { dispose(); root.remove(); }
});

check('permission cards: a native command keeps its reason and folder visible', () => {
  const root = document.createElement('div'); document.body.append(root);
  const dispose = render(() => createComponent(Asks, { conversationId:'c', turnId:'t', permissions:[{requestId:'r',tool:'command',input:{command:'git status --short',cwd:'C:/Project with spaces',reason:'Read local changes'}}] }), root);
  try {
    equal(root.querySelector('.permission-body')?.textContent, 'git status --short');
    ok(root.textContent?.includes('Read local changes'));
    ok(root.textContent?.includes('C:/Project with spaces'));
    equal(root.querySelector('textarea'), null, 'the native protocol cannot carry a decline reason');
  } finally { dispose(); root.remove(); }
});

check('permission cards: the program Codex runs a command through stands apart from it, and nothing is left out', () => {
  const command = String.raw`"C:\Program Files\PowerShell\7\pwsh.exe" -Command "git status --short; Remove-Item 'old.txt'"`;
  for (const [line, apart] of [[command, true], [command.replace(' -Command', ' -NoProfile -Command'), true], [command.replace(' -Command', ' -EncodedCommand'), false], ['npm test', false], [String.raw`"C:\tools\other.exe" -Command "x"`, false]] as const) {
    const root = document.createElement('div'); document.body.append(root);
    const dispose = render(() => createComponent(Asks, { conversationId:'c', turnId:'t', permissions:[{requestId:'r',tool:'command',input:{command:line}}] }), root);
    try {
      equal(root.querySelector('.permission-body')?.textContent, line, 'the whole line, as it runs');
      const launcher = root.querySelector<HTMLElement>('.permission-launcher');
      equal(!!launcher, apart);
      if (launcher) { ok(!launcher.textContent?.includes('git')); equal(getComputedStyle(launcher).display, 'block'); }
    } finally { dispose(); root.remove(); }
  }
});

check('permission cards: a connected tool shows its server, tool and inspectable arguments', () => {
  const root = document.createElement('div'); document.body.append(root);
  const dispose = render(() => createComponent(Asks, { conversationId:'c', turnId:'t', permissions:[{requestId:'r',tool:'mcp__calendar__create_event',input:{title:'Design review'}}] }), root);
  try {
    equal([...root.querySelectorAll('dd')].map(d=>d.textContent).join('|'), 'calendar|create_event');
    ok(root.querySelector('details pre')?.textContent?.includes('Design review'));
  } finally { dispose(); root.remove(); }
});

check('permission cards: network destination is visible without a command', () => {
  const root = document.createElement('div'); document.body.append(root);
  const dispose = render(() => createComponent(Asks, { conversationId:'c', turnId:'t', permissions:[{requestId:'r',tool:'command',input:{networkApprovalContext:{host:'upload.example.com',protocol:'https'}}}] }), root);
  try { ok(root.querySelector('.permission-body')?.textContent?.includes('upload.example.com')); } finally { dispose(); root.remove(); }
});

check('permission cards: command arguments retain their boundaries', () => {
  const root = document.createElement('div'); document.body.append(root);
  const dispose = render(() => createComponent(Asks, { conversationId:'c', turnId:'t', permissions:[{requestId:'r',tool:'command',input:{command:['rm','-rf','/tmp/keep me','','a"b']}}] }), root);
  try { equal(root.querySelector('.permission-body')?.textContent, 'rm -rf "/tmp/keep me" "" "a\\"b"'); } finally { dispose(); root.remove(); }
});

check('permission cards: connected-tool arguments are visible and bounded', () => {
  const root = document.createElement('div'); document.body.append(root);
  const dispose = render(() => createComponent(Asks, { conversationId:'c', turnId:'t', permissions:[{requestId:'r',tool:'mcp__database__query',input:{sql:'DROP TABLE customers;'}}] }), root);
  try { ok(root.querySelector('.permission-body')?.textContent?.includes('DROP TABLE customers;')); } finally { dispose(); root.remove(); }
});

check('permission cards: long tool arguments have a visible continuation marker', () => {
  const root = document.createElement('div'); document.body.append(root);
  const dispose = render(() => createComponent(Asks, { conversationId:'c', turnId:'t', permissions:[{requestId:'r',tool:'mcp__database__query',input:{sql:'x'.repeat(1200)+'TAIL'}}] }), root);
  try { ok(root.querySelector('.permission-body')?.textContent?.includes(t('ask.more'))); ok(!root.querySelector('.permission-body')?.textContent?.includes('TAIL')); ok(root.querySelector('details pre')?.textContent?.includes('TAIL')); } finally { dispose(); root.remove(); }
});

check('permission cards: controls are visible in the preview and request details', () => {
  const root = document.createElement('div'); document.body.append(root);
  const dispose = render(() => createComponent(Asks, { conversationId:'c', turnId:'t', permissions:[{requestId:'r',tool:'PowerShell',input:{command:'report\u202etxt.exe',reason:'why\u2066here'}}] }), root);
  try { ok(root.querySelector('.permission-body')?.textContent?.includes('<U+202E>')); ok(root.querySelector('.permission-raw pre')?.textContent?.includes('<U+202E>')); ok(root.querySelector('.permission-reason')?.textContent?.includes('<U+2066>')); } finally { dispose(); root.remove(); }
});

check('permission cards: a multi-line command keeps its line breaks and tabs', () => {
  const root = document.createElement('div'); document.body.append(root);
  const dispose = render(() => createComponent(Asks, { conversationId:'c', turnId:'t', permissions:[{requestId:'r',tool:'Bash',input:{command:'cd x\n\tls'}}] }), root);
  try { equal(root.querySelector('.permission-body')?.textContent, 'cd x\n\tls'); } finally { dispose(); root.remove(); }
});

check('permission cards: the network host shows beside a command, and invisible or look-alike characters cannot hide', () => {
  const show = (permission: { tool: string; input: unknown }) => {
    const root = document.createElement('div'); document.body.append(root);
    const dispose = render(() => createComponent(Asks, { conversationId:'c', turnId:'t', permissions:[{ requestId:'r', ...permission }] }), root);
    const body = root.querySelector('.permission-body')?.textContent ?? '';
    dispose(); root.remove();
    return body;
  };
  ok(show({ tool:'command', input:{ command:['curl','https://alias.example'], networkApprovalContext:{ host:'upload.example.com', protocol:'https' } } }).includes('https://upload.example.com'));
  equal(show({ tool:'command', input:{ command:['rm','-rf',"'notes",'/home/a','backup\''] } }), `rm -rf "'notes" /home/a "backup'"`);
  ok(show({ tool:'command', input:{ command:['./git\u200b','status'] } }).includes('<U+200B>'));
  ok(show({ tool:'command', input:{ command:['rm','\u200f'] } }).includes('<U+200F>'));
  ok(show({ tool:'WebFetch', input:{ url:'https://\u0430pple.com/login' } }).includes('xn--'));
});

check('permission cards: a network host is shown in ASCII too, file changes name their files, and any other tool shows its target', () => {
  const show = (permission: { tool: string; input: unknown }) => {
    const root = document.createElement('div'); document.body.append(root);
    const dispose = render(() => createComponent(Asks, { conversationId:'c', turnId:'t', permissions:[{ requestId:'r', ...permission }] }), root);
    const body = [...root.querySelectorAll('.permission-body')].map((el) => el.textContent).join('|');
    dispose(); root.remove();
    return body;
  };
  ok(show({ tool:'command', input:{ networkApprovalContext:{ host:'\u0430pple.com', protocol:'https' } } }).includes('xn--'));
  ok(show({ tool:'command', input:{ command:['./git\u034f','status'] } }).includes('<U+034F>'));
  const files = show({ tool:'fileChange', input:{ changes:{ 'one.txt':{ add:{ content:'first' } }, 'two.txt':{ add:{ content:'second' } } } } });
  ok(files.includes('one.txt') && files.includes('two.txt'));
  ok(show({ tool:'Read', input:{ file_path:'C:/outside/private.txt' } }).includes('C:/outside/private.txt'));
});

check('permission cards: a native deletion reads as removed lines and default-ignorable characters are escaped', () => {
  const show = (permission: { tool: string; input: unknown }, selector: string) => {
    const root = document.createElement('div'); document.body.append(root);
    const dispose = render(() => createComponent(Asks, { conversationId:'c', turnId:'t', permissions:[{ requestId:'r', ...permission }] }), root);
    const body = root.querySelector(selector)?.textContent ?? '';
    dispose(); root.remove();
    return body;
  };
  ok(show({ tool:'fileChange', input:{ changes:{ 'important.txt':{ delete:{ content:'keep this' } } } } }, '.permission-diff').includes('− keep this'));
  ok(show({ tool:'command', input:{ command:['./git\u{e0100}','status'] } }, '.permission-body').includes('<U+E0100>'));
  ok(show({ tool:'command', input:{ command:['./git\u180f','status'] } }, '.permission-body').includes('<U+180F>'));
});

check('permission cards: a patch shows its moves, deletions, folder and new text, and offers Always only for files it lists', () => {
  const show = (input: unknown) => {
    const root = document.createElement('div'); document.body.append(root);
    const dispose = render(() => createComponent(Asks, { conversationId:'c', turnId:'t', permissions:[{ requestId:'r', tool:'fileChange', input }] }), root);
    const seen = { body: root.querySelector('.permission-body')?.textContent ?? '', diff: root.querySelector('.permission-diff')?.textContent ?? '', always: (root.textContent ?? '').includes(t('ask.always')) };
    dispose(); root.remove();
    return seen;
  };
  const plain = { path:'a.txt', kind:{ type:'update', move_path:null }, diff:'@@ -1 +1 @@\n-a\n+b' };
  const one = show({ changes:[plain] });
  equal(one.body, 'a.txt'); ok(one.always);
  for (const path of ['.git/hooks/pre-commit', 'C:\\a\\.git\\config', '.agents/x.md']) ok(!show({ changes:[{ ...plain, path }] }).always, path);
  ok(show({ changes:[{ ...plain, path:'.github/ci.yml' }] }).always);
  const more = show({ changes:[{ ...plain, kind:{ type:'update', move_path:'C:\\start\\b.txt' } }, { path:'old.txt', kind:{ type:'delete' }, diff:'gone' }, { path:'new.md', kind:{ type:'add' }, diff:'- item' }] });
  equal(more.body, 'a.txt → C:\\start\\b.txt\n− old.txt\nnew.md');
  ok(more.diff.includes('− gone') && more.diff.includes('+ - item'));
  for (const first of ['@@ -0,0 +1 @@', '--- a/new.sh']) ok(show({ changes:[{ path:'new.sh', kind:{ type:'add' }, diff:`${first}\n+harmless\nrun me` }] }).diff.includes('+ run me'), first);
  const folder = show({ changes:[plain], grantRoot:'C:\\work\\' });
  equal(folder.body, 'a.txt\nC:\\work\\*'); ok(!folder.always);
  for (const input of [{}, { changes:[] }, { changes:{ 'a.txt':{ add:{ content:'x' } } } }]) ok(!show(input).always);
});

check('permission cards: an address with look-alike letters shows its ASCII host whatever its slashes', () => {
  const show = (url: string) => {
    const root = document.createElement('div'); document.body.append(root);
    const dispose = render(() => createComponent(Asks, { conversationId:'c', turnId:'t', permissions:[{ requestId:'r', tool:'WebFetch', input:{ url } }] }), root);
    const body = root.querySelector('.permission-body')?.textContent ?? '';
    dispose(); root.remove();
    return body;
  };
  ok(show('https:///\u0430pple.com/login').includes('xn--'));
  ok(show('https:/\u0430pple.com/login').includes('xn--'));
  equal(show('https://apple.com/login'), 'https://apple.com/login');
});

check('permission cards: a retry without the sandbox says so and never offers to always allow', () => {
  for (const [tool, outsideSandbox, marked] of [['command', true, true], ['command', false, false], ['mcp__files__copy', true, false]] as const) {
    const root = document.createElement('div'); document.body.append(root);
    const dispose = render(() => createComponent(Asks, { conversationId:'c', turnId:'t', permissions:[{requestId:'r',tool,input:{command:'npm test',outsideSandbox}}] }), root);
    try {
      equal(root.querySelector('[data-testid="ask-unprotected"]')?.textContent, marked ? t('ask.unprotected') : undefined);
      equal([...root.querySelectorAll('.permission-actions button')].some((b) => b.textContent === t('ask.always')), !marked);
    } finally { dispose(); root.remove(); }
  }
});

check('permission cards: more permissions and a server\'s own question never offer to always allow, and hidden characters show in a question', () => {
  for (const tool of ['permissions', 'mcp__files__elicitation', 'Edit']) {
    const root = document.createElement('div'); document.body.append(root);
    const dispose = render(() => createComponent(Asks, { conversationId:'c', turnId:'t', permissions:[{requestId:'r',tool,input:{message:'Go on?',file_path:'C:\\repo\\.claude\\settings.json'}}] }), root);
    try {
      ok(![...root.querySelectorAll('.permission-actions button')].some((b) => b.textContent === t('ask.always')), tool);
    } finally { dispose(); root.remove(); }
  }
  equal(visible('Delete\u202E all'), 'Delete<U+202E> all');
  equal(visible('Ready \u26A0\uFE0F \u{1F468}\u200D\u{1F4BB}'), 'Ready \u26A0\uFE0F \u{1F468}\u200D\u{1F4BB}', 'an emoji made of several parts is one emoji');
});
