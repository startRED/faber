import { AUTOMATIONS } from '../../ui/Automatic.tsx';
import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import themes from '../../assets/themes.json';
import { api, type AppState, type Appearance, type CheckResult, type Look, type PermissionMode, type Project, type QuotaReading, type Settings as Saved, stricterPick, type Vendor, type VendorUsage } from '../../ui/api.ts';
import { App } from '../../ui/App.tsx';
import { AppearanceSection } from '../../ui/Appearance.tsx';
import { previewer } from '../../ui/appearance.ts';
import { PermissionChip } from '../../ui/Composer.tsx';
import { Mini } from '../../ui/FirstRun.tsx';
import { factory, failingPairs, groundColor, groundKey, normalizeHex, readings, sameChoices, shown } from '../../ui/draft.ts';
import { de } from '../../ui/locales/de.ts';
import { en, type Key } from '../../ui/locales/en.ts';
import { es } from '../../ui/locales/es.ts';
import { fr } from '../../ui/locales/fr.ts';
import { ptBR } from '../../ui/locales/pt-BR.ts';
import { ProjectsSection } from '../../ui/ProjectSettings.tsx';
import { t, useLanguage } from '../../ui/i18n.ts';
import { accountLine, seedQuotas, usageRows } from '../../ui/sidebar.ts';
import { forgetSection, SECTION_NAMES, Settings } from '../../ui/Settings.tsx';
import { SETTINGS_ROWS } from '../../ui/settings-index.ts';
import { closeShortcuts } from '../../ui/Shortcuts.tsx';
import { MovingTools } from '../../ui/MovingTools.tsx';
import { atSize } from './at-size.ts';
import { check, deepEqual, equal, frames, ok } from './check.ts';

check('R107: Settings names Chat and Projects and discloses the shared default', () => {
  ok(en['set.permissions'].includes('new conversations'), 'the row is the default each new conversation starts with');
  ok(en['set.permissionsAskBody'].includes('Chat and Projects'));
  ok(en['set.permissionsDontAskBody'].includes('Chat and Projects'));
  ok(en['set.chatFolderMore'].includes('first message'));
  ok(en['set.chatFolderMore'].includes('private folder'));
  ok(en['set.chatFolderMore'].includes('delete the conversation'));
  ok(en['set.chatFolderHint'].length < 50, 'the row keeps one short line');
});

check('settings: plain words explain automatic actions, saved search results and incomplete limits in every language', () => {
  equal(en['set.hooksBody'], 'Projects run their automatic actions');
  equal(ptBR['set.hooksBody'], 'Os projetos rodam as ações automáticas deles');
  equal(en['set.webSearch.cached'], 'Stored copy');
  equal(ptBR['set.webSearch.cached'], 'Cópia salva');
  equal(en['set.faberTrustHint'], 'The AI manages tools and web search without asking.');
  equal(ptBR['set.faberTrustHint'], 'A IA gerencia ferramentas e busca na web sem perguntar.');
  for (const [code, words] of Object.entries({ en, ptBR, es, fr, de })) {
    ok(!/CLI|hooks/i.test(words['set.hooksBody']), `${code}: the label says what runs`);
    ok(/hooks/i.test(words['set.hooksHint']) && /hooks/i.test(words['set.hooksMore']), `${code}: the tool's term is explained nearby`);
    ok(!/cache|caché/i.test(words['set.webSearch.cached']), `${code}: saved results have a plain name`);
    ok(!/[≥~+]/.test(words['quota.atLeast'] + words['quota.uncounted']), `${code}: uncertainty uses words`);
    for (const key of ['set.hooksHint', 'set.hooksLocked'] as const) ok(words[key].length <= 70, `${code}: ${key} fits the row`);
  }
});

check('R121: the risk and the credential limits of Do not ask are spelled out in Settings, not over every thread', () => {
  ok(!Object.keys(en).some((key) => key.startsWith('project.permissions')), 'no permission sentence is kept for the top of a conversation');
  const body = en['set.permissionsDontAskBody'];
  ok(!/is kept out|cannot be kept out|Codex cannot/.test(body), 'no claim that one tool is kept away from the sign-in folders');
  ok(!/sandbox|too broad|disabled/i.test(body), 'full access no longer describes a sandbox or disabled integrations');
  const ask = en['set.permissionsAskBody'];
  ok(ask.includes('ask the tools to stop and end the programs they started') && ask.includes('before changing a file') && ask.includes('plain reading commands'), ask);
  ok(ask.includes('except the ones you already allowed in the tool\x27s own settings'), 'Ask names what the tools\x27 own settings can pre-approve');
  ok(en['error.workingFolder'].includes('system files') && en['error.workingFolder'].includes('sign-in keys'));
});

check('the Full access text is a short list: every warning is its own short sentence, none dropped', () => {
  // Each point is found whole inside one sentence: what Full access does, the five warnings, what to do and what Stop does.
  const points = {
    en: [
      [/run commands and change files without asking/, /internet/],
      [/any folder you choose/, /except system and sign-in folders/],
      [/tools you have in Faber stay on/],
      [/page or file the AI reads could steer it/, /network without asking/],
      [/Codex and Claude Code can read and change your key folders/, /\.ssh/, /\.claude, \.codex/],
      [/Only the files that hold the AI tools. sign-in stay closed to Claude Code.s file tools/],
      [/Commands and Codex can still read them/],
      [/What Claude Code would still ask about/, /goes ahead without asking/],
      [/So, for anything you do not trust, pick “Ask for everything”/],
      [/Stop asks the tools to stop and ends the programs they started/],
    ],
    'pt-BR': [
      [/executam comandos e alteram arquivos sem perguntar/, /internet/],
      [/qualquer pasta que você escolher/, /exceto pastas do sistema e de login/],
      [/ferramentas que você tem no Faber continuam ativas/],
      [/página ou arquivo que a IA lê pode induzi-la/, /rede sem perguntar/],
      [/O Codex e o Claude Code podem ler e alterar suas pastas de chaves/, /\.ssh/, /\.claude, \.codex/],
      [/Só os arquivos de login das ferramentas de IA ficam fechados para as ferramentas de arquivo do Claude Code/],
      [/Comandos e o Codex ainda conseguem lê-los/],
      [/O que o Claude Code ainda perguntaria/, /segue sem perguntar/],
      [/Por isso, para o que não for de confiança, use “Pergunta tudo”/],
      [/Parar pede às ferramentas que parem e encerra os programas que elas iniciaram/],
    ],
  };
  for (const [lang, text] of [['en', en['set.permissionsDontAskBody']], ['pt-BR', ptBR['set.permissionsDontAskBody']]] as const) {
    const items = text.split('\n');
    ok(items.length >= 4, `${lang}: a short list, one point per line`);
    const sentences = items.flatMap((item) => item.split(/(?<=[.!?])\s+/));
    for (const s of sentences) ok(s.split(/\s+/).length <= 25, `${lang}: under 25 words: ${s}`);
    for (const point of points[lang]) ok(sentences.some((s) => point.every((p) => p.test(s))), `${lang}: ${point.join(' ')}`);
  }
});

const look = (over: Partial<Look> = {}): Look => ({
  vars: {},
  scheme: 'dark',
  motion: 'full',
  effects: { ambient: true, texture: true, glow: true },
  checks: [],
  notices: [],
  appearance: {
    base: 'sala',
    ground: 'sala',
    accent: '#f3f0e8',
    textFont: 'archivo',
    headingFont: 'narrow',
    textSize: 14,
    density: 1,
    corners: 1,
    motion: 'full',
    effects: { ambient: true, texture: true, glow: true },
  },
  ...over,
});

check('settings: no appearance is the factory look, and key order or an empty field changes nothing', () => {
  ok(sameChoices(undefined, factory()));
  ok(sameChoices({ base: 'sala', accent: '#abcdef', corners: 1 }, { corners: 1, accent: '#abcdef', base: 'sala' }));
  ok(sameChoices({ base: 'sala', accent: undefined }, { base: 'sala' }));
  ok(sameChoices({ base: 'sala', effects: { ambient: true, texture: false, glow: true } }, { effects: { glow: true, texture: false, ambient: true }, base: 'sala' }));
  equal(sameChoices({ base: 'sala' }, { base: 'oficina' }), false);
  equal(sameChoices({ base: 'sala', accent: '#abcdef' }, { base: 'sala' }), false);
  equal(sameChoices(undefined, { base: 'oficina' }), false);
});

check('settings: the controls show the draft over the last answer, and the answer fills in what the draft leaves out', () => {
  const answer = look();
  const own: Appearance = { base: 'sala', accent: '#123456', headingFont: undefined };
  const seen = shown(own, answer);
  equal(seen.accent, '#123456', 'the draft wins before its answer arrives');
  equal(seen.textFont, 'archivo', 'a field the draft leaves out shows what the look gives it');
  equal(seen.headingFont, 'narrow', 'an undefined field does not hide the look\'s own');
});

check('settings: the preview panel reads the three contrast pairs, and a failing pair blocks "Use this look"', () => {
  const pairs = [
    { a: 'ink', b: 'bg', ratio: 14.2, min: 7, pass: true },
    { a: 'ink-3', b: 'bg', ratio: 4.1, min: 4.5, pass: false },
    { a: 'accent', b: 'bg', ratio: 9, min: 3, pass: true },
    { a: 'ink-2', b: 's1', ratio: 6, min: 4.5, pass: true },
  ];
  const l = look({ checks: pairs });
  deepEqual(
    readings(l).map((r) => [r.id, r.pass]),
    [
      ['text', true],
      ['faint', false],
      ['accent', true],
    ],
  );
  equal(failingPairs(l), 'ink-3 / bg');
  equal(failingPairs(look({ checks: pairs.map((p) => ({ ...p, pass: true })) })), '');
  deepEqual(readings(look()), [], 'a look with no readings shows none');
});

check('settings: a typed colour is read as #rrggbb in lower case or refused', () => {
  equal(normalizeHex('#F0A030'), '#f0a030');
  equal(normalizeHex('f0a030'), '#f0a030');
  equal(normalizeHex(' #abc '), '#aabbcc');
  equal(normalizeHex('abc'), '#aabbcc');
  for (const bad of ['', '#', '#12', '#12345', '#1234567', 'red', '#gggggg', '#12 456']) equal(normalizeHex(bad), undefined, bad);
});

check('settings: every ground chip has a colour, taken from the theme or preset that uses it', () => {
  for (const id of themes['user-controls'].grounds) ok(/^(#|rgb|hsl|color-mix)/.test(groundColor(id)), `${id}: ${groundColor(id)}`);
});

check('settings: every look names the ground it reports, even High contrast, which keeps its own', () => {
  const controls = themes['user-controls'];
  for (const id of [...controls.themes, ...controls.presets]) {
    ok(groundKey(id) in en, `${id}: no words for ${groundKey(id)}`);
  }
  equal(groundKey('manha'), 'look.ground.manha');
  equal(groundKey('alto'), 'look.alto.name');
});

check('settings: the previewer hands the draft back with its answer, and only for the newest request', async () => {
  const calls: Array<(l: Look) => void> = [];
  const got: string[] = [];
  const ask = previewer(
    () => new Promise<Look>((resolve) => calls.push(resolve)),
    (_look, draft) => got.push(draft.base ?? ''),
    () => {},
  );
  const run = [ask({ base: 'sala' }), ask({ base: 'oficina' })];
  calls[0]!(look());
  calls[1]!(look());
  await Promise.all(run);
  deepEqual(got, ['oficina']);
});

const reading = (vendor: 'claude' | 'codex', window: string, used: number, resetsAt: number): QuotaReading => ({ vendor, window, used, resetsAt });

check('settings: usage lines are the short window first; an old reading keeps its name and loses its numbers; none gives one empty line', () => {
  const now = 1_000_000_000_000;
  const future = Math.floor(now / 1000) + 3600;
  const past = Math.floor(now / 1000) - 60;
  const quotas = seedQuotas([reading('claude', 'seven_day', 0.4, future), reading('claude', 'five_hour', 0.8, future), reading('claude', 'opus', 0.1, past), reading('codex', 'five_hour', 0.2, 0)]);
  deepEqual(usageRows(quotas, 'claude', now), [
    { window: 'five_hour', used: 0.8, resetsAt: future },
    { window: 'seven_day', used: 0.4, resetsAt: future },
    { window: 'opus' },
  ]);
  deepEqual(usageRows(quotas, 'codex', now), [{ window: 'five_hour', used: 0.2, resetsAt: 0 }], 'a reading with no reset time stands');
  deepEqual(usageRows({}, 'claude', now), [{}]);
});

check('settings: the new sections are written in every language, and the file hint, the locks and the privacy facts are not left in English', () => {
  const keys = [
    'set.group.you',
    'set.group.ai',
    'set.group.type',
    'set.advanced',
    'set.contrast',
    'set.file',
    'set.hooksHint',
    'set.hooksMore',
    'set.soundLine',
    'set.previewsMore',
    'set.faberTrust',
    'set.faberTrustHint',
    'set.faberTrustMore',
    'ask.self.install',
    'ask.self.line',
    'ask.self.once',
    'ask.self.always',
    'tool.catalogInstall',
    'set.chatFolderMore',
    'usage.details',
    'usage.pill.ok',
    'usage.pill.spare',
    'usage.pill.fast',
    'usage.pill.low',
    'usage.pill.out',
    'usage.pill.unknown',
    'notes.24.better',
    'set.notifyMe',
    'set.notifyHint',
    'set.playSound',
    'set.soundHint',
    'set.keepAwake',
    'set.resumeInterrupted',
    'set.resumeInterruptedHint',
    'set.resumeInterruptedMore',
    'set.autostart',
    'set.group.upkeep',
    'set.group.startup',
    'set.nav.shortcuts',
    'set.group.yourAis',
    'set.group.newChats',
    'set.group.copies',
    'set.group.yourProjects',
    'set.group.review',
    'set.acct.view',
    'set.previews',
    'set.previewsHint',
    'set.privacy',
    'set.connected',
    'set.notConnected',
    'usage.noReading',
    'usage.resets',
    'set.privacy.telemetry',
    'set.privacy.history',
    'set.privacy.logins',
    'set.preview',
    'set.previewPending',
    'set.previewApplied',
    'set.contrast.text',
    'set.contrast.faint',
    'set.contrast.accent',
    'set.lockedTitle',
    'set.saveFile',
    'set.openFile',
    'set.reset',
    'set.use',
    'look.effect.ambientHint',
    'look.effect.textureHint',
    'look.effect.glowHint',
  ] as const;
  const others = { 'pt-BR': ptBR, es, fr, de } as const;
  for (const key of keys) {
    ok(en[key] !== undefined, `en has ${key}`);
    for (const [code, messages] of Object.entries(others)) {
      ok(messages[key] !== undefined, `${code} has ${key}`);
      // A sentence copied from English into another language means nobody translated it.
      if (typeof en[key] === 'string' && String(en[key]).length > 24) ok(messages[key] !== en[key], `${code} ${key} is still English`);
    }
  }
});

// ---- the sections on a real page ----

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
/** Room for the short exit of what closes: a menu, a folded group or a row's long text stays in the page for it. */
const leave = () => new Promise((resolve) => setTimeout(resolve, 400));

/** Draws a component into the page, where the stylesheet applies, and takes it away again. */
function mount(view: () => ReturnType<typeof createComponent>) {
  const host = document.createElement('div');
  document.body.append(host);
  const stop = render(view, host);
  return {
    host,
    stop: () => {
      stop();
      host.remove();
    },
  };
}

type AppearanceProps = Parameters<typeof AppearanceSection>[0];
const section = (props: AppearanceProps) => mount(() => createComponent(AppearanceSection, props));
const useButton = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('.ap-bar .btn.primary')!;
const presetButton = (host: HTMLElement, id: string) => host.querySelector<HTMLButtonElement>(`[aria-labelledby="look-${id}-name"]`)!;
// What the shell sends for a settings file nobody changed: each default lives in the engine (`Settings::shown`), never here.
const SHOWN: Saved = { userHooks: false, permissions: 'dontAsk', notifications: true, notificationSound: true, keepAwake: true, resumeInterrupted: true, autostart: false };

check('the key: Privacy has the other-windows switch, off until saved on, and the programs out of reach are added and removed in every language at 720 px', async () => {
  const motion = document.documentElement.dataset.motion;
  document.documentElement.dataset.motion = 'none';
  try {
    for (const [language, words] of [['en', en], ['pt-BR', ptBR], ['es', es], ['fr', fr], ['de', de]] as const) {
      useLanguage(language);
      ok(words['set.otherWindowsHint'].length <= 70 && words['set.outOfReachHint'].length <= 70, `${language}: the hints fit the row`);
      const [saved, setSaved] = createSignal<Saved>({ seeOtherWindows: false, programsOutOfReach: ['keepass.exe', 'bitwarden.exe'] });
      const patches: Saved[] = [];
      let accept = true;
      const view = mount(() => createComponent(Settings, {
        look: look(), get saved() { return saved(); }, vendors: [], quotas: {}, now: 0, start: 'privacy',
        onClose: () => {}, onOpenSetup: () => {},
        onSave: async (patch) => { patches.push(patch); if (accept) setSaved({ ...saved(), ...patch }); return accept; },
      }));
      try {
        view.host.querySelector<HTMLElement>('.settings')!.style.cssText = 'position:fixed;inset:0;width:720px;height:700px';
        await tick();
        const key = view.host.querySelector<HTMLInputElement>('#set-other-windows-switch')!;
        ok(key, `${language}: Privacy has the key`);
        equal(key.getAttribute('role'), 'switch');
        equal(key.checked, false, `${language}: off by default`);
        ok(view.host.textContent?.includes(words['set.otherWindows']));
        key.click();
        await tick();
        deepEqual(patches.at(-1), { seeOtherWindows: true });
        equal(saved().seeOtherWindows, true);
        equal(key.checked, true);
        const input = view.host.querySelector<HTMLInputElement>('#out-of-reach')!;
        ok(input, `${language}: the list has its add field`);
        const form = input.closest('form')!;
        const add = form.querySelector<HTMLButtonElement>('button')!;
        const names = () => [...view.host.querySelectorAll('.out-of-reach li span')].map((span) => span.textContent);
        deepEqual(names(), ['keepass.exe', 'bitwarden.exe']);
        equal(add.disabled, true, 'nothing typed, nothing to add');
        input.value = 'Vault.exe';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        accept = false;
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await tick();
        equal(input.value, 'Vault.exe', 'a failed save keeps what was typed');
        deepEqual(saved().programsOutOfReach, ['keepass.exe', 'bitwarden.exe']);
        accept = true;
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await tick();
        deepEqual(patches.at(-1), { programsOutOfReach: ['keepass.exe', 'bitwarden.exe', 'Vault.exe'] });
        equal(input.value, '');
        equal(document.activeElement, input);
        const remove = view.host.querySelector<HTMLButtonElement>('.out-of-reach button')!;
        equal(remove.getAttribute('aria-label'), words['set.outOfReachRemove'].replace('{name}', 'keepass.exe'));
        equal(view.host.querySelector('.out-of-reach .btn.danger'), null, 'taking a program off the protected list is not the loudest thing on the page');
        equal(getComputedStyle(remove).boxShadow, 'none', 'at rest the button is quiet');
        remove.click();
        await tick();
        deepEqual(saved().programsOutOfReach, ['bitwarden.exe', 'Vault.exe']);
        setSaved({ ...saved(), programsOutOfReach: [] });
        await tick();
        equal(view.host.querySelector('.out-of-reach-empty')?.textContent, words['set.outOfReachEmpty'], `${language}: an emptied list says so`);
        setSaved({ ...saved(), programsOutOfReach: Array.from({ length: 100 }, (_, n) => `${n}-${'a'.repeat(100)}.exe`) });
        await tick();
        equal(input.disabled, true, 'a full list takes no more');
        const main = view.host.querySelector<HTMLElement>('.s-main')!;
        ok(main.scrollWidth <= main.clientWidth + 1, `${language}: long names do not overflow at 720 px`);
      } finally { view.stop(); }
    }
  } finally {
    document.documentElement.dataset.motion = motion;
    useLanguage('en');
  }
});

check('extensions: Settings > Browser has developer mode off by default, reload greyed until it is on, and a profile delete that asks twice', async () => {
  const motion = document.documentElement.dataset.motion;
  document.documentElement.dataset.motion = 'none';
  const deleteProfile = api.siteExtensionProfileDelete;
  let deletes = 0;
  api.siteExtensionProfileDelete = async () => void deletes++;
  try {
    for (const language of ['en', 'pt-BR', 'es', 'fr', 'de'] as const) {
      useLanguage(language);
      const [saved, setSaved] = createSignal<Saved>({ extensionDevMode: false, extensionReload: true });
      const patches: Saved[] = [];
      const view = mount(() => createComponent(Settings, {
        look: look(), get saved() { return saved(); }, vendors: [], quotas: {}, now: 0, start: 'browser', onClose: () => {}, onOpenSetup: () => {},
        onSave: async (patch) => (patches.push(patch), setSaved({ ...saved(), ...patch }), true),
      }));
      try {
        view.host.querySelector<HTMLElement>('.settings')!.style.cssText = 'position:fixed;inset:0;width:720px;height:700px';
        await tick();
        const dev = view.host.querySelector<HTMLInputElement>('#set-extension-dev-switch')!;
        const reload = view.host.querySelector<HTMLInputElement>('#set-extension-reload-switch')!;
        const remove = view.host.querySelector<HTMLButtonElement>('[data-opt="set-extension-profile"] button')!;
        ok(dev && reload && remove, `${language}: the three extension rows are on the Browser page`);
        equal(view.host.querySelector('#set-extension-dev-name')?.textContent?.trim(), { en, 'pt-BR': ptBR, es, fr, de }[language]['set.extensionDevMode']);
        deepEqual([dev.checked, reload.checked, reload.disabled, remove.disabled], [false, true, true, false], 'off by default; reload waits for it');
        remove.click();
        await tick();
        equal(deletes, 0, 'the first click only asks');
        equal(remove.textContent?.trim(), { en, 'pt-BR': ptBR, es, fr, de }[language]['set.extensionProfileDeleteConfirm']);
        remove.click();
        await tick();
        equal(deletes, 1, 'the second click deletes the profile');
        ok(view.host.querySelector('[data-opt="set-extension-profile"]')?.textContent?.includes({ en, 'pt-BR': ptBR, es, fr, de }[language]['set.extensionProfileDeleted']));
        dev.click();
        await tick();
        deepEqual(patches.at(-1), { extensionDevMode: true });
        deepEqual([reload.disabled, remove.disabled], [false, true], 'on: reload can change, the profile in use cannot be deleted');
        reload.click();
        await tick();
        deepEqual(patches.at(-1), { extensionReload: false });
        const card = view.host.querySelector('[data-opt="set-extension-profile"]')!;
        ok(card.scrollWidth <= card.clientWidth + 1, `${language}: the rows fit at 720 px`);
        deletes = 0;
      } finally { view.stop(); }
    }
  } finally {
    api.siteExtensionProfileDelete = deleteProfile;
    useLanguage('en');
    document.documentElement.dataset.motion = motion;
  }
});

check('blocked sites: Settings adds and removes saved hosts, retains failed edits and fits at 720 px in every language', async () => {
  const motion = document.documentElement.dataset.motion;
  document.documentElement.dataset.motion = 'none';
  try {
    for (const language of ['en', 'pt-BR', 'es', 'fr', 'de'] as const) {
      useLanguage(language);
      const [saved, setSaved] = createSignal<Saved>({});
      let accept = false;
      const view = mount(() => createComponent(Settings, {
        look: look(), get saved() { return saved(); }, vendors: [], quotas: {}, now: 0, start: 'browser', onClose: () => {}, onOpenSetup: () => {},
        onSave: async (patch) => { if (accept) setSaved({ ...saved(), ...patch }); return accept; },
      }));
      try {
        view.host.querySelector<HTMLElement>('.settings')!.style.cssText = 'position:fixed;inset:0;width:720px;height:700px';
        await tick();
        const input = view.host.querySelector<HTMLInputElement>('#blocked-host')!;
        ok(input, 'Browser exposes the blocked-sites field');
        const form = input.closest('form')!;
        const add = form.querySelector<HTMLButtonElement>('button')!;
        const remove = () => view.host.querySelector<HTMLButtonElement>('.blocked-hosts button')!;
        equal(input.maxLength, 253);
        equal(add.disabled, true);
        input.value = 'bank.example';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await tick();
        equal(input.value, 'bank.example', 'a failed save retains the edit');
        equal(saved().blockedHosts, undefined);
        accept = true;
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await tick();
        deepEqual(saved().blockedHosts, ['bank.example']);
        equal(input.value, '');
        equal(document.activeElement, input);
        ok(remove().getAttribute('aria-label')?.includes('bank.example'));
        const button = remove().getBoundingClientRect();
        // The row ends at the card.
        const next = remove().closest('.blocked-hosts')!.nextElementSibling;
        const end = next ? next.getBoundingClientRect().top : remove().closest('.st-card')!.getBoundingClientRect().bottom;
        const option = view.host.querySelector('[data-opt="set-blocked-hosts"]')!.getBoundingClientRect();
        ok(Math.abs((button.top - option.bottom) - (end - button.bottom)) <= 2, `${language}: the saved-host row has balanced vertical space`);
        remove().focus();
        accept = false;
        remove().click();
        await tick();
        deepEqual(saved().blockedHosts, ['bank.example'], 'a refused removal keeps the host');
        equal(document.activeElement, remove(), 'a refused removal restores keyboard focus');
        accept = true;
        remove().click();
        await tick();
        deepEqual(saved().blockedHosts, []);
        equal(document.activeElement, input, 'focus survives removal of its button');
        setSaved({ blockedHosts: Array.from({ length: 50 }, (_, n) => `${n}.${'a'.repeat(63)}.example`) });
        await tick();
        equal(input.disabled, true);
        equal(add.disabled, true);
        const main = view.host.querySelector<HTMLElement>('.s-main')!;
        ok(main.scrollWidth <= main.clientWidth + 1, `${language}: names and actions do not overflow at 720 px`);
        for (const button of view.host.querySelectorAll<HTMLButtonElement>('.blocked-hosts button')) {
          const rect = button.getBoundingClientRect();
          ok(rect.right <= 721 && rect.left >= 0, `${language}: Remove stays inside the window`);
        }
      } finally { view.stop(); }
    }
  } finally {
    useLanguage('en');
    forgetSection();
    if (motion === undefined) delete document.documentElement.dataset.motion;
    else document.documentElement.dataset.motion = motion;
  }
});

check('settings: notification switches show what the engine sends, save separately and restore a refused change without playing anything', async () => {
  const [saved, setSaved] = createSignal<Saved>(SHOWN);
  const patches: Saved[] = [];
  let accept = false;
  const view = mount(() => createComponent(Settings, {
    look: look(), get saved() { return saved(); }, vendors: [], quotas: {}, now: 0,
    start: 'notifications', onClose: () => {}, onOpenSetup: () => {},
    onSave: async (patch) => {
      patches.push(patch);
      if (accept) setSaved({ ...saved(), ...patch });
      return accept;
    },
  }));
  try {
    const notify = view.host.querySelector<HTMLInputElement>('#set-notify-switch')!;
    const sound = view.host.querySelector<HTMLInputElement>('#set-sound-switch')!;
    ok(notify && sound, 'two switches in Notifications and system');
    equal(notify.checked, true);
    equal(sound.checked, true);
    notify.click();
    equal(notify.checked, false, 'the switch moves before saving finishes');
    notify.click();
    equal(notify.checked, false, 'another press cannot race the pending save');
    await tick();
    equal(notify.checked, true, 'a refused save restores the switch');
    deepEqual(saved(), SHOWN);
    accept = true;
    notify.click();
    await tick();
    equal(notify.checked, false);
    equal(sound.checked, true, 'disabling notifications keeps the sound preference');
    sound.click();
    await tick();
    notify.click();
    await tick();
    deepEqual(saved(), { ...SHOWN, notifications: true, notificationSound: false });
    deepEqual(patches, [{ notifications: false }, { notifications: false }, { notificationSound: false }, { notifications: true }]);
  } finally { view.stop(); }
});

check('settings: keep-awake and autostart show what the engine sends, saving separately and restoring on refusal', async () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Windows' });
  const [saved, setSaved] = createSignal<Saved>(SHOWN);
  const patches: Saved[] = [];
  let accept = false;
  const view = mount(() => createComponent(Settings, {
    look: look(), get saved() { return saved(); }, vendors: [], quotas: {}, now: 0,
    onClose: () => {}, onOpenSetup: () => {},
    onSave: async (patch) => {
      patches.push(patch);
      if (accept) setSaved({ ...saved(), ...patch });
      return accept;
    },
  }));
  try {
    const resume = view.host.querySelector<HTMLInputElement>('#set-resume-interrupted-switch')!;
    const awake = view.host.querySelector<HTMLInputElement>('#set-awake-switch')!;
    const autostart = view.host.querySelector<HTMLInputElement>('#set-autostart-switch')!;
    ok(awake && autostart, 'the two system switches are there on Windows');
    equal(awake.checked, true);
    equal(resume.checked, true);
    equal(autostart.checked, false);
    awake.click();
    await tick();
    equal(awake.checked, true, 'a refused save restores the keep-awake switch');
    deepEqual(saved(), SHOWN);
    accept = true;
    awake.click();
    await tick();
    equal(awake.checked, false);
    resume.click();
    await tick();
    equal(resume.checked, false);
    autostart.click();
    await tick();
    equal(autostart.checked, true);
    deepEqual(saved(), { ...SHOWN, keepAwake: false, resumeInterrupted: false, autostart: true });
    deepEqual(patches, [{ keepAwake: false }, { keepAwake: false }, { resumeInterrupted: false }, { autostart: true }]);
  } finally {
    view.stop();
    if (original) Object.defineProperty(navigator, 'userAgent', original);
    else Reflect.deleteProperty(navigator, 'userAgent');
  }
});

check('settings: receive previews defaults off, saves on its own and is restored when the save is refused', async () => {
  const [saved, setSaved] = createSignal<Saved>({});
  const patches: Saved[] = [];
  let accept = false;
  const view = mount(() => createComponent(Settings, {
    look: look(), get saved() { return saved(); }, vendors: [], quotas: {}, now: 0,
    onClose: () => {}, onOpenSetup: () => {},
    onSave: async (patch) => {
      patches.push(patch);
      if (accept) setSaved({ ...saved(), ...patch });
      return accept;
    },
  }));
  try {
    const group = [...view.host.querySelectorAll<HTMLElement>('.st-group')].find((g) => g.querySelector('.st-title')?.textContent === en['set.group.upkeep']);
    ok(group, 'General has a Maintenance group');
    const previews = group!.querySelectorAll<HTMLInputElement>('input[role="switch"]');
    equal(previews.length, 1, 'one switch, no second way');
    equal(previews[0]!.checked, false, 'previews default off');
    previews[0]!.click();
    await tick();
    equal(previews[0]!.checked, false, 'a refused save restores the switch');
    accept = true;
    previews[0]!.click();
    await tick();
    equal(previews[0]!.checked, true);
    previews[0]!.click();
    await tick();
    equal(previews[0]!.checked, false, 'turning it off is saved too');
    deepEqual(patches, [{ previews: true }, { previews: true }, { previews: false }]);
  } finally { view.stop(); }
});

check('settings: everything Faber does alone has its own switch, on by default, and only the ones turned off are saved', async () => {
  const [saved, setSaved] = createSignal<Saved>({});
  const patches: Saved[] = [];
  let accept = true;
  const view = mount(() => createComponent(Settings, {
    look: look(), get saved() { return saved(); }, vendors: ['claude'], quotas: {}, now: 0,
    start: 'automatic', onClose: () => {}, onOpenSetup: () => {},
    onSave: async (patch) => {
      patches.push(patch);
      if (accept) setSaved({ ...saved(), ...patch });
      return accept;
    },
  }));
  try {
    const names = AUTOMATIONS.flatMap(([, list]) => [...list]);
    const toggle = (name: string) => view.host.querySelector<HTMLInputElement>(`[data-opt="set-automatic-${name}"] input[role="switch"]`)!;
    equal(view.host.querySelectorAll('.s-main input[role="switch"]').length, names.length, 'one switch each');
    for (const name of names) ok(toggle(name)?.checked, `${name} starts on`);
    toggle('title').click();
    await tick();
    toggle('checks').click();
    await tick();
    equal(toggle('title').checked, false);
    equal(toggle('checks').checked, false);
    ok(toggle('watch').checked, 'the others stay on');
    accept = false;
    toggle('title').click();
    await tick();
    equal(toggle('title').checked, false, 'a refused save restores the switch');
    accept = true;
    toggle('title').click();
    await tick();
    equal(toggle('title').checked, true);
    deepEqual(patches, [{ automationsOff: ['title'] }, { automationsOff: ['title', 'checks'] }, { automationsOff: ['checks'] }, { automationsOff: ['checks'] }]);
  } finally { view.stop(); }
});

check('settings: full trust for Faber\u2019s own setup is one switch under How the AI works, off by default, saved on its own', async () => {
  const [saved, setSaved] = createSignal<Saved>(SHOWN);
  const patches: Saved[] = [];
  let accept = false;
  const view = mount(() => createComponent(Settings, {
    look: look(), get saved() { return saved(); }, vendors: [], quotas: {}, now: 0,
    start: 'access', onClose: () => {}, onOpenSetup: () => {},
    onSave: async (patch) => {
      patches.push(patch);
      if (accept) setSaved({ ...saved(), ...patch });
      return accept;
    },
  }));
  try {
    equal(view.host.querySelector('h1')?.textContent, en['set.nav.access']);
    const row = view.host.querySelector<HTMLElement>('[data-opt="set-trust"]');
    ok(row, 'the switch lives in Settings, in that group');
    equal(view.host.querySelectorAll('[data-opt="set-trust"]').length, 1, 'one switch, no second way');
    ok(row!.textContent!.includes(en['set.faberTrust']) && row!.textContent!.includes(en['set.faberTrustHint']), 'its label and its one line');
    const sw = view.host.querySelector<HTMLInputElement>('#set-trust-switch')!;
    equal(sw.checked, false, 'full trust defaults off');
    sw.click();
    await tick();
    equal(sw.checked, false, 'a refused save restores the switch');
    accept = true;
    sw.click();
    await tick();
    equal(sw.checked, true);
    sw.click();
    await tick();
    equal(sw.checked, false, 'turning it off is saved too');
    deepEqual(patches, [{ faberTrust: true }, { faberTrust: true }, { faberTrust: false }]);
  } finally { view.stop(); }
});

check('settings: an answer that arrives after Appearance closed leaves the draft alone', async () => {
  const [draft, setDraft] = createSignal<Appearance>({ base: 'oficina' });
  const asks: Array<{ resolve: (l: Look) => void; reject: (e: unknown) => void }> = [];
  const request = () => new Promise<Look>((resolve, reject) => asks.push({ resolve, reject }));
  const props: AppearanceProps = { look: look(), saved: undefined, draft, setDraft, onUse: async () => true, request };
  // The draft is not saved, so the section asks for its preview as it opens; then it is closed with the answer still on its way.
  const first = section(props);
  equal(asks.length, 1);
  first.stop();
  const second = section(props);
  presetButton(second.host, 'manha').click();
  equal(draft().base, 'manha');
  asks.at(-1)!.resolve(look());
  asks[0]!.reject({ key: 'error.look.nearAmber' });
  await tick();
  equal(draft().base, 'manha', 'the old refusal put the old draft back');
  second.stop();
});

check('settings: a failing contrast pair keeps "Use this look" shut, and a look that reads well opens it', async () => {
  const [draft, setDraft] = createSignal<Appearance>({ base: 'oficina' });
  const bad = look({ checks: [{ a: 'ink-3', b: 'bg', ratio: 4.1, min: 4.5, pass: false }] });
  const answers = [bad];
  let used = 0;
  const props: AppearanceProps = {
    look: look(),
    saved: undefined,
    draft,
    setDraft,
    onUse: async () => {
      used++;
      return true;
    },
    request: async () => answers.shift() ?? look(),
  };
  const view = section(props);
  await tick();
  const button = useButton(view.host);
  ok(button.disabled, 'a failing pair is on show and the button is open');
  button.click();
  equal(used, 0, 'a refused look was sent to be saved');
  presetButton(view.host, 'manha').click();
  await tick();
  ok(!button.disabled, 'a look that reads well should be usable');
  button.click();
  equal(used, 1);
  view.stop();
});

check('settings: the preview draws the effect of the new conversation and the two lights, and wears none of them when they are off', () => {
  const lines = { 'amber-line': 'rgb(9, 9, 9)', 'line-2': 'rgb(8, 8, 8)' };
  const on = { ...lines, 'amb-beam': 'block', 'amb-loom': 'none', 'amb-flow': 'none', 'amber-light': '0 14px 34px -18px rgb(1, 2, 3)', 'focus-light': '0 18px 50px -22px rgb(4, 5, 6)' };
  const off = { ...lines, 'amb-beam': 'none', 'amb-loom': 'none', 'amb-flow': 'none', 'amber-light': '0 0 0 0 transparent', 'focus-light': '0 0 0 0 transparent' };
  const [vars, setVars] = createSignal<Record<string, string>>(on);
  const view = mount(() => createComponent(Mini, { get look() { return look({ vars: vars() }); } }));
  const style = (selector: string) => getComputedStyle(view.host.querySelector(selector)!);
  equal(style('.m-beam').display, 'block');
  ok(style('.m-ask').boxShadow.includes('rgb(1, 2, 3)'), 'the amber light is not on the question');
  ok(style('.m-in').boxShadow.includes('rgb(4, 5, 6)'), 'the focus light is not on the text box');
  setVars(off);
  equal(style('.m-beam').display, 'none');
  ok(!style('.m-ask').boxShadow.includes('rgb(1, 2, 3)'));
  ok(!style('.m-in').boxShadow.includes('rgb(4, 5, 6)'));
  view.stop();
});

const cli = (account: CheckResult['account'], installed = true): CheckResult => ({ vendor: 'claude', installed, account, canInstall: false });

check('settings: only a CLI that says it is signed in is a connected account', () => {
  equal(accountLine(undefined), 'checking');
  equal(accountLine('failed'), 'unsure');
  equal(accountLine(cli('signedIn')), 'connected');
  equal(accountLine(cli('signedOut')), 'notConnected', 'an installed CLI nobody signed in to');
  equal(accountLine(cli('signedOut', false)), 'notConnected');
  equal(accountLine(cli('unknown')), 'unsure');
  equal(accountLine(cli('unknown', false)), 'notConnected', 'nothing installed, nothing to check');
});

check('settings: unsupported system controls are absent outside Windows', () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Macintosh' });
  const view = mount(() => createComponent(Settings, {
    look: look(), saved: {}, vendors: [], quotas: {}, now: 0,
    onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true,
  }));
  try {
    // The General page keeps resume and previews; keep-awake and autostart are Windows-only.
    equal(view.host.querySelectorAll('input[role="switch"]').length, 2);
    for (const id of ['set-resume-interrupted', 'set-previews']) ok(view.host.querySelector(`[data-opt=${id}]`), `${id} stays`);
    for (const id of ['set-awake', 'set-autostart']) equal(view.host.querySelector(`[data-opt=${id}]`), null, `${id} is absent`);
  } finally {
    view.stop();
    if (original) Object.defineProperty(navigator, 'userAgent', original);
    else Reflect.deleteProperty(navigator, 'userAgent');
  }
});

check('settings default model follows account availability and saves Auto explicitly', async () => {
  const [saved, setSaved] = createSignal<Saved>({});
  const [vendors, setVendors] = createSignal<Vendor[]>(['claude']);
  const patches: Saved[] = [];
  const view = mount(() => createComponent(Settings, {
    look: look(), get saved() { return saved(); }, get vendors() { return vendors(); }, quotas: {}, now: 0,
    start: 'accounts', onClose: () => {}, onOpenSetup: () => {},
    onSave: async (patch) => { patches.push(patch); setSaved({ ...saved(), ...patch }); return true; },
  }));
  try {
    const chip = () => view.host.querySelector<HTMLButtonElement>('[data-opt=set-default-model] .model-chip')!;
    const gemini = () => view.host.querySelector<HTMLElement>('.model-group.gemini');
    chip().click();
    await tick();
    equal(gemini(), null);
    setVendors(['claude', 'gemini']);
    ok(gemini()?.querySelector('.mk.gemini'));
    [...view.host.querySelectorAll<HTMLButtonElement>('.model-option')].find((o) => o.textContent === 'Gemini 4 Hydrogen')!.click();
    await tick();
    ok(chip().querySelector('.mk.gemini'));
    // Its account answers some seconds after a start: the choice shown stays, as in the message box.
    setVendors(['claude']);
    ok(chip().querySelector('.mk.gemini'));
    setVendors(['claude', 'gemini']);
    chip().click();
    await tick();
    view.host.querySelector<HTMLButtonElement>('.model-option')!.click();
    deepEqual(patches, [{ defaultModel: { vendor: 'gemini', model: 'gemini-4-hydrogen' } }, { defaultModel: { vendor: 'auto' } }]);
  } finally {
    view.stop();
  }
});

check('R140: the permission menu lists the four levels by the composer\'s names with one plain line each, and the long text stays out of the page until the "?" opens it', async () => {
  const [saved, setSaved] = createSignal<Saved>({});
  const [vendors, setVendors] = createSignal<Vendor[]>(['claude']);
  const patches: Saved[] = [];
  const view = mount(() => createComponent(Settings, {
    look: look(), get saved() { return saved(); }, get vendors() { return vendors(); }, quotas: {}, now: 0,
    start: 'access', onClose: () => {}, onOpenSetup: () => {},
    onSave: async (patch) => { patches.push(patch); setSaved({ ...saved(), ...patch }); return true; },
  }));
  try {
    const pick = () => view.host.querySelector<HTMLButtonElement>('#set-permissions-pick')!;
    const options = () => [...view.host.querySelectorAll<HTMLElement>('#set-permissions-pick-list [role="option"]')];
    equal(pick().textContent, en['access.level.dontAsk'], 'full access is on when nothing is saved');
    equal(view.host.querySelector('[role="listbox"]'), null, 'the menu is closed until it is asked for');
    equal(view.host.querySelector('#set-permissions-hint')!.textContent, en['set.permissions.dontAsk.line'], 'the row says the line of the mode that is on');
    pick().click();
    await tick();
    deepEqual(options().map((o) => o.querySelector('b')!.textContent), [en['access.level.plan'], en['access.level.ask'], en['access.level.auto'], en['access.level.dontAsk']]);
    deepEqual(options().map((o) => o.querySelector('small')!.textContent), [en['set.permissions.plan.line'], en['set.permissions.ask.line'], en['set.permissions.auto.line'], en['set.permissions.dontAsk.line']]);
    for (const row of options()) ok(row.querySelector('small')!.textContent!.length < 70, 'one short line');
    deepEqual(options().map((o) => o.getAttribute('aria-selected')), ['false', 'false', 'false', 'true']);
    const body = (key: 'set.permissionsDontAskBody' | 'set.permissionsAskBody' | 'set.permissions.auto.more') => en[key].split('\n').every((line) => view.host.textContent!.includes(line));
    equal(body('set.permissionsDontAskBody'), false, 'the long risk text is not on the page');
    const more = view.host.querySelector<HTMLButtonElement>('#set-permissions-q')!;
    equal(more.getAttribute('aria-expanded'), 'false');
    equal(more.textContent, '?');
    equal(more.getAttribute('aria-label'), en['set.learnMore']);
    more.click();
    await tick();
    equal(body('set.permissionsDontAskBody'), true);
    equal(more.getAttribute('aria-expanded'), 'true');
    options()[2]!.click();
    await tick();
    deepEqual(patches, [{ permissions: 'auto' }]);
    await leave();
    equal(view.host.querySelector('[role="listbox"]'), null, 'picking closes the menu');
    equal(pick().textContent, en['access.level.auto']);
    equal(view.host.querySelector('#set-permissions-hint')!.textContent, en['set.permissions.auto.line']);
    equal(body('set.permissions.auto.more'), true, 'the open text follows the mode');
    more.click();
    await leave();
    equal(body('set.permissions.auto.more'), false, 'closed, it leaves the page');
    // The keyboard opens the menu, and Esc closes it without reaching the page behind (which would leave Settings).
    let escapes = 0;
    const seen = (e: Event) => { if ((e as KeyboardEvent).key === 'Escape') escapes++; };
    window.addEventListener('keydown', seen);
    try {
      pick().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      await tick();
      equal(options().length, 4, 'ArrowDown opens the menu');
      pick().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await leave();
      equal(view.host.querySelector('[role="listbox"]'), null, 'Esc closes it');
      equal(document.activeElement, pick(), 'Esc returns focus to the access choice');
      equal(escapes, 0, 'and stays inside the menu');
      pick().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      equal(escapes, 1, 'with the menu shut, Esc goes on to the page as before');
      pick().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await tick();
      const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      pick().dispatchEvent(tab);
      equal(tab.defaultPrevented, false, 'Tab keeps native traversal to the next control');
      await leave();
      equal(view.host.querySelector('[role="listbox"]'), null, 'Tab removes the open options from traversal');
    } finally { window.removeEventListener('keydown', seen); }
    // Web search: on board 6-22 it is a row of AI and models > Replies. Cached and the Codex-only choices exist only where Codex is connected.
    navButton(view.host, 'set.subscriptions').click();
    await tick();
    equal(view.host.querySelector('[data-opt="set-web"]')!.closest('.st-group')!.querySelector('.st-title')!.textContent, en['set.group.replies']);
    const labels = (id: string) => [...view.host.querySelectorAll<HTMLButtonElement>(`#${id} button`)].map((b) => b.textContent);
    deepEqual(labels('set-web-pick'), [en['set.webSearch.off'], en['set.webSearch.live']]);
    equal(view.host.querySelector('#set-codex'), null);
    equal(view.host.querySelector('#set-web-pick button[aria-pressed="true"]')!.textContent, en['set.webSearch.live'], 'live is the default');
    setVendors(['claude', 'codex']);
    await tick();
    deepEqual(labels('set-web-pick'), [en['set.webSearch.off'], en['set.webSearch.cached'], en['set.webSearch.live']]);
    equal(view.host.textContent!.includes(en['set.webSearch.more']), false, 'the web details are closed too');
    view.host.querySelector<HTMLButtonElement>('#set-web-q')!.click();
    await tick();
    equal(view.host.textContent!.includes(en['set.webSearch.more']), true);
    view.host.querySelector<HTMLButtonElement>('#set-web-pick button')!.click();
    // The Codex group lives on the Subscriptions page; it starts closed and is not in the page until it is opened.
    navButton(view.host, 'set.subscriptions').click();
    await tick();
    const fold = view.host.querySelector<HTMLButtonElement>('#set-codex')!;
    equal(fold.getAttribute('aria-expanded'), 'false', 'the Codex group is closed by default');
    equal(view.host.querySelector('[data-opt="set-summary"]'), null);
    equal(view.host.querySelector('[data-opt="set-verbosity"]'), null);
    fold.click();
    await tick();
    equal(fold.getAttribute('aria-expanded'), 'true');
    const choices = (id: string) => [...view.host.querySelectorAll<HTMLOptionElement>(`[data-opt="${id}"] select option`)].map((o) => o.textContent);
    deepEqual(choices('set-summary'), [en['set.default'], en['set.summary.auto'], en['set.summary.concise'], en['set.summary.detailed'], en['set.summary.none']]);
    equal(view.host.querySelector('[data-opt="set-verbosity"]'), null, 'answer length is replaced by the shared reply style');
    equal(view.host.querySelector<HTMLSelectElement>('[data-opt="set-summary"] select')!.value, 'default');
    const choose = (id: string, value: string) => {
      const list = view.host.querySelector<HTMLSelectElement>(`[data-opt="${id}"] select`)!;
      list.value = value;
      list.dispatchEvent(new Event('change', { bubbles: true }));
    };
    choose('set-summary', 'detailed');
    await tick();
    deepEqual(patches.slice(1), [{ webSearch: 'off' }, { reasoningSummary: 'detailed' }]);
  } finally { view.stop(); }
});

check('access names: Settings and a project list exactly the levels of the message box, and a stored Accept edits is a fifth one there', async () => {
  const before = { projectProof: api.projectProof, projectGoals: api.projectGoals };
  api.projectProof = async () => ({ commands: [], declared: [], source: 'none', confirmed: false, changed: false, setup: [] });
  api.projectGoals = async () => { throw new Error('off'); };
  const names = (host: HTMLElement, button: string) => {
    host.querySelector<HTMLButtonElement>(button)!.click();
    return [...host.querySelectorAll('[role="option"] b')].map((b) => b.textContent);
  };
  try {
    for (const language of ['en', 'pt-BR', 'es', 'fr', 'de'] as const) {
      useLanguage(language);
      for (const access of ['plan', 'ask', 'auto', 'dontAsk', 'acceptEdits'] as const) {
        const want = (['plan', 'ask', 'auto', 'dontAsk', ...(access === 'acceptEdits' ? [access] : [])] as const).map((m) => t(`access.level.${m}`));
        const box = mount(() => createComponent(PermissionChip, { mode: access, onMode: () => {}, onSettings: () => {}, defaultMode: access }));
        const settings = mount(() => createComponent(Settings, {
          look: look(), saved: { permissions: access }, vendors: ['claude'], quotas: {}, now: 0, start: 'access', onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true,
        }));
        const project = mount(() => createComponent(ProjectsSection, {
          projects: [{ id: 'p1', name: 'Shop', path: 'C:/fixture/shop', starts: { choice: { vendor: 'auto' }, access } }], starts: { options: [], choice: { vendor: 'auto' }, access: 'ask' },
        }));
        try {
          project.host.querySelector<HTMLButtonElement>('.pset-head')!.click();
          await tick();
          deepEqual(names(box.host, '.st-pick-btn'), want, `${language}: the message box, ${access}`);
          deepEqual(names(settings.host, '#set-permissions-pick'), want, `${language}: Settings, ${access}`);
          deepEqual(names(project.host, '#pset-p1-starts-access-pick'), want, `${language}: the project, ${access}`);
          // "Change default" opens this page: the level its footer names is the one picked here, whole and not cut short.
          const picked = settings.host.querySelector<HTMLElement>('#set-permissions-pick')!;
          ok(box.host.querySelector('.st-menu-foot span')!.textContent!.includes(picked.textContent!), `${language}: Change default finds the same name`);
          const label = picked.querySelector('span')!;
          if (access !== 'acceptEdits') ok(label.scrollWidth <= label.clientWidth, `${language}: "${label.textContent}" fits its button (${label.scrollWidth} of ${label.clientWidth})`);
        } finally { box.stop(); settings.stop(); project.stop(); }
      }
    }
  } finally { useLanguage('en'); Object.assign(api, before); }
});

check('access names: a text that names a level uses the name the pickers show, in every language', () => {
  const levels: [Key, PermissionMode][] = [
    ['set.permissionsDontAskBody', 'ask'], ['set.permissions.auto.more', 'auto'], ['set.enforcement.fallback', 'auto'], ['set.enforcement.codex', 'plan'],
    ['mode.fallback.auto', 'auto'], ['mode.fallback.local', 'auto'], ['set.projects.rulesCoverage', 'ask'], ['error.antigravity.permissions', 'ask'], ['access.antigravity', 'ask'],
  ];
  for (const [code, words] of Object.entries({ en, 'pt-BR': ptBR, es, fr, de })) {
    for (const [key, level] of levels) ok(String(words[key]).includes(words[`access.level.${level}`]), `${code}: ${key} names "${words[`access.level.${level}`]}"`);
    ok(words['error.antigravity.publishApproval'].includes(words['set.projects.rulesPublish']), `${code}: the refusal names the switch that causes it`);
  }
});

check('access names: the reply note tells what happened and never says how old Claude Code is, in every language', () => {
  // The engine also sends this note while it has not read the flags of a Claude Code that is new: right after an update and
  // at the start of the app. The note stays on old replies too, after the person updated.
  const words = { en: [/\bold\b/, /\bIf\b/], 'pt-BR': [/antig/, /\bSe\b/], es: [/antigu/, /\bSi\b/], fr: [/ancien/, /\bSi\b/], de: [/\balt\b|älter/, /\bWenn\b/] } as const;
  for (const [code, messages] of Object.entries({ en, 'pt-BR': ptBR, es, fr, de })) {
    const [age, condition] = words[code as keyof typeof words];
    const note = messages['mode.fallback.auto'];
    ok(!age.test(note), `${code}: the note claims no age: ${note}`);
    ok(condition.test(note.slice(0, note.indexOf('Claude Code'))), `${code}: updating is only a condition: ${note}`);
  }
});

check('access names: Full access in French runs commands with internet, not online orders', () => {
  ok(!/commandes en ligne/.test(fr['set.permissions.dontAsk.line']) && /internet/.test(fr['set.permissions.dontAsk.line']), fr['set.permissions.dontAsk.line']);
});

check('R140: every mode has a name, a line and, for the three new ones, details, in every language', () => {
  for (const [code, messages] of Object.entries({ en, 'pt-BR': ptBR, es, fr, de })) {
    for (const mode of ['ask', 'acceptEdits', 'plan', 'auto', 'dontAsk'] as const) {
      ok(messages[`access.level.${mode}`].trim() && messages[`set.permissions.${mode}.line`].trim(), `${code} ${mode}`);
    }
    ok(messages['mode.fallback.auto'].trim() && messages['set.learnMore'].trim(), code);
  }
  equal(en['access.level.dontAsk'], 'Full access');
});

// ---- the calm grammar (calm screens, delivery 2) ----

const SECTION_IDS = ['set.general', 'set.appearance', 'set.subscriptions', 'set.nav.local', 'set.nav.instructions', 'set.nav.access', 'set.nav.automatic', 'set.nav.browser', 'set.nav.terminal', 'set.projects', 'set.voice', 'set.nav.notifications', 'set.privacy', 'set.nav.about'] as const;
// The cards of the AIs are one compact row each; the usage and notes open from View account.
const viewAccounts = (host: HTMLElement) => host.querySelectorAll<HTMLButtonElement>('.acct-head button[aria-expanded]').forEach((b) => b.click());
const navButton = (host: HTMLElement, key: (typeof SECTION_IDS)[number]) => [...host.querySelectorAll<HTMLButtonElement>('.s-nav .item')].find((b) => b.textContent!.includes(en[key]))!;

check('settings: the list of sections is the boards\' (6-20 to 6-25), and the version sits in About', async () => {
  const view = mount(() => createComponent(Settings, {
    look: look(), saved: {}, vendors: [], quotas: {}, now: 0, version: '9.9.9', start: 'general',
    onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true,
  }));
  try {
    const items = [...view.host.querySelectorAll<HTMLButtonElement>('.s-nav .item')].slice(1).map((b) => b.textContent!.trim());
    const expected: string[] = SECTION_IDS.map((key) => en[key]);
    expected.splice(12, 0, en['set.nav.shortcuts']);
    deepEqual(items, expected);
    ok(!items.includes(en['area.catalog']), 'the Catalog is the sidebar\'s, not a section of Settings');
    // The icons of the boards: gear, palette, spark, shield, wand; globe, terminal, branch, mic; bell, keyboard, lock, box.
    const drawn = (label: string) => [...view.host.querySelectorAll<HTMLButtonElement>('.s-nav .item')].find((b) => b.textContent!.trim() === label)!.querySelector('path')!.getAttribute('d');
    ok(drawn(en['set.general']) !== drawn(en['set.privacy']) && drawn(en['set.nav.access']) !== drawn(en['set.privacy']), 'the lock is not the shield');
    equal(new Set(items.map((label) => drawn(label))).size, items.length, 'every entry has its own drawing');
    ok(view.host.querySelector('.s-search-box > svg'), 'the search field carries its magnifier');
    ok(!('set.usage' in en), 'the usage limits section is gone');
    equal(view.host.querySelectorAll('.s-version').length, 0, 'no version under the list');
    navButton(view.host, 'set.nav.about').click();
    await tick();
    equal(view.host.querySelector('.s-main .st-title')!.textContent, 'Faber 9.9.9', 'About is titled with the version');
    for (const id of ['set-xp', 'set-report', 'set-storage']) ok(view.host.querySelector(`[data-opt="${id}"], [data-fold="${id}"]`), `${id} moved to About`);
  } finally { view.stop(); }
});

check('settings: the title bar\'s sidebar button puts the list of sections away and back', async () => {
  const [hidden, setHidden] = createSignal(false);
  const view = mount(() => createComponent(Settings, {
    look: look(), saved: {}, vendors: [], quotas: {}, now: 0, start: 'general', get navHidden() { return hidden(); },
    onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true,
  }));
  try {
    const nav = view.host.querySelector<HTMLElement>('#settings-nav')!;
    equal(nav.hidden, false);
    setHidden(true);
    equal(nav.hidden, true, 'the list is away');
    setHidden(false);
    equal(nav.hidden, false, 'and back');
  } finally { view.stop(); }
});

check('settings: no section has a "Learn more" link, and every long text sits behind the "?" of its own row', async () => {
  const view = mount(() => createComponent(Settings, {
    look: look(), saved: {}, vendors: ['claude', 'codex'], quotas: {}, now: 0,
    usage: [{ vendor: 'claude', state: 'ok', ownSpendUsd: 0, windows: [] }] as unknown as VendorUsage[],
    projects: [{ id: 'p1', name: 'Demo', path: 'C:/fixture/demo' }],
    onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true, onChatFolder: async () => {},
  }));
  try {
    for (const key of SECTION_IDS) {
      navButton(view.host, key).click();
      await tick();
      const links = [...view.host.querySelectorAll<HTMLElement>('button, a')].filter((e) => e.textContent!.trim() === en['set.learnMore']);
      equal(links.length, 0, `${key}: a "Learn more" link is still on the page`);
    }
    navButton(view.host, 'set.nav.access').click();
    await tick();
    const marks = [...view.host.querySelectorAll<HTMLButtonElement>('.st-q')];
    ok(marks.length >= 3, `the long texts have their "?" (${marks.length})`);
    for (const mark of marks) {
      equal(mark.getAttribute('aria-label'), en['set.learnMore'], 'one accessible name, one key');
      equal(mark.getAttribute('aria-expanded'), 'false');
      ok(mark.getAttribute('aria-controls'), 'it says what it opens');
    }
    // A row's hint is one short line; the paragraphs are not on the page until the "?" opens one.
    for (const hint of view.host.querySelectorAll('.st-hint')) ok(hint.textContent!.length <= 70, `a hint is one short line: ${hint.textContent}`);
    equal(view.host.querySelectorAll('.st-more').length, 0, 'nothing is unfolded');
    marks[0]!.click();
    await tick();
    equal(view.host.querySelectorAll('.st-more').length, 1);
    equal(!('set.more' in en), true, 'the second "Learn more" key is gone');
  } finally { view.stop(); }
});

check('settings: the chat working folder is one row, and only where its control exists', async () => {
  const withFolder = mount(() => createComponent(Settings, {
    look: look(), saved: {}, vendors: [], quotas: {}, now: 0, chatFolder: 'C:/work', start: 'projects',
    onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true, onChatFolder: async () => {},
  }));
  const without = mount(() => createComponent(Settings, {
    look: look(), saved: {}, vendors: [], quotas: {}, now: 0, start: 'projects',
    onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true,
  }));
  try {
    equal(withFolder.host.querySelectorAll('[data-opt="set-folder"]').length, 1);
    ok(withFolder.host.querySelector('[data-opt="set-folder"] .btn'), 'the row carries its control');
    equal(without.host.querySelector('[data-opt="set-folder"]'), null, 'no label and no explanation without a control');
    ok(!without.host.textContent!.includes(en['set.chatFolder']));
  } finally { withFolder.stop(); without.stop(); }
});

check('settings: section switches immediately, resets scroll and keeps keyboard focus', async () => {
  const view = mount(() => createComponent(Settings, {
    look: look(), saved: {}, vendors: [], quotas: {}, now: 0, start: 'general',
    onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true,
  }));
  try {
    view.host.querySelector<HTMLElement>('.settings')!.style.cssText = 'position:fixed;left:0;top:0;width:1100px;height:240px';
    const main = view.host.querySelector<HTMLElement>('.s-main')!;
    main.scrollTop = 130;
    ok(main.scrollTop > 0, 'General overflows the short fixture');
    const browser = navButton(view.host, 'set.nav.browser');
    browser.focus();
    browser.click();
    equal(main.querySelector('h1')?.textContent, en['set.nav.browser']);
    ok(main.querySelector('#blocked-host'));
    equal(main.querySelector('#set-language'), null);
    equal(document.querySelector('.motion-exit'), null);
    equal(document.activeElement, browser);
    await tick();
    equal(main.scrollTop, 0);
  } finally { view.stop(); }
});

/** Runs a check with both CLIs saying someone is signed in, as the accounts section asks them when it opens. */
async function signedIn<T>(run: () => Promise<T> | T): Promise<T> {
  const was = api.setupCheck;
  api.setupCheck = async (vendor) => ({ vendor, installed: vendor !== 'gemini', account: vendor === 'gemini' ? 'unknown' : 'signedIn', canInstall: false });
  try { return await run(); } finally { api.setupCheck = was; }
}

check('settings: Antigravity has a card with or without its CLI, like the other two, named for the provider; its plan is said on the install card', async () => {
  useLanguage('en');
  const was = api.setupCheck;
  try {
    for (const found of [false, true]) {
      api.setupCheck = async (vendor) => ({ vendor, installed: vendor !== 'gemini' || found, account: 'signedOut', canInstall: false });
      const view = mount(() => createComponent(Settings, {
        look: look(), saved: {}, vendors: [], start: 'accounts', now: Date.now(), quotas: {},
        onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true,
      }));
      try {
        await tick();
        await tick();
        const card = view.host.querySelector<HTMLElement>('.acct[data-vendor="gemini"]');
        ok(card, found ? 'a found agy has a card' : 'without agy the card is there too, as for the other two');
        equal(card.querySelector('.acct-who b')!.textContent, en['setup.antigravity'], 'named Antigravity, not after one of its models');
        ok(!card.textContent!.includes(en['setup.antigravityPlan']), 'the row is one line, as on board 6-22: the plan is on the account cards Install opens');
      } finally { view.stop(); }
    }
  } finally { api.setupCheck = was; }
});

check('settings: the accounts card writes Faber\'s spend in the person\'s format, never four decimals', () => {
  const usage = [{ vendor: 'claude', plan: 'max', state: 'ok', learning: false, relearning: false, foreignUse: false, overageOn: false, billedPerUse: false,
    billingUnknown: false, askForPlan: false, paidPossible: false, ownSpendUsd: 3.2, unmetered: 0, counting: false, windows: [] }] as unknown as VendorUsage[];
  const text = (language: 'en' | 'pt-BR' | 'de') => {
    useLanguage(language);
    const view = mount(() => createComponent(Settings, {
      look: look(), saved: {}, vendors: ['claude'], quotas: {}, now: 0, usage, start: 'accounts',
      onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true,
    }));
    try { viewAccounts(view.host); return view.host.querySelector('.acct[data-vendor="claude"] .acct-foot:not(.acct-unread)')!.textContent!; } finally { view.stop(); }
  };
  try {
    ok(text('en').includes('$3.20'), text('en'));
    ok(text('pt-BR').includes('US$ 3,20'), text('pt-BR'));
    ok(text('de').includes('3,20 US$'), text('de'));
    for (const language of ['en', 'pt-BR', 'de'] as const) ok(!/\d[.,]\d{4}/.test(text(language)), `${language}: "${text(language)}" shows four decimals`);
  } finally { useLanguage('en'); }
});

check('settings: one card per AI with a capitalised plan, one status word, the reset time in full and the notes behind one Details fold', () => signedIn(async () => {
  useLanguage('en');
  const until = Math.floor(Date.now() / 1000) + 84.5 * 3600;
  const usage = [{ vendor: 'claude', plan: 'max', state: 'low', learning: true, relearning: false, outsideShare: 0.2, foreignUse: true, overageOn: true, billedPerUse: false,
    billingUnknown: false, askForPlan: false, paidPossible: false, ownSpendUsd: 1, unmetered: 2, counting: true,
    windows: [{ name: 'seven_day', used: 0.4, elapsed: 0.5, expected: 0.5, resetsAt: until, readAt: Date.now(), uncounted: null }] }] as unknown as VendorUsage[];
  const view = mount(() => createComponent(Settings, {
    look: look(), saved: {}, vendors: ['claude'], start: 'accounts', now: Date.now(), usage,
    quotas: { 'claude:seven_day': { vendor: 'claude', window: 'seven_day', used: 0.4, resetsAt: until } },
    onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true,
  }));
  try {
    await tick();
    await tick();
    equal(view.host.querySelectorAll('.acct').length, 3, 'one card for each AI, Antigravity too');
    viewAccounts(view.host);
    await tick();
    ok(view.host.textContent!.includes(en['usage.apiValue']), 'the visible estimate explains that it is not a bill');
    const card = view.host.querySelector<HTMLElement>('.acct[data-vendor="claude"]')!;
    ok(card.textContent!.includes('Plan: Max'), 'the plan is capitalised');
    const pill = card.querySelector('.acct-pill')!;
    equal(pill.textContent, en['usage.pill.low']);
    equal(card.dataset.state, 'connected');
    ok(pill.classList.contains('warn'), 'amber for a window that is really near its limit (C002)');
    const reset = card.querySelector<HTMLElement>('.urow .reset')!;
    equal(reset.textContent, 'resets in 3d 13h', 'days and hours, rounded up, so 3.5 days never reads 4');
    ok(reset.scrollWidth <= reset.clientWidth + 1, 'the reset time is not cut');
    equal(card.querySelectorAll('.hint').length, 0, 'every note is behind the fold');
    const fold = card.querySelector<HTMLButtonElement>('.st-fold-head')!;
    equal(fold.getAttribute('aria-expanded'), 'false');
    fold.click();
    await tick();
    const notes = [...card.querySelectorAll('.acct-details .hint')].map((n) => n.textContent!);
    for (const key of ['quota.countingNote', 'usage.shared', 'usage.learning', 'usage.foreign', 'usage.overageOn'] as const) ok(notes.includes(en[key]), key);
    ok(notes.some((n) => n.includes('2 requests')), 'the incomplete meter');
    equal(view.host.querySelectorAll('[data-restore^="manage-"]').length, 1, 'Manage accounts appears once, inside the open account');
    ok(card.querySelector('[data-restore="manage-claude"]'), 'in the account it manages');
    equal(en['set.openSetup'], 'Manage accounts', 'one label opens the account cards from Settings');
  } finally { view.stop(); }
}));

check('settings: a window still counting, or with an uncounted share, reads at least beside its number, not only inside Details (C010)', () => signedIn(async () => {
  useLanguage('en');
  const until = Math.floor(Date.now() / 1000) + 7 * 3600;
  const usage = (counting: boolean, uncounted: number | null) => [{ vendor: 'claude', plan: 'max', state: 'ok', learning: false, relearning: false, foreignUse: false, overageOn: false,
    billedPerUse: false, billingUnknown: false, askForPlan: false, paidPossible: false, ownSpendUsd: 0, unmetered: 0, counting,
    windows: [{ name: 'seven_day', used: 0.44, elapsed: 0.5, expected: 0.5, resetsAt: until, readAt: Date.now(), uncounted }] }] as unknown as VendorUsage[];
  const share = async (u: VendorUsage[]) => {
    const view = mount(() => createComponent(Settings, {
      look: look(), saved: {}, vendors: ['claude'], start: 'accounts', now: Date.now(), usage: u,
      quotas: { 'claude:seven_day': { vendor: 'claude', window: 'seven_day', used: 0.44, resetsAt: until } },
      onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true,
    }));
    try {
      await tick();
      await tick();
      viewAccounts(view.host);
      await tick();
      const cell = view.host.querySelector<HTMLElement>('.acct[data-vendor="claude"] .urow .share')!;
      ok(cell.scrollWidth <= cell.clientWidth + 1, `the share fits its cell (${cell.scrollWidth} > ${cell.clientWidth})`);
      const label = cell.parentElement!.querySelector<HTMLElement>('.uname')!;
      ok(label.getBoundingClientRect().right <= cell.getBoundingClientRect().left, 'the limit name and amount do not overlap');
      return cell.textContent!.trim();
    } finally { view.stop(); }
  };
  const counting = await share(usage(true, null));
  ok(counting.startsWith('at least 44%'), `"${counting}" does not read at least 44%`);
  ok(counting.includes(en['quota.counting']), 'screen readers still hear that it is counting');
  const extra = await share(usage(false, 0.12));
  ok(extra.startsWith('at least 44%') && !extra.includes(en['quota.counting']), `an uncounted share alone reads at least: "${extra}"`);
  const calm = await share(usage(false, null));
  equal(calm, '44%', 'a settled reading shows the number alone');
  try {
    for (const language of ['pt-BR', 'de', 'fr', 'es'] as const) {
      useLanguage(language);
      await share(usage(true, null));
    }
  } finally { useLanguage('en'); }
}));

check('settings: a billed-per-use or unconfirmed account says so calmly and is never amber; a really low one stays amber (C002)', () => signedIn(async () => {
  useLanguage('en');
  const card = async (flags: Record<string, boolean>, state: string) => {
    const usage = [{ vendor: 'claude', plan: 'max', state, learning: false, relearning: false, foreignUse: false, overageOn: false, billedPerUse: false,
      billingUnknown: false, askForPlan: false, paidPossible: false, ownSpendUsd: 0, unmetered: 0, counting: false, windows: [], ...flags }] as unknown as VendorUsage[];
    const view = mount(() => createComponent(Settings, {
      look: look(), saved: {}, vendors: ['claude'], start: 'accounts', now: Date.now(), usage, quotas: {},
      onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true,
    }));
    try {
      await tick();
      await tick();
      const pill = view.host.querySelector<HTMLElement>('.acct[data-vendor="claude"] .acct-pill')!;
      return { text: pill.textContent!, warn: pill.classList.contains('warn') };
    } finally { view.stop(); }
  };
  deepEqual(await card({ billedPerUse: true }, 'out'), { text: en['usage.pill.billed'], warn: false });
  deepEqual(await card({ billingUnknown: true }, 'unknown'), { text: en['usage.pill.unconfirmed'], warn: false });
  deepEqual(await card({ billingUnknown: true }, 'out'), { text: en['usage.pill.unconfirmed'], warn: false });
  deepEqual(await card({}, 'out'), { text: en['usage.pill.out'], warn: true }, 'a really exhausted quota stays amber');
  const others = { 'pt-BR': ptBR, es, fr, de } as const;
  for (const key of ['usage.pill.billed', 'usage.pill.unconfirmed'] as const) {
    for (const [code, messages] of Object.entries(others)) ok(messages[key] !== undefined && messages[key] !== en[key], `${code} has its own ${key}`);
  }
}));

check('settings: in Full access the hooks switch shows that hooks always run and is locked; in a mode that asks it is the saved choice', async () => {
  const [saved, setSaved] = createSignal<Saved>({ permissions: 'dontAsk' });
  const view = mount(() => createComponent(Settings, {
    look: look(), get saved() { return saved(); }, vendors: [], quotas: {}, now: 0,
    start: 'access', onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true,
  }));
  try {
    const sw = () => view.host.querySelector<HTMLInputElement>('#set-hooks-switch')!;
    const hint = () => view.host.querySelector('[data-opt="set-hooks"]')!.textContent!;
    ok(sw().disabled && sw().checked, 'locked and on');
    ok(hint().includes(en['set.hooksLocked']));
    setSaved({ permissions: 'ask' });
    await tick();
    ok(!sw().disabled && !sw().checked, 'its own choice, off by default');
    ok(hint().includes(en['set.hooksHint']));
  } finally { view.stop(); }
});

check('settings: the first-run answers change later in About: experience saves on its own and the tutorial can play again', async () => {
  const [saved, setSaved] = createSignal<Saved>({});
  const patches: Saved[] = [];
  let tours = 0;
  const view = mount(() => createComponent(Settings, {
    look: look(), get saved() { return saved(); }, vendors: [], quotas: {}, now: 0, start: 'about',
    onClose: () => {}, onOpenSetup: () => {}, onTour: () => void tours++,
    onSave: async (patch) => {
      patches.push(patch);
      setSaved({ ...saved(), ...patch });
      return true;
    },
  }));
  try {
    const pick = view.host.querySelectorAll<HTMLButtonElement>('#set-xp-pick button');
    equal(pick.length, 2);
    equal(pick[0]!.getAttribute('aria-pressed'), 'true', 'a person who never answered is a beginner');
    pick[1]!.click();
    await tick();
    equal(pick[1]!.getAttribute('aria-pressed'), 'true');
    deepEqual(patches, [{ experience: 'experienced' }]);
    view.host.querySelector<HTMLButtonElement>('[data-opt="set-tour"] button')!.click();
    equal(tours, 1);
    ok(en['first.start.sub'].includes('later'), 'the first run says its answer changes later');
  } finally { view.stop(); }
});

check('reply_style: one shared Settings row saves each choice and restores the person’s words', async () => {
  useLanguage('en');
  const [saved, setSaved] = createSignal<Saved>({});
  const [vendors, setVendors] = createSignal<Vendor[]>([]);
  let refuse = false;
  const view = mount(() => createComponent(Settings, {
    look: look(), get saved() { return saved(); }, get vendors() { return vendors(); }, quotas: {}, now: 0,
    start: 'accounts', onClose: () => {}, onOpenSetup: () => {},
    onSave: async (patch) => {
      if (refuse) return false;
      setSaved({ ...saved(), ...patch });
      return true;
    },
  }));
  const pick = () => view.host.querySelector<HTMLSelectElement>('[data-opt="set-reply-style"] select')!;
  const words = () => view.host.querySelector<HTMLTextAreaElement>('textarea[aria-labelledby="set-reply-style-name"]');
  const choose = async (style: string) => {
    pick().value = style;
    pick().dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
  };
  try {
    equal(pick().value, 'short', 'no account is needed to choose a style, and concise answers are the default (R605)');
    deepEqual([...pick().options].map((o) => o.textContent), [en['set.replyStyle.default'], en['set.replyStyle.short'], en['set.replyStyle.explained'], en['set.replyStyle.own']]);
    for (const style of ['short', 'explained', 'default', 'own'] as const) {
      await choose(style);
      equal(saved().replyStyle, style);
      equal(Boolean(words()), style === 'own');
    }
    equal(words()!.maxLength, 400);
    words()!.value = '  Explain with game examples.  ';
    words()!.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    equal(saved().replyStyleText, 'Explain with game examples.');
    await choose('short');
    await choose('own');
    equal(words()!.value, 'Explain with game examples.');
    refuse = true;
    await choose('explained');
    equal(pick().value, 'own', 'a failed save restores the chosen style');
    words()!.value = 'A refused edit';
    words()!.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    equal(words()!.value, 'Explain with game examples.', 'a refused edit restores the saved words');
    for (const connected of [['claude'], ['codex'], ['claude', 'codex']] as Vendor[][]) {
      setVendors(connected);
      await tick();
      equal(view.host.querySelectorAll('[data-opt="set-reply-style"]').length, 1);
      equal(pick().value, 'own');
      equal(view.host.querySelector('[data-opt="set-verbosity"]'), null);
    }
  } finally { view.stop(); }
});

check('reply_style: Escape saves the focused words before Settings closes and reopening restores them', async () => {
  const original = { saveSettings: api.saveSettings, setClock: api.setClock, recents: api.recents };
  const place = localStorage.getItem('faber.place');
  const initial: AppState = {
    vendors: [], models: [], quotas: [], projects: [], conversations: [], version: '0.0.0', running: { revision: 0, items: [] },
    settings: { setup: 'done', tutorialDone: true, language: 'en', appearance: { base: 'sala' }, replyStyleText: 'Earlier words.' },
    look: look({ motion: 'none', effects: { ambient: false, texture: false, glow: false } }),
  };
  let stored = initial.settings;
  api.setClock = async () => {};
  api.recents = async () => ({ folders: [], environments: [] });
  api.saveSettings = async (patch) => {
    stored = { ...stored, ...patch };
    return { settings: stored, look: initial.look };
  };
  localStorage.setItem('faber.place', JSON.stringify({ area: 'chat' }));
  const view = mount(() => createComponent(App, { initial, inbox: { take: () => {} } }));
  const open = async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, bubbles: true, cancelable: true }));
    await tick();
    ok(view.host.querySelector('[data-screen="settings"]'));
  };
  try {
    await tick();
    await open();
    navButton(view.host, 'set.subscriptions').click();
    const select = view.host.querySelector<HTMLSelectElement>('[data-opt="set-reply-style"] select')!;
    const save = api.saveSettings;
    let finishSave!: () => void;
    api.saveSettings = (patch) => new Promise((resolve) => {
      finishSave = () => resolve(save(patch));
    });
    select.value = 'own';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    // Other live regions (the empty one of the account cards) sit in Settings too: only the Saving line counts.
    const pending = () => [...view.host.querySelectorAll('.settings [role=status]')].find((node) => node.textContent === t('feedback.saving'))?.textContent;
    equal(pending(), t('feedback.saving'));
    await tick();
    finishSave();
    api.saveSettings = save;
    await tick();
    equal(pending(), undefined);
    const field = view.host.querySelector<HTMLTextAreaElement>('textarea[aria-labelledby="set-reply-style-name"]')!;
    field.focus();
    field.value = 'Explain with game examples.';
    field.dispatchEvent(new InputEvent('input', { data: field.value, inputType: 'insertText', bubbles: true }));
    equal(document.activeElement, field);
    // No blur or change: the real App Escape handler removes Settings while this field still has focus.
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick();
    equal(view.host.querySelector('[data-screen="settings"]'), null);
    equal(stored.replyStyleText, 'Explain with game examples.');
    await open();
    equal(view.host.querySelector<HTMLTextAreaElement>('textarea[aria-labelledby="set-reply-style-name"]')!.value, 'Explain with game examples.');
  } finally {
    view.stop();
    Object.assign(api, original);
    if (place === null) localStorage.removeItem('faber.place');
    else localStorage.setItem('faber.place', place);
  }
});

check('settings keyboard traversal: App restores the recreated opener after keyboard, Settings and quota entry', () => signedIn(async () => {
  const original = { setClock: api.setClock, recents: api.recents };
  const place = localStorage.getItem('faber.place');
  const initial: AppState = {
    vendors: ['claude'], models: [], quotas: [], projects: [], conversations: [], version: '0.0.0', running: { revision: 0, items: [] },
    settings: { setup: 'done', tutorialDone: true, language: 'en', appearance: { base: 'sala' } },
    look: look({ motion: 'none', effects: { ambient: false, texture: false, glow: false } }),
  };
  api.setClock = async () => {};
  api.recents = async () => ({ folders: [], environments: [] });
  const key = (key: string, ctrlKey = false) => window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true, cancelable: true }));
  try {
    for (const area of ['chat', 'project']) {
      localStorage.setItem('faber.place', JSON.stringify({ area }));
      const view = mount(() => createComponent(App, { initial, inbox: { take: () => {} } }));
      try {
        await tick();
        const entries = [['settings', '[data-restore="settings"]'], ['quota-claude', '[data-restore="quota-claude"]']];
        if (area === 'chat') entries.unshift(['composer', '.composer textarea'], ['model', '.composer .model-chip']);
        for (const [source, selector] of entries) {
          const opener = view.host.querySelector<HTMLElement>(selector)!;
          ok(opener, `${area}: ${source} exists`);
          if (source === 'composer' || source === 'model') { opener.focus(); key(',', true); }
          else {
            // The title bar's toggle only opens a sidebar that is closed (narrow window); a docked one is already reachable.
            const toggle = view.host.querySelector<HTMLButtonElement>('.top .side-toggle');
            if (toggle?.getAttribute('aria-expanded') === 'false') toggle.click();
            await tick();
            opener.click(); // Clicks need not focus their button on every platform.
          }
          await tick();
          ok(opener.closest('.shell')?.classList.contains('under'), 'entry leaves the shell mounted beneath');
          equal(document.activeElement, view.host.querySelector('.s-nav button'), 'Back receives entry focus');
          if (source.startsWith('quota-')) ok(view.host.querySelector('.s-nav button[aria-current="true"]')?.textContent?.includes(en['set.subscriptions']));
          key(',', true); // Repeating the shortcut must not replace the original opener with Back.
          if (source === 'settings') view.host.querySelector<HTMLButtonElement>('.s-nav button')!.click();
          else key('Escape');
          await tick();
          equal(view.host.querySelector('.settings'), null);
          equal(document.activeElement, view.host.querySelector(selector), `${area}: closing restores ${source} in the new shell`);
        }
      } finally { view.stop(); }
    }
  } finally {
    Object.assign(api, original);
    forgetSection();
    if (place === null) localStorage.removeItem('faber.place');
    else localStorage.setItem('faber.place', place);
  }
}));

check('settings keyboard traversal: saved snapshots retain focused web choices and their Tab order', async () => {
  const [snapshot, setSnapshot] = createSignal({ settings: SHOWN, vendors: ['claude'] as Vendor[] });
  const view = mount(() => createComponent(Settings, {
    look: look(), get saved() { return snapshot().settings; }, get vendors() { return snapshot().vendors; },
    quotas: {}, now: 0, start: 'accounts', onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true,
  }));
  try {
    const choices = () => [...view.host.querySelectorAll<HTMLButtonElement>('#set-web-pick button')];
    const original = choices();
    equal(original.length, 2);
    for (const button of original) {
      button.focus();
      setSnapshot({ ...snapshot(), settings: { ...snapshot().settings, notificationSound: !snapshot().settings.notificationSound } });
      await tick();
      deepEqual(choices(), original, 'an unrelated save keeps both native Tab stops');
      equal(document.activeElement, button, 'the focused choice survives the saved snapshot');
    }
    // A newly connected AI inserts Stored copy before Live without moving focus to the new choice.
    setSnapshot({ ...snapshot(), vendors: ['claude', 'codex'] });
    await tick();
    equal(choices().length, 3);
    equal(choices()[0], original[0]);
    equal(choices()[2], original[1]);
    equal(document.activeElement, original[1]);
    useLanguage('pt-BR');
    await tick();
    equal(choices()[2], original[1], 'translated labels keep the same focused choice');
    equal(choices()[2]!.textContent, ptBR['set.webSearch.live']);
    equal(document.activeElement, original[1]);
  } finally {
    view.stop();
    useLanguage('en');
    forgetSection();
  }
});

check('settings keyboard traversal: entry, reading order, hidden controls and visible rings at 720 px', () => signedIn(async () => {
  const motion = document.documentElement.dataset.motion;
  document.documentElement.dataset.motion = 'none';
  const original = { projectProof: api.projectProof, projectGoals: api.projectGoals };
  api.projectProof = async () => ({ commands: ['npm test'], setup: [], declared: [], source: 'none', confirmed: true, changed: false });
  api.projectGoals = async () => ({ auto: false, capUsd: 2, spentUsd: 0, goals: [], capSeen: true, checks: [], canWatchCrashes: false });
  const opener = document.createElement('input');
  document.body.append(opener);
  const selector = 'button, input, select, textarea, a[href], [tabindex]';
  try {
    for (const language of ['en', 'pt-BR', 'es', 'fr', 'de'] as const) {
      useLanguage(language);
      opener.focus();
      const view = mount(() => createComponent(Settings, {
        look: look(), saved: { permissions: 'ask', replyStyle: 'own' }, vendors: ['claude', 'codex'], quotas: {}, now: 0,
        projects: [{ id: 'p1', name: 'Demo', path: 'C:/fixture/demo' }],
        start: 'general', onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true,
      }));
      try {
        const settings = view.host.querySelector<HTMLElement>('.settings')!;
        settings.style.cssText = 'position:fixed;inset:0;width:720px;height:700px;--accent-text:#777';
        await tick();
        const nav = [...settings.querySelectorAll<HTMLButtonElement>('.s-nav button')];
        equal(document.activeElement, nav[0], 'opening puts focus on Back before the five sections');
        for (const section of nav.slice(1)) {
          section.click();
          await tick();
          const controls = () => [...settings.querySelectorAll<HTMLElement>(selector)].filter((el) => !el.matches(':disabled') && !el.closest('[inert]') && el.getClientRects().length > 0);
          const inspect = () => {
            const all = controls();
            deepEqual(all.filter((el) => !el.matches('.s-search')).slice(0, nav.length), nav, 'navigation precedes the section controls in reading order');
            for (const el of all) {
              equal(el.tabIndex, 0, `native Tab order: ${el.outerHTML}`);
              el.focus();
              equal(document.activeElement, el, `reachable control: ${el.outerHTML}`);
              const color = el.matches('input[type=color]');
              if (color && !document.hasFocus()) {
                // Hidden WebKit cannot activate :focus-within; inspect the explicit rule as styles.check.ts does.
                const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule);
                const rule = rules.find((rule) => rule.selectorText.includes('.dot.custom:has(input:focus-visible)') && rule.selectorText.includes('.dot.custom input:focus-visible'));
                ok(rule, 'the custom color wheel and its input have an explicit keyboard focus rule');
                equal(rule.style.getPropertyValue('outline'), '2px solid var(--ink-2)', 'the color wheel uses the shared focus ring');
                equal(rule.style.getPropertyValue('outline-offset'), '2px', 'the color wheel ring stays outside the control');
              } else {
                const ring = getComputedStyle(color ? el.parentElement! : el);
                if (el.matches(':focus-visible') || color) ok(parseFloat(ring.outlineWidth) > 0 && ring.outlineStyle !== 'none' && ring.outlineColor !== 'rgba(0, 0, 0, 0)', `visible focus ring: ${el.outerHTML}`);
              }
            }
          };
          inspect();
          // A closed fold contributes no stops; opening it exposes native controls in the same order.
          for (const fold of settings.querySelectorAll<HTMLButtonElement>('.st-fold-head, .pset-head, .st-q, .more')) {
            fold.click();
            await tick();
            if (fold.matches('.pset-head')) {
              ok(settings.querySelector('[data-testid="proof-edit"]'), 'the seeded project exposes its check controls');
              equal(settings.querySelector<HTMLInputElement>('#pset-p1-goals-switch')!.disabled, false, 'goal control is enabled');
            }
            inspect();
            fold.click();
            await tick();
            const bodyId = fold.getAttribute('aria-controls');
            const body = bodyId ? settings.querySelector(`#${bodyId}`) : null;
            for (const el of body?.querySelectorAll<HTMLElement>(selector) ?? []) ok(el.closest('[inert]'), 'departing controls cannot receive Tab');
          }
        }
      } finally { view.stop(); }
      equal(document.activeElement, opener, 'closing returns focus to the connected opener');
    }
  } finally {
    Object.assign(api, original);
    opener.remove();
    useLanguage('en');
    forgetSection();
    // The walk clicks every navigation entry, Shortcuts too, and no list is mounted here to close it: left open, the next
    // App drew it and its Tab trap took focus from the sidebar's (macOS, shell: changing work area).
    closeShortcuts();
    if (motion === undefined) delete document.documentElement.dataset.motion;
    else document.documentElement.dataset.motion = motion;
  }
}));

check('settings keyboard traversal: returning from account cards leaves focus restoration to the caller', async () => {
  const opener = document.createElement('input');
  document.body.append(opener);
  opener.focus();
  const view = mount(() => createComponent(Settings, {
    look: look(), saved: {}, vendors: [], quotas: {}, now: 0, start: 'accounts', kept: factory(),
    onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true,
  }));
  try { await tick(); equal(document.activeElement, opener, 'kept Settings does not steal restored focus'); }
  finally { view.stop(); opener.remove(); forgetSection(); }
});

check('settings: opening again lands on the section that was open', () => {
  const props = { look: look(), saved: SHOWN, vendors: [], quotas: {}, now: 0, onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true };
  const first = mount(() => createComponent(Settings, props));
  const item = (host: HTMLElement, key: 'set.appearance' | 'set.general') => [...host.querySelectorAll<HTMLButtonElement>('button.item')].find((b) => b.textContent?.includes(en[key] as string))!;
  item(first.host, 'set.appearance').click();
  first.stop();
  const again = mount(() => createComponent(Settings, props));
  try {
    equal(item(again.host, 'set.appearance').getAttribute('aria-current'), 'true');
  } finally {
    item(again.host, 'set.general').click();
    again.stop();
  }
});

check('accounts spend days: details show the total, daily bars and excluded unknown costs at 720 px', () => signedIn(async () => {
  useLanguage('de');
  const days = Array.from({ length: 30 }, (_, i) => [20000 + i, i === 29 ? 2.5 : 0, i === 28 ? 3 : 0]);
  const usage = [{ vendor: 'claude', state: 'ok', ownSpendUsd: 2.5, spendDays: days, unmetered: 0, windows: [] }] as unknown as VendorUsage[];
  const view = mount(() => createComponent(Settings, {
    look: look(), saved: {}, vendors: ['claude'], start: 'accounts', now: Date.now(), usage, quotas: {},
    onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true,
  }));
  try {
    const settings = view.host.querySelector<HTMLElement>('.settings')!;
    settings.style.cssText = 'position:fixed;inset:0;width:720px;height:700px';
    await tick(); await tick();
    const card = view.host.querySelector<HTMLElement>('.acct[data-vendor="claude"]')!;
    viewAccounts(view.host);
    await tick();
    card.querySelector<HTMLButtonElement>('#acct-claude-details')!.click();
    await tick();
    const fold = card.querySelector<HTMLButtonElement>('#acct-claude-spend')!;
    ok(fold.textContent!.includes('2,50'), 'the total uses the chosen language');
    fold.click(); await tick();
    equal(card.querySelectorAll('#acct-claude-spend-body .urow').length, 30);
    // The rows slide into place (FLIP); measure once they have settled.
    await Promise.all(card.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => undefined)));
    ok(card.scrollWidth <= card.clientWidth + 1, `daily values fit within the card (${card.scrollWidth} > ${card.clientWidth})`);
    ok(card.textContent!.includes('Unbekannte Kosten'));
    ok(card.textContent!.includes('3 Anfragen'), 'unknown costs are counted across all 30 days');
  } finally { view.stop(); useLanguage('en'); }
}));

check('settings: the hooks fold reads and shows previews only while open', async () => {
  const previous = api.hookList;
  let reads = 0;
  api.hookList = async () => { reads++; return [{ file: 'project/.claude/settings.json', event: 'PreToolUse', command: 'check', length: 17, unreadable: false }, { file: 'broken.json', event: '', command: '', length: 0, unreadable: true }]; };
  const view = mount(() => createComponent(Settings, {
    look: look(), saved: SHOWN, vendors: [], quotas: {}, now: 0,
    start: 'access', onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true,
  }));
  try {
    equal(reads, 0);
    view.host.querySelector<HTMLButtonElement>('#set-hooks-q')!.click();
    await tick();
    equal(reads, 1);
    const text = view.host.querySelector('#set-hooks-more')!.textContent!;
    ok(text.includes('PreToolUse') && text.includes('check') && text.includes('project/.claude/settings.json'));
    ok(text.includes('broken.json'));
    view.host.querySelector<HTMLButtonElement>('#set-hooks-q')!.click();
    view.host.querySelector<HTMLButtonElement>('#set-hooks-q')!.click();
    await tick();
    equal(reads, 2);
  } finally { api.hookList = previous; view.stop(); }
});

check('report a problem: Settings previews the exact fields and Cancel opens nothing', async () => {
  const oldReport = api.problemReport;
  const oldOpen = api.openLink;
  let opened = 0;
  api.problemReport = async (language, crash) => {
    equal(language, 'en');
    equal(crash, false);
    return { version: '1.2.3', environment: 'Build commit: abc123\nOperating system: windows 10', url: 'https://github.com/example' };
  };
  api.openLink = async () => { opened++; };
  const view = mount(() => createComponent(Settings, {
    look: look(), saved: {}, vendors: [], quotas: {}, now: Date.now(), onSave: async () => true, start: 'about',
    onClose: () => {}, onOpenSetup: () => {},
  }));
  try {
    const button = view.host.querySelector<HTMLButtonElement>('[data-opt="set-report"] button');
    ok(button, 'the action is in About');
    button.click();
    await frames();
    const dialog = document.querySelector<HTMLDialogElement>('dialog[open][aria-labelledby="report-title"]');
    ok(dialog, 'the preview opens');
    ok(dialog.textContent?.includes('1.2.3') && dialog.textContent.includes('Build commit: abc123'), 'the exact values are visible');
    const cancel = [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Cancel');
    ok(cancel, 'Cancel is available');
    cancel.click();
    await frames();
    equal(opened, 0, 'Cancel never opens the browser');
    equal(document.querySelector('dialog[open][aria-labelledby="report-title"]'), null);
  } finally { view.stop(); api.problemReport = oldReport; api.openLink = oldOpen; }
});

// General > Storage: what `storage_usage` sends for a data folder with an unreadable folder, a removed project and loose copies.
const STORAGE = {
  totalBytes: null,
  freeBytes: 24 * 1024 ** 3,
  byKind: { copies: 3.1 * 1024 ** 3, reports: 1.6 * 1024 ** 3, tools: 1.5 * 1024 ** 3, rewind: null, helperTranscripts: 0.6 * 1024 ** 3, conversations: 40 * 1024 ** 2, rest: 0 },
  copiesByProject: { shop: 2 * 1024 ** 3, gone: 1024 ** 3, broken: null },
  unassignedCopyBytes: 0.1 * 1024 ** 3,
  partial: true,
};

// The space used is measured in About; the data folder's own row stays in General (boards 6-20).
const storageView = (projects = [{ id: 'shop', name: 'Shop', path: 'C:/shop' }, { id: 'broken', name: 'Broken', path: 'C:/broken' }], start: 'about' | 'general' = 'about') => {
  forgetSection();
  return mount(() => createComponent(Settings, {
    look: look(), saved: SHOWN, vendors: [], quotas: {}, now: 0, projects, start,
    onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true,
  }));
};

check('storage: General measures only when the fold opens or Measure again is pressed, lists every kind and copies by project, and an unknown size is never 0', async () => {
  const previous = api.storageUsage;
  let reads = 0;
  api.storageUsage = async () => { reads++; return STORAGE; };
  const view = storageView();
  try {
    await tick();
    equal(reads, 0, 'a closed fold measures nothing');
    ok(!view.host.querySelector('.store'), 'the view is not in the page while closed');
    const head = view.host.querySelector<HTMLButtonElement>('#set-storage')!;
    ok(head.closest('.st-group')!.querySelector('.st-title')!.textContent === en['brand.name'], 'it sits in About, under the name of Faber');
    head.click();
    await tick();
    equal(reads, 1);
    const store = view.host.querySelector<HTMLElement>('.store')!;
    const [kinds, copies] = [...store.querySelectorAll<HTMLUListElement>('.store-list')];
    const rows = (list: HTMLElement) => [...list.querySelectorAll('.store-row')].map((row) => [row.querySelector('.store-name')!.textContent, row.querySelector('.num')!.textContent]);
    const kindRows = rows(kinds);
    deepEqual(kindRows.map(([name]) => name), ['Conversation copies', 'Reports', 'Tools', 'Helper transcripts', 'Conversations', 'Saved files for going back', 'Everything else'], 'biggest first, unknown after, the rest last');
    equal(kindRows[5][1], 'Unknown', 'a size that could not be read says so');
    ok(kindRows[6][1] !== 'Unknown' && kindRows[6][1]!.startsWith('0'), `a real zero stays a zero: ${kindRows[6][1]}`);
    ok(kindRows[0][1]!.includes('GB'), `large sizes read in gigabytes: ${kindRows[0][1]}`);
    ok(store.querySelector('.st-ctl .store-total')!.textContent === 'Unknown', 'the total is unknown when a kind is');
    ok(store.textContent!.includes('free on this drive'), 'the free space of the drive is shown');
    ok(store.textContent!.includes(en['set.storage.partial']), 'a partial reading says the sizes may be larger');
    deepEqual(rows(copies).map(([name]) => name), ['Shop', 'A removed project', 'Broken', 'Not linked to a project'], 'biggest first, copies with no project last');
    equal(rows(copies)[2][1], 'Unknown');
    const again = [...store.querySelectorAll<HTMLButtonElement>('button')];
    deepEqual(again.map((b) => b.textContent), [en['set.storage.again']], 'the only control measures again: no clean-up is offered yet');
    again[0].focus();
    again[0].click();
    ok(again[0].getAttribute('aria-disabled') === 'true' && store.getAttribute('aria-busy') === 'true', 'measuring again waits and keeps the old figures');
    equal(document.activeElement, again[0], 'the button keeps focus while it measures');
    again[0].click();
    ok(store.querySelectorAll('.store-row').length > 0);
    await tick();
    equal(reads, 2);
    head.click();
    // The closed fold keeps its body only for its exit (at most --dur-exit), then lets it go.
    await leave();
    ok(!view.host.querySelector('.store'), 'closed again, the view leaves the page');
    head.click(); await tick();
    equal(reads, 3, 'opening again measures again');
  } finally { api.storageUsage = previous; view.stop(); }
});

check('storage: pressing every control of the view reads and asks nothing, and a failed reading offers Try again', async () => {
  const calls: string[] = [];
  const saved = new Map<string, unknown>();
  const shared = api as unknown as Record<string, unknown>;
  for (const [name, fn] of Object.entries(shared)) {
    if (typeof fn !== 'function') continue;
    saved.set(name, fn);
    shared[name] = (...args: unknown[]) => { calls.push(name); return (fn as (...a: unknown[]) => unknown)(...args); };
  }
  let fail = true;
  shared.storageUsage = async () => { calls.push('storageUsage'); if (fail) throw 'error.store.read'; return { ...STORAGE, partial: false, copiesByProject: {}, unassignedCopyBytes: 0 }; };
  const view = storageView([]);
  try {
    view.host.querySelector<HTMLButtonElement>('#set-storage')!.click();
    await tick();
    const store = view.host.querySelector<HTMLElement>('.store')!;
    equal(store.querySelector('[role="alert"]')!.textContent, en['error.store.read']);
    ok(!store.querySelector('.store-row'), 'a failed reading shows no sizes, not zeros');
    fail = false;
    calls.length = 0;
    for (const button of store.querySelectorAll<HTMLButtonElement>('button')) { equal(button.textContent, en['set.storage.retry']); button.click(); }
    await tick();
    deepEqual(calls, ['storageUsage'], 'the view only reads');
    ok(!document.querySelector('.ask, [role="alertdialog"], dialog[open]'), 'no question is asked');
    ok(!store.querySelector('[role="alert"]'));
    ok(store.textContent!.includes(en['set.storage.noCopies']), 'no copies is said in words');
    ok(!store.textContent!.includes(en['set.storage.partial']));
  } finally {
    for (const [name, fn] of saved) shared[name] = fn;
    view.stop();
  }
});

check('storage: the new destination is shown and Reset restores the default folder', async () => {
  const saved = { storageChoice: api.storageChoice, storageChoose: api.storageChoose, storageUsage: api.storageUsage };
  const initial = { folder: 'D:/Faber-storage', custom: true, locked: false, notice: null, ask: false };
  const resetTo = { ...initial, folder: 'C:/Profile/Faber', custom: false };
  const calls: boolean[] = [];
  api.storageChoice = async () => initial;
  api.storageChoose = async (reset) => { calls.push(reset); return reset ? resetTo : null; };
  api.storageUsage = async () => STORAGE;
  const view = storageView(undefined, 'general');
  try {
    await tick();
    const row = view.host.querySelector('[data-opt="set-storage-location"]')!;
    ok(row.textContent?.includes(en['set.storage.location']));
    equal(row.querySelector('.st-hint')?.textContent, initial.folder);
    const buttons = [...row.querySelectorAll<HTMLButtonElement>('.st-ctl button')];
    const [change, reset] = buttons;
    equal(change.textContent, en['set.storage.change']);
    equal(reset.textContent, en['set.storage.reset']);
    change.click();
    await tick();
    equal(row.querySelector('.st-hint')?.textContent, initial.folder, 'cancelling keeps the current folder');
    reset.click();
    await tick();
    deepEqual(calls, [false, true]);
    equal(row.querySelector('.st-hint')?.textContent, resetTo.folder);
    equal(reset.getAttribute('aria-disabled'), 'true');
  } finally {
    Object.assign(api, saved);
    view.stop();
  }
});

check('storage: Faber goes to another disk after the person sees the size and that it fits, back the same way, and old files go only after a second click', async () => {
  const saved = { ...api };
  const calls: string[] = [];
  const GB = 1024 ** 3;
  let status: Awaited<ReturnType<typeof api.placeStatus>> = { folder: 'C:/Users/ana/AppData/Roaming/Faber', custom: false, movable: true, program: 'C:/Users/ana/AppData/Local/Faber', old: [], last: { at: 1, stopped: 'busy', detail: 'C:/x/open.db' } };
  let picked: string | null = null;
  let room = 100 * GB;
  let plans: ((fail?: string) => void)[] = [];
  api.storageChoice = async () => ({ folder: 'C:/Users/ana/AppData/Roaming/Faber', custom: false, locked: false, notice: null, ask: false });
  api.placeStatus = async () => status;
  api.placePick = async () => { calls.push('pick'); return picked; };
  api.placePlan = (usual, program) => new Promise((resolve, reject) => {
    calls.push(`plan ${usual} ${program}`);
    plans.push((fail) => (fail ? reject(fail) : resolve({ folder: usual ? 'C:/usual' : 'D:/Faber', files: 9, bytes: 12 * GB, free: room, enough: room > 12 * GB })));
  });
  api.placeMove = async (usual, program) => { calls.push(`move ${usual} ${program}`); };
  api.placeRemoveOld = async () => { calls.push('remove'); status = { ...status, old: [] }; return []; };
  let view = storageView(undefined, 'general');
  const answer = async (fail?: string) => { const waiting = plans; plans = []; for (const one of waiting) one(fail); await tick(); await tick(); };
  const button = (text: string) => [...view.host.querySelectorAll<HTMLButtonElement>('button')].find((one) => one.textContent === text)!;
  const press = async (text: string) => { button(text).click(); await tick(); await tick(); };
  const text = () => view.host.querySelector('.store-move')!.textContent!;
  try {
    await tick(); await tick();
    equal(view.host.querySelector('[data-opt="set-place"] .st-hint')?.textContent, status.folder);
    ok(!view.host.querySelector('[data-opt="set-storage-location"]'), 'one question about the disk, not two');
    ok(text().includes(en['set.place.stopped']) && text().includes('C:/x/open.db'), 'why the last move stopped, with the file');
    ok(!button(en['set.place.usual']), 'it is at the usual place already');
    await press(en['set.place.change']);
    deepEqual(calls, ['pick']);
    ok(!view.host.querySelector('.store-ask'), 'closing the folder window changes nothing');
    picked = 'D:/Faber';
    await press(en['set.place.change']);
    ok(text().includes('D:/Faber') && text().includes(en['set.place.measuring']));
    await press(en['set.place.go']);
    ok(!calls.some((call) => call.startsWith('move')), 'nothing moves before the size is known');
    await press(en['set.place.takeData']);
    deepEqual(calls.slice(-2), ['plan false true', 'plan false false']);
    room = GB;
    await answer();
    ok(text().includes('only 1'), `it says that it does not fit: ${text()}`);
    equal(button(en['set.place.go']).getAttribute('aria-disabled'), 'true');
    await press(en['set.place.go']);
    ok(!calls.some((call) => call.startsWith('move')));
    room = 100 * GB;
    await press(en['set.place.takeAll']);
    await answer();
    ok(text().includes('12 GB') && text().includes('100 GB'), text());
    await press(en['set.place.go']);
    equal(calls.at(-1), 'move false true');
    view.stop();

    status = { ...status, folder: 'D:/Faber', custom: true, last: { at: 2, stopped: null, detail: null }, old: [{ folder: 'C:/Users/ana/AppData/Roaming/Faber', bytes: 12 * GB }] };
    view = storageView(undefined, 'general');
    await tick(); await tick();
    ok(!text().includes(en['set.place.stopped']));
    await press(en['set.place.usual']);
    await answer('error.place.old');
    ok(view.host.querySelector('.store-move [role="alert"]')!.textContent!.includes(en['error.place.old']), 'why it cannot go back yet');
    await press(en['set.place.oldRemove']);
    ok(!calls.includes('remove') && text().includes('free 12 GB'), 'it says the room it frees and asks first');
    view.host.querySelector<HTMLButtonElement>('.store-ask .btn.danger')!.click();
    await tick(); await tick(); await tick();
    equal(calls.at(-1), 'remove');
    ok(!view.host.querySelector('[data-opt="set-place-old"]'));
  } finally {
    Object.assign(api, saved);
    view.stop();
  }
  const keys = Object.keys(en).filter((key) => /^(?:set|error|reason|first)\.place/.test(key)) as (keyof typeof en)[];
  equal(keys.length, 37);
  for (const [code, words] of Object.entries({ ptBR, es, fr, de })) for (const key of keys) ok(typeof words[key] === 'string' && words[key] !== en[key], `${code}: ${key}`);
});

check('storage: every language has the view written by hand, and the closed line fits its row', () => {
  const keys = Object.keys(en).filter((key) => key.startsWith('set.storage') || key === 'set.group.storage') as (keyof typeof en)[];
  equal(keys.length, 44);
  const written = (value: unknown) => typeof value === 'string' ? value.length > 0 : !!value && typeof value === 'object' && 'one' in value && 'other' in value;
  for (const [code, words] of Object.entries({ ptBR, es, fr, de })) {
    for (const key of keys) ok(written(words[key]), `${code}: ${key}`);
    for (const key of ['set.storage.moveConfirm', 'set.storage.movePending', 'set.storage.oldConfirm', 'moving.title', 'moving.note', 'reason.storage.moveChanged', 'error.storage.moveInterrupted'] as const) ok(words[key] !== en[key], `${code}: ${key} is not left in English`);
    ok((words['moving.progress'] as string).includes('{number}') && (words['moving.progress'] as string).includes('{copied}'), `${code}: the progress keeps its numbers`);
    for (const key of ['set.storage', 'set.storage.kind.copies', 'set.storage.kind.rewind', 'set.storage.sweep', 'set.storage.unknown'] as const) ok(words[key] !== en[key], `${code}: ${key} is not left in English`);
    ok((words['set.storage.free'] as string).includes('{size}'), `${code}: the free space keeps its size`);
  }
  for (const words of [en, ptBR, es, fr, de]) ok(words['set.storage.line'].length <= 70, words['set.storage.line']);
});

check('storage: tools in the main folder move at the next start, a waiting move can be cancelled, what stayed is named, and old copies need a second click', async () => {
  const saved = { storageChoice: api.storageChoice, storageUsage: api.storageUsage, storageMove: api.storageMove, storageMoveRequest: api.storageMoveRequest, storageMoveCancel: api.storageMoveCancel, storageMoveRemove: api.storageMoveRemove };
  const calls: string[] = [];
  const idle = { movable: 3, movableBytes: 2.5 * 1024 ** 3, pending: false, oldBytes: 0, last: null };
  let state: Awaited<ReturnType<typeof api.storageMove>> = idle;
  api.storageChoice = async () => ({ folder: 'D:/Chosen/Faber-storage', custom: true, locked: false, notice: null, ask: false });
  api.storageUsage = async () => STORAGE;
  api.storageMove = async () => { calls.push('read'); return state; };
  // A conversation is working: the request is saved and the move waits for the next start.
  api.storageMoveRequest = async () => { calls.push('request'); state = { ...idle, pending: true }; return false; };
  api.storageMoveCancel = async () => { calls.push('cancel'); state = idle; };
  api.storageMoveRemove = async () => { calls.push('remove'); state = { ...state, oldBytes: 0, last: null }; };
  let view = storageView(undefined, 'general');
  try {
    await tick();
    const location = view.host.querySelector<HTMLElement>('.storage-location')!;
    const row = () => location.querySelector('[data-opt="set-storage-move"]');
    ok(row()!.textContent!.includes(en['set.storage.move']), 'the tools still in the main folder have their own row');
    ok(row()!.textContent!.includes('3 tools') && row()!.textContent!.includes('GB'), `it says how many and how big: ${row()!.textContent}`);
    row()!.querySelector<HTMLButtonElement>('button')!.click();
    await tick();
    deepEqual(calls, ['read'], 'Move here asks first and saves nothing');
    const ask = location.querySelector<HTMLElement>('.store-ask')!;
    equal(ask.querySelector('p')!.textContent, en['set.storage.moveConfirm']);
    const back = [...ask.querySelectorAll<HTMLButtonElement>('button')][1];
    equal(back.textContent, en['set.storage.moveBack']);
    back.click();
    await tick();
    ok(!location.querySelector('.store-ask'), 'Cancel takes the question away');
    row()!.querySelector<HTMLButtonElement>('button')!.click();
    await tick();
    const now = location.querySelector<HTMLElement>('.store-ask')!.querySelector<HTMLButtonElement>('.btn.primary')!;
    equal(now.textContent, en['set.storage.moveNow']);
    now.click();
    await tick(); await tick();
    deepEqual(calls, ['read', 'request', 'read']);
    ok(location.textContent!.includes(en['set.storage.movePending']), 'a move that waits says when it runs');
    ok(!row(), 'and is not offered twice');
    const cancel = [...location.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === en['set.storage.moveCancel'])!;
    cancel.click();
    await tick(); await tick();
    deepEqual(calls.slice(3), ['cancel', 'read']);
    ok(row(), 'cancelled, the tools can be moved again');

    // After a move at start: what moved, what stayed and why, how it stopped, and the originals kept.
    state = {
      movable: 0, movableBytes: 0, pending: false, oldBytes: 2 * 1024 ** 3,
      last: { moved: ['notes', 'kokoro'], bytes: 2 * 1024 ** 3, left: [{ id: 'voice-clone', reason: 'reason.storage.moveInUse' }], stopped: 'error.storage.moveSpace' },
    };
    // The location sits outside the fold, so the page is built again to read the new state.
    view.stop();
    view = storageView(undefined, 'general');
    await tick(); await tick();
    const shown = view.host.querySelector<HTMLElement>('.storage-location')!;
    ok(shown.textContent!.includes('Moved 2 tools'), `the result says what moved: ${shown.textContent}`);
    ok(shown.textContent!.includes(en['reason.storage.moveInUse']), 'and why a tool stayed');
    ok(shown.textContent!.includes(en['error.storage.moveSpace']), 'and why the move stopped');
    ok(!shown.querySelector('[data-opt="set-storage-move"]'), 'nothing left to move offers nothing');
    const old = shown.querySelector('[data-opt="set-storage-old"]')!;
    ok(old.textContent!.includes(en['set.storage.old']) && old.textContent!.includes('GB'));
    old.querySelector<HTMLButtonElement>('button')!.click();
    await tick();
    ok(!calls.includes('remove'), 'Remove asks first');
    const confirm = shown.querySelector<HTMLElement>('.store-ask')!;
    equal(confirm.querySelector('p')!.textContent, en['set.storage.oldConfirm']);
    confirm.querySelector<HTMLButtonElement>('.btn.danger')!.click();
    await tick(); await tick();
    equal(calls.filter((call) => call === 'remove').length, 1);
    ok(!shown.querySelector('[data-opt="set-storage-old"]'), 'removed, the old copies are gone from the view');
  } finally {
    Object.assign(api, saved);
    view.stop();
  }
});

check('storage: the move at start shows its tool and bytes over the first frame', () => {
  const host = document.body.appendChild(document.createElement('div'));
  const stop = render(() => createComponent(MovingTools, { progress: { number: 2, total: 5, copied: 512 * 1024 ** 2, bytes: 1024 ** 3, done: false } }), host);
  try {
    const status = host.querySelector<HTMLElement>('.moving-tools')!;
    equal(status.getAttribute('role'), 'status');
    equal(status.querySelector('.moving-tools-title')!.textContent, en['moving.title']);
    ok(status.textContent!.includes('Tool 2 of 5'), status.textContent!);
    ok(status.textContent!.includes('MB') && status.textContent!.includes('GB'), `copied and total sizes are shown: ${status.textContent}`);
    ok(getComputedStyle(status).position === 'fixed' && Number(getComputedStyle(status).zIndex) > 100, 'it sits above the first frame');
  } finally { stop(); host.remove(); }
});

check('tool update: only the broken part\'s line shows on its own card, calm and inside the card at 720 px in the longest language, and Report copies what Faber saw', async () => {
  const languages = { en, 'pt-BR': ptBR, es, fr, de } as const;
  const kinds = ['guide', 'tools', 'skills', 'models'] as const;
  for (const [language, words] of Object.entries(languages)) {
    for (const kind of kinds) {
      const key = `sentinel.${kind}` as const;
      ok(words[key].includes('{tool}'), `${language}: ${key} names the tool`);
      if (language !== 'en') ok(words[key] !== en[key], `${language}: ${key} is written in its language`);
    }
  }
  const longest = (Object.keys(languages) as (keyof typeof languages)[])
    .reduce((a, b) => (Math.max(...kinds.map((k) => languages[b][`sentinel.${k}`].length)) > Math.max(...kinds.map((k) => languages[a][`sentinel.${k}`].length)) ? b : a));
  const words = languages[longest];
  useLanguage(longest);
  const broken = [{ vendor: 'claude', kind: 'guide', version: '2.1.401', saw: 'faber-guide not listed among 2 plugins and skills' }] as const;
  const wasCheck = api.setupCheck;
  api.setupCheck = async (vendor): Promise<CheckResult> => ({ vendor, installed: true, account: 'signedIn', canInstall: false, ...(vendor === 'claude' ? { broken: [...broken] } : {}) });
  const oldClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  let copied = '';
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copied = text; } } });
  const motion = document.documentElement.dataset.motion;
  document.documentElement.dataset.motion = 'none';
  const view = mount(() => createComponent(Settings, {
    look: look(), saved: {}, vendors: ['claude', 'codex'], start: 'accounts', now: Date.now(), quotas: {},
    onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true,
  }));
  try {
    view.host.querySelector<HTMLElement>('.settings')!.style.cssText = 'position:fixed;inset:0;width:720px;height:700px';
    await tick(); await tick();
    const card = view.host.querySelector<HTMLElement>('.acct[data-vendor="claude"]')!;
    const lines = card.querySelectorAll('.acct-broke p');
    equal(lines.length, 1, 'exactly the broken part has a line');
    equal(lines[0].textContent, words['sentinel.guide'].replace('{tool}', 'Claude'));
    for (const other of ['codex', 'gemini']) {
      equal(view.host.querySelector(`.acct[data-vendor="${other}"] .acct-broke`), null, `${other}: nothing broken, no line`);
    }
    const line = card.querySelector<HTMLElement>('.acct-broke')!;
    ok(!line.closest('.err') && !line.querySelector('[role="alert"]'), 'a calm line, not an error (C001)');
    const right = card.getBoundingClientRect().right;
    const wide = [...card.querySelectorAll<HTMLElement>('*')].filter((e) => e.getBoundingClientRect().right > right + 1)
      .map((e) => `${e.tagName.toLowerCase()}.${e.className} ${Math.round(e.getBoundingClientRect().right - right)}px`);
    ok(card.scrollWidth <= card.clientWidth + 1, `${longest}: the line fits the card at 720 px (${card.scrollWidth} > ${card.clientWidth}: ${wide.join(', ')})`);
    const report = line.querySelector<HTMLButtonElement>('button')!;
    const box = report.getBoundingClientRect();
    const inside = card.getBoundingClientRect();
    ok(box.left >= inside.left && box.right <= inside.right + 1, `${longest}: Report stays inside the card`);
    equal(report.textContent, words['sentinel.report']);
    report.click();
    await tick(); await tick();
    ok(copied.includes('Claude 2.1.401') && copied.includes('guide: faber-guide not listed'), `Report copies what Faber saw: ${copied}`);
    equal(report.textContent, words['answer.copied']);
  } finally {
    view.stop();
    api.setupCheck = wasCheck;
    document.documentElement.dataset.motion = motion;
    if (oldClipboard) Object.defineProperty(navigator, 'clipboard', oldClipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
    useLanguage('en');
  }
});

check('settings: Your AIs are compact rows (name, state, quota, one action); the figures open behind View account, and Install is for the AI that is not there', () => signedIn(async () => {
  useLanguage('en');
  const until = Math.floor(Date.now() / 1000) + 3 * 86_400 + 3_600;
  const usage = [{ vendor: 'claude', plan: 'max', state: 'ok', learning: false, relearning: false, foreignUse: false, overageOn: false, billedPerUse: false,
    billingUnknown: false, askForPlan: false, paidPossible: false, ownSpendUsd: 0, unmetered: 0, counting: false,
    windows: [{ name: 'seven_day', used: 0.38, elapsed: 0.5, expected: 0.5, resetsAt: until, readAt: Date.now(), uncounted: null }] }] as unknown as VendorUsage[];
  let manage = 0;
  const view = mount(() => createComponent(Settings, {
    look: look(), saved: {}, vendors: ['claude'], start: 'accounts', now: Date.now(), usage,
    quotas: { 'claude:seven_day': { vendor: 'claude', window: 'seven_day', used: 0.38, resetsAt: until } },
    onClose: () => {}, onOpenSetup: () => { manage++; }, onSave: async () => true,
  }));
  try {
    await tick();
    await tick();
    const titles = [...view.host.querySelectorAll('.st-title')].map((h) => h.textContent);
    deepEqual(titles.slice(0, 2), [en['set.group.yourAis'], en['set.group.newChats']], 'Your AIs, then New conversations');
    const claude = view.host.querySelector<HTMLElement>('.acct[data-vendor="claude"]')!;
    ok(claude.querySelector('.acct-quota')!.textContent!.startsWith(`62% ${en['quota.free']}`), `the quota is said in one line: ${claude.querySelector('.acct-quota')!.textContent}`);
    equal(claude.querySelectorAll('.urow').length, 0, 'the figures are not in the page until they are asked for');
    const view1 = claude.querySelector<HTMLButtonElement>('.acct-head button')!;
    equal(view1.textContent, en['set.acct.view']);
    equal(view1.getAttribute('aria-expanded'), 'false');
    view1.click();
    await tick();
    equal(view1.getAttribute('aria-expanded'), 'true');
    ok(claude.querySelector('.urow'), 'View account opens the bars and the plan');
    const antigravity = view.host.querySelector<HTMLElement>('.acct[data-vendor="gemini"]')!;
    equal(antigravity.querySelector('.acct-pill')!.textContent, en['set.notInstalled']);
    const install = antigravity.querySelector<HTMLButtonElement>('.acct-head button')!;
    equal(install.textContent, en['set.acct.install'], 'an AI that is not there offers Install');
    install.click();
    equal(manage, 1, 'which opens the account cards');
  } finally { view.stop(); }
}));

check('settings: each account button names itself for the focus that comes back when the account cards close', async () => {
  useLanguage('en');
  const view = mount(() => createComponent(Settings, {
    look: look(), saved: {}, vendors: ['claude', 'codex', 'gemini'], start: 'accounts', now: Date.now(), quotas: {},
    onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true,
  }));
  try {
    await tick();
    await tick();
    const buttons = [...view.host.querySelectorAll<HTMLButtonElement>('.acct-head button')];
    equal(buttons.length, 3, 'one button in the head of each AI');
    deepEqual(buttons.map((b) => b.dataset.restore), ['acct-claude', 'acct-codex', 'acct-gemini'], 'the shell is drawn again when the cards close, so focus finds its button by this name');
  } finally { view.stop(); }
});

check('settings: General keeps its rows under You, Startup, Maintenance and Storage as on board 6-20, the data folder is a row, and Shortcuts is in the navigation, not a row', async () => {
  useLanguage('en');
  const view = mount(() => createComponent(Settings, {
    look: look(), saved: {}, vendors: [], quotas: {}, now: 0, start: 'general', projects: [], onTour: () => {},
    onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true,
  }));
  try {
    await tick();
    const titles = [...view.host.querySelectorAll('.s-main .st-title')].map((h) => h.textContent);
    ok(titles.includes(en['set.group.you']) && titles.includes(en['set.group.startup']) && titles.includes(en['set.group.upkeep']) && titles.includes(en['set.group.storage']), `the groups of the board: ${titles.join(' | ')}`);
    ok(titles.indexOf(en['set.group.startup']) < titles.indexOf(en['set.group.upkeep']) && titles.indexOf(en['set.group.upkeep']) < titles.indexOf(en['set.group.storage']), 'in that order');
    equal(view.host.querySelector('[data-opt="set-keys"]'), null, 'the keyboard list is no row: it is in the navigation');
    ok(view.host.querySelector('[data-opt="set-storage-location"]'), 'the data folder is a row, not behind a fold');
    equal(view.host.querySelector('#set-storage'), null, 'the measuring is in About');
    // The rows of board 6-20, in its order.
    deepEqual([...view.host.querySelectorAll<HTMLElement>('.s-main [data-opt]')].map((row) => row.dataset.opt).filter((id) => id !== 'set-storage-location'),
      ['set-language', 'set-name', 'set-profile', ...(navigator.userAgent.includes('Windows') ? ['set-autostart', 'set-awake'] : []), 'set-resume-interrupted', 'set-update-check', 'set-previews']);
    equal(view.host.querySelector('[data-opt="set-profile"] .st-hint')!.textContent, en['first.profile.chat'], 'the profile row says the profile in use');
    equal(view.host.querySelector('#set-profile-pick')!.textContent, en['set.profileChange'], 'and its button is the action');
    equal(view.host.querySelector('[data-opt="set-language"] .st-hint'), null, 'Language has no line on the board: its text is behind its "?"');
    equal(view.host.querySelector('[data-opt="set-awake"] .st-hint'), null, 'a row with nothing to add has no line');
  } finally { view.stop(); }
});

check('shown is true: a stricter access or search choice is told apart from a looser one, with the engine\'s own order', () => {
  const same = (patch: Saved, saved: Saved, want: boolean) => equal(stricterPick(patch, saved), want, JSON.stringify([patch, saved]));
  same({ permissions: 'ask' }, {}, true);
  same({ permissions: 'plan' }, { permissions: 'ask' }, true);
  same({ permissions: 'ask' }, { permissions: 'plan' }, false);
  same({ permissions: 'dontAsk' }, { permissions: 'auto' }, false);
  same({ permissions: 'ask' }, { permissions: 'ask' }, false);
  same({ webSearch: 'off' }, {}, true);
  same({ webSearch: 'cached' }, { webSearch: 'off' }, false);
  same({ webSearch: 'live' }, { webSearch: 'off' }, false);
  same({ replyStyle: 'short' }, {}, false);
});

check('settings: the list of languages still shows the one just chosen, though every name in it was drawn again', async () => {
  const [saved, setSaved] = createSignal<Saved>({});
  const view = mount(() => createComponent(Settings, {
    look: look(), get saved() { return saved(); }, vendors: ['claude'], quotas: {}, now: 0, running: 0, start: 'general', onClose: () => {}, onOpenSetup: () => {},
    onSave: async (patch) => { setSaved({ ...saved(), ...patch }); useLanguage(patch.language); return true; },
  }));
  try {
    const list = view.host.querySelector<HTMLSelectElement>('#set-language select, [data-opt="set-language"] select')!;
    for (const code of ['de', 'en', 'pt-BR']) {
      list.value = code;
      list.dispatchEvent(new Event('change', { bubbles: true }));
      await tick();
      equal(list.value, code);
    }
  } finally {
    useLanguage('en');
    view.stop();
  }
});

check('shown is true: Settings says a running reply keeps its access, and that open conversations restart, only while it matters', async () => {
  const [running, setRunning] = createSignal(2);
  const [saved, setSaved] = createSignal<Saved>({});
  const view = mount(() => createComponent(Settings, {
    look: look(), get saved() { return saved(); }, vendors: ['claude'], quotas: {}, now: 0, get running() { return running(); },
    start: 'access', onClose: () => {}, onOpenSetup: () => {},
    onSave: async (patch) => { setSaved({ ...saved(), ...patch }); return true; },
  }));
  try {
    ok(view.host.textContent!.includes(en['access.laterWhenRunning']), 'with replies at work, the new choice is said to start from the next one');
    equal(view.host.textContent!.includes(en['set.startsFresh']), false, 'nothing is pending before a save');
    setRunning(0);
    await tick();
    equal(view.host.textContent!.includes(en['access.laterWhenRunning']), false, 'with nothing running the line goes');
    // Web search sits in AI and models (board 6-22); its save says the same, whatever page it is on.
    navButton(view.host, 'set.subscriptions').click();
    await tick();
    view.host.querySelector<HTMLButtonElement>('[data-opt="set-web"] button[aria-pressed]')!.click();
    await tick();
    await tick();
    ok(view.host.querySelector('.st-later')!.textContent!.includes(en['set.startsFresh']), 'a saved access choice says the next reply starts fresh');
    for (const [code, words] of Object.entries({ ptBR, es, fr, de })) {
      for (const key of ['access.laterWhenRunning', 'set.startsFresh', 'access.stopAsk', 'access.stopApply', 'access.stopKeep', 'composer.keepGoing.onLater', 'set.languageHint', 'model.gone'] as const) {
        ok(words[key] !== undefined && JSON.stringify(words[key]) !== JSON.stringify(en[key]), `${code}: ${key} is written in its own language`);
      }
    }
  } finally { view.stop(); }
});

check('settings search: the registry matches the rows on every page, results open the row and Escape clears before it leaves', async () => {
  // Rows that exist only in some states, or that sit inside a closed fold or a list of the person's own items.
  const sometimes = new Set(['set-tour', 'set-place', 'set-awake', 'set-autostart', 'set-auto-learned', 'set-voice-language', 'set-voice-mic', 'set-voice-model', 'set-voice-words', 'set-contrast', 'set-locked', 'set-file']);
  const inside = /^set-(mcp|storage-(?!location$)|voice-kit|global-memory-|codex|hooks-)/;
  const originalLanguage = 'en';
  try {
    const seen = new Set<string>();
    for (const section of SECTION_NAMES) {
      forgetSection();
      const view = mount(() => createComponent(Settings, { look: look(), saved: { ...SHOWN, defaultModel: { vendor: 'claude', model: 'opus' } }, vendors: ['claude', 'codex'], quotas: {}, now: 0, start: section as never, onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true, onTour: () => {}, onChatFolder: async () => {}, projects: [{ id: 'p1', name: 'Demo', path: 'C:/fixture/demo' }] }));
      try {
        await tick();
        // Codex's extras sit in a closed fold of AI and models.
        view.host.querySelector<HTMLButtonElement>('#set-codex')?.click();
        await tick();
        for (const row of view.host.querySelectorAll<HTMLElement>('[data-opt], [data-fold]')) {
          const id = row.dataset.opt ?? row.dataset.fold!;
          if (!id.startsWith('set-') || inside.test(id)) continue;
          seen.add(id);
          const listed = SETTINGS_ROWS.find(([name]) => name === id);
          ok(listed, `${section}: the row ${id} is in the registry`);
          equal(listed![3], section, `${id} is listed under the section it is on`);
        }
      } finally { view.stop(); }
    }
    for (const [id] of SETTINGS_ROWS) ok(seen.has(id) || sometimes.has(id), `the registry row ${id} is on a page`);
    ok(new Set(SETTINGS_ROWS.map(([id]) => id)).size === SETTINGS_ROWS.length, 'no row is listed twice');

    for (const [code, words] of Object.entries({ en, 'pt-BR': ptBR, es, fr, de })) {
      for (const key of ['set.search', 'set.search.field', 'set.search.results', 'set.search.count', 'set.search.none'] as const) ok(words[key] !== undefined, `${code}: ${key}`);
    }

    forgetSection();
    useLanguage('pt-BR');
    let escapes = 0;
    const count = (e: KeyboardEvent) => { if (e.key === 'Escape') escapes++; };
    window.addEventListener('keydown', count);
    const view = mount(() => createComponent(Settings, { look: look(), saved: SHOWN, vendors: [], quotas: {}, now: 0, start: 'general', onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true }));
    try {
      const field = view.host.querySelector<HTMLInputElement>('input[type="search"]')!;
      equal(field.getAttribute('aria-label'), 'Buscar nas configurações');
      const status = view.host.querySelector('[role="status"]')!;
      const type = async (text: string) => { field.value = text; field.dispatchEvent(new InputEvent('input', { bubbles: true })); await tick(); };
      const rows = () => [...view.host.querySelectorAll<HTMLButtonElement>('.s-found-row')];
      await type('Notif');
      ok(view.host.querySelector('ul.s-found'), 'results are a list');
      ok(rows().some((row) => row.textContent!.includes('Avisos') || row.textContent!.includes(ptBR['set.nav.notifications'])), 'the row says its section');
      equal(status.textContent, ptBR['set.search.count'][rows().length === 1 ? 'one' : 'other'].replace('{n}', String(rows().length)), 'the count is announced');
      const first = status.textContent;
      await type('Notifi');
      await type('Notifiq');
      equal(status.textContent, first, 'the count is read once while results keep the same kind');
      await type('zzzzzz');
      equal(status.textContent, ptBR['set.search.none']);
      await type('ação');
      ok(rows().length > 0, 'accents and case do not matter');
      await type('bloqueados');
      const target = rows()[0]!;
      target.click();
      await tick();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      equal(field.value, '', 'the field is clear after a pick');
      equal(view.host.querySelector('.s-found'), null);
      equal(view.host.querySelector('.s-nav [aria-current="true"]')!.textContent, ptBR['set.nav.browser']);
      ok(view.host.querySelector('[data-opt="set-blocked-hosts"]')!.contains(document.activeElement), 'the row has the focus');
      // A section name finds that section's rows, and a nav click leaves the search.
      await type('Privacidade');
      ok(rows().some((row) => row.textContent!.includes(ptBR['set.privacy'])), 'a section name finds its rows');
      await type('Voz');
      ok(rows().length > 0, 'the voice section name finds rows');
      const arrow = (el: Element, key: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      arrow(field, 'ArrowDown');
      equal(document.activeElement, rows()[0], 'ArrowDown from the field focuses the first result');
      if (rows().length > 1) { arrow(rows()[0]!, 'ArrowDown'); equal(document.activeElement, rows()[1], 'ArrowDown moves to the next result'); arrow(rows()[1]!, 'ArrowUp'); }
      arrow(rows()[0]!, 'ArrowUp');
      equal(document.activeElement, field, 'ArrowUp on the first result returns to the field');
      view.host.querySelectorAll<HTMLButtonElement>('.s-nav .item:not(.s-back)')[1]!.click();
      await tick();
      equal(field.value, '', 'a nav click clears the search');
      equal(view.host.querySelector('.s-found'), null, 'and the section shows');
      await type('contraste');
      rows()[0]!.click();
      await tick();
      for (let i = 0; i < 12; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
      ok(view.host.querySelector('[data-opt="set-contrast"]')!.contains(document.activeElement), 'a row inside a closed fold opens the fold and gets the focus');
      await type('idioma');
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await tick();
      equal(field.value, '', 'Escape clears the search first');
      equal(escapes, 0, 'and does not leave Settings');
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      equal(escapes, 1, 'Escape from an empty field goes on to leave Settings');
    } finally { view.stop(); window.removeEventListener('keydown', count); }
  } finally { useLanguage(originalLanguage); forgetSection(); }
});

check('settings search: a row the page does not show is not offered, and the storage and summary rows are found', async () => {
  const found = async (props: { saved?: Saved; vendors?: Vendor[]; chat?: boolean; projects?: Project[] }, query: string) => {
    forgetSection();
    const view = mount(() => createComponent(Settings, {
      look: look(), saved: { ...SHOWN, ...props.saved }, vendors: props.vendors ?? ['claude'], quotas: {}, now: 0, start: 'general',
      onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true, onChatFolder: props.chat ? async () => {} : undefined, projects: props.projects,
    }));
    try {
      const field = view.host.querySelector<HTMLInputElement>('input[type="search"]')!;
      field.value = query;
      field.dispatchEvent(new InputEvent('input', { bubbles: true }));
      await tick();
      return [...view.host.querySelectorAll('.s-found-row .st-name')].map((name) => name.textContent);
    } finally { view.stop(); }
  };
  const effort = en['set.defaultEffort'];
  equal((await found({}, effort)).includes(effort), false, 'with Auto as the default model there is no effort row');
  ok((await found({ saved: { defaultModel: { vendor: 'claude', model: 'opus' } } }, effort)).includes(effort));
  const folder = en['set.chatFolder'];
  equal((await found({}, folder)).includes(folder), false, 'outside Chat there is no working folder row');
  ok((await found({ chat: true }, folder)).includes(folder));
  ok((await found({}, 'copies')).includes(en['set.storage.location']), 'the row that changes the drive is found');
  equal((await found({}, en['set.summary'])).includes(en['set.summary']), false, 'no Codex, no reasoning summary');
  ok((await found({ vendors: ['codex'] }, en['set.summary'])).includes(en['set.summary']));
  const projects = [{ id: 'p1', name: 'Demo', path: 'C:/fixture/demo' }];
  deepEqual(await found({}, 'pause'), [], 'with no project there is nothing to pause');
  try {
    for (const [language, words] of Object.entries({ en: ['pause', 'resume', 'rules', 'checks'], 'pt-BR': ['pausar', 'retomar', 'regras', 'verificações'], es: ['pausar', 'reanudar', 'reglas', 'comprobaciones'], fr: ['pause', 'reprendre', 'règles', 'vérifications'], de: ['pausieren', 'fortsetzen', 'regeln', 'prüfungen'] })) {
      useLanguage(language);
      for (const word of words) ok((await found({ projects }, word)).includes(t('set.group.yourProjects')), `${language}: "${word}" finds the projects`);
    }
  } finally { useLanguage('en'); }
  forgetSection();
});

check('the key: switched on without computer control, one line says so and opens that Catalog item', async () => {
  const list = api.toolsList;
  const row = (installed: boolean) => ({ id: 'computer-control', installed }) as never;
  let installed = false;
  api.toolsList = async () => [row(installed)];
  try {
    for (const on of [true, false]) {
      for (installed of [false, true]) {
        const opened: string[] = [];
        const view = mount(() => createComponent(Settings, {
          look: look(), saved: { ...SHOWN, seeOtherWindows: on }, vendors: [], quotas: {}, now: 0, start: 'privacy',
          onClose: () => {}, onOpenSetup: () => {}, onSave: async () => true, onCatalogItem: (id: string) => opened.push(id),
        }));
        try {
          await tick();
          await tick();
          const line = view.host.querySelector('[data-computer-missing]');
          equal(!!line, on && !installed, `switch ${on}, installed ${installed}`);
          if (!line) continue;
          ok(line.textContent!.includes(en['set.otherWindowsMissing']));
          line.querySelector('button')!.click();
          deepEqual(opened, ['computer-control']);
        } finally { view.stop(); }
      }
    }
  } finally { api.toolsList = list; forgetSection(); }
});

check('settings: Appearance scrolls to the bottom of the page, with no row cut above an empty band', async () => {
  const [draft, setDraft] = createSignal<Appearance>({ base: 'sala' });
  const view = section({ look: look(), saved: undefined, draft, setDraft, onUse: async () => true, request: async () => look() });
  try {
    await atSize(1440, 900, `<div class="settings" style="position:fixed;inset:0"><nav class="s-nav"></nav><div class="s-main wide"><h1 class="s-title">Appearance</h1>${view.host.innerHTML}</div></div>`, (page) => {
      const [page_, list, bar] = ['.s-main.wide', '.ap-main', '.ap-bar'].map((part) => page.querySelector(part)!.getBoundingClientRect());
      ok(Math.abs(list!.bottom - page_!.bottom) <= 1, `the list ends at ${list!.bottom}, the page at ${page_!.bottom}`);
      ok(Math.abs(bar!.bottom - page_!.bottom) <= 1 && bar!.left >= list!.right - 1, 'the two actions stay at the foot of the other column');
    });
  } finally { view.stop(); }
});

check('settings: every background is named beside its colour, in every language, and fits at 720 px', async () => {
  try {
    for (const language of ['en', 'pt-BR', 'es', 'fr', 'de']) {
      useLanguage(language);
      const [draft, setDraft] = createSignal<Appearance>({ base: 'sala' });
      const view = section({ look: look(), saved: undefined, draft, setDraft, onUse: async () => true, request: async () => look() });
      try {
        const buttons = [...view.host.querySelectorAll<HTMLButtonElement>('[aria-labelledby="set-ground-name"] button')];
        deepEqual(buttons.map((button) => button.textContent), themes['user-controls'].grounds.map((id) => t(groundKey(id) as Parameters<typeof t>[0])), `${language}: the names are on screen`);
        ok(buttons.every((button) => button.querySelector('.sq')), 'each with its colour');
        equal(view.host.querySelector('[data-opt="set-ground"] .st-hint'), null, 'and the chosen name is not said twice');
        await atSize(720, 640, `<div class="settings" style="position:fixed;inset:0"><nav class="s-nav"></nav><div class="s-main wide">${view.host.innerHTML}</div></div>`, (page) => {
          const main = page.querySelector<HTMLElement>('.s-main')!;
          ok(main.scrollWidth <= main.clientWidth, `${language}: the page is ${main.scrollWidth} px wide in ${main.clientWidth}`);
          const group = page.querySelector('[aria-labelledby="set-ground-name"]')!;
          const box = group.getBoundingClientRect();
          ok(page.querySelector('#set-ground-name')!.getBoundingClientRect().right <= box.left, `${language}: the row keeps its own name clear`);
          for (const button of group.children) {
            const own = button.getBoundingClientRect();
            ok(own.left >= box.left && own.right <= box.right && own.top >= box.top && own.bottom <= box.bottom, `${language}: "${button.textContent}" stays inside its control`);
          }
        });
      } finally { view.stop(); }
    }
  } finally { useLanguage('en'); }
});

check('settings: a look with a background of its own still says its name', () => {
  const own = look();
  own.appearance = { ...own.appearance, base: 'alto', ground: 'alto' };
  const [draft, setDraft] = createSignal<Appearance>({ base: 'alto' });
  const view = section({ look: own, saved: { base: 'alto' }, draft, setDraft, onUse: async () => true, request: async () => own });
  try {
    equal(view.host.querySelector('[aria-labelledby="set-ground-name"] [aria-pressed="true"]'), null, 'none of the backgrounds offered is on');
    equal(view.host.querySelector('[data-opt="set-ground"] .st-hint')?.textContent, t('look.alto.name'));
  } finally { view.stop(); }
});

check('settings: the fade that says there is more sits at the foot of the page, never across a row', async () => {
  const page_ = '<div class="settings" style="position:fixed;inset:0"><nav class="s-nav"></nav><div class="s-main can-scroll-down"><div class="tall" style="height:3000px"></div></div></div>';
  for (const width of [1440, 560]) {
    await atSize(width, 900, page_, (page) => {
      const main = page.querySelector<HTMLElement>('.s-main')!;
      const styles = page.defaultView!.getComputedStyle(main, '::after');
      // A pseudo-element has no box to ask for: a sticky one stops at the inner edge of the padding, less `bottom`, and is then moved.
      const down = parseFloat(styles.translate.split(' ')[1] ?? '0') - parseFloat(styles.bottom);
      equal(down, parseFloat(page.defaultView!.getComputedStyle(main).paddingBottom), `${width}: the fade reaches the real bottom`);
      const tall = main.scrollHeight;
      main.classList.remove('can-scroll-down');
      equal(main.scrollHeight, tall, `${width}: and the page is as long with it as without it`);
    });
  }
});
