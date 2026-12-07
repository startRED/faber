import { createComponent, createSignal } from 'solid-js';
import { api } from '../../ui/api.ts';
import { render } from 'solid-js/web';
import { de } from '../../ui/locales/de.ts';
import { en } from '../../ui/locales/en.ts';
import { es } from '../../ui/locales/es.ts';
import { fr } from '../../ui/locales/fr.ts';
import { ptBR } from '../../ui/locales/pt-BR.ts';
import { FirstReceipt, LookStep } from '../../ui/FirstRun.tsx';
import { noteSetupProgress, Setup } from '../../ui/Setup.tsx';
import { continuePatch, firstRunStep, lookDue, setupCard, setupPatch, shouldOpenSetup, toggleSubscription, type Subscription } from '../../ui/setup.ts';
import { check, deepEqual, doesNotMatch, equal, notEqual, ok } from './check.ts';
import { t, useLanguage } from '../../ui/i18n.ts';

const languages: Record<string, Record<string, string | { one: string; other: string }>> = { en, 'pt-BR': ptBR, es, fr, de };
function text(messages: Record<string, unknown>, key: string): string {
  const value = messages[key];
  equal(typeof value, 'string', `${key} must have a translated sentence`);
  ok((value as string).trim(), `${key} must not be empty`);
  return value as string;
}

check('setup C4.1: only a first launch without saved conversations automatically opens the guide', () => {
  const savedChat = [{ id: 'saved-chat', title: 'A saved chat', area: 'chat', updatedAt: 1 }];
  const savedProject = [{ id: 'saved-project-chat', title: 'Project work', area: 'project', projectId: 'project', updatedAt: 1 }];
  for (const { settings, conversations, want } of [
    { settings: {}, conversations: [], want: true },
    { settings: { setup: 'done' as const }, conversations: [], want: false },
    { settings: { setup: 'skipped' as const }, conversations: [], want: false },
    { settings: {}, conversations: savedChat, want: false },
    { settings: {}, conversations: savedProject, want: false },
    { settings: { setup: 'done' as const }, conversations: savedChat, want: false },
    { settings: { setup: 'skipped' as const }, conversations: savedProject, want: false },
  ]) {
    equal(shouldOpenSetup(settings, conversations), want, JSON.stringify({ settings, conversations }));
  }
});

check('setup C4.2: choosing none clears both subscriptions and choosing either subscription clears none', () => {
  const both: readonly Subscription[] = Object.freeze(['claude', 'codex'] as const);
  const none = toggleSubscription(both, 'none');
  deepEqual(none, ['none']);
  deepEqual(both, ['claude', 'codex'], 'selection must not mutate its input');
  deepEqual(toggleSubscription(none, 'claude'), ['claude']);
  deepEqual(toggleSubscription(none, 'codex'), ['codex']);
  deepEqual(toggleSubscription(['claude'], 'codex'), ['claude', 'codex']);
  deepEqual(toggleSubscription(['claude', 'codex'], 'claude'), ['codex']);
});

check('setup C4.3: an installed signed-in subscription has a connected card without install or sign-in actions', () => {
  for (const vendor of ['claude', 'codex'] as const) {
    for (const canInstall of [true, false]) {
      const card = setupCard({ check: { vendor, installed: true, account: 'signedIn', canInstall } }, (key) => text(en, key));
      equal(card.status, 'connected');
      deepEqual(card.actions, [], 'an already connected subscription needs no setup action');
      equal(card.error, undefined);
    }
  }
});

check('setup C4.4: a failed installation translates the error key and keeps technical detail separate', () => {
  const detail = 'checksum mismatch: expected abcd, received 1234; C:\\temporary\\download.exe';
  for (const [language, messages] of Object.entries(languages)) {
    const key = 'reason.setup.checksum';
    const sentence = text(messages, key);
    const card = setupCard(
      {
        check: { vendor: 'claude', installed: false, account: 'unknown', canInstall: true },
        progress: { type: 'setup', vendor: 'claude', step: 'failed', error: key, detail },
      },
      (translationKey) => text(messages, translationKey),
    );
    ok(card.error, `${language}: the failed step must expose an error`);
    equal(card.error.message, sentence, `${language}: show the translated sentence`);
    notEqual(card.error.message, key);
    equal(card.error.message.includes(detail), false, 'technical diagnostics belong in the details disclosure');
    equal(card.error.detail, detail, 'preserve the diagnostic for the details disclosure');
  }
});

check('setup C4.5: the empty state tells people to connect without asking them to reopen Faber or naming a Settings path', () => {
  for (const [language, messages] of Object.entries(languages)) {
    const body = text(messages, 'empty.noAiBody');
    doesNotMatch(body, /reopen|restart|relaunch|reiniciar|redémarrer|neu starten|reabra|reabrir|rouvrez/i, `${language}: connecting a subscription must work in the running app`);
    ok(!body.includes('→'), `${language}: no path through Settings`);
    ok(!body.includes(text(messages, 'settings.open')) && !body.includes(text(messages, 'set.subscriptions')), `${language}: the button goes to Settings, the line does not name it`);
  }
});

check('setup C4.6: all five languages fill every guide key and preserve English placeholders', () => {
  const mandatory = [
    'setup.title', 'setup.body', 'setup.claude', 'setup.chatgpt', 'setup.none',
    'setup.checking', 'setup.notInstalled', 'setup.install', 'setup.retry', 'reason.setup.connection', 'reason.setup.blocked', 'reason.setup.checksum', 'reason.setup.write', 'reason.setup.timeout', 'setup.officialPage', 'setup.installing',
    'setup.step.prerequisite', 'setup.step.download', 'setup.step.verify', 'setup.step.install', 'setup.step.done',
    'setup.signedOut', 'setup.signIn', 'setup.waiting', 'setup.checkAgain', 'setup.connected',
    'setup.details', 'setup.skip', 'setup.close', 'set.subscriptions', 'set.openSetup',
    'error.setup.download', 'error.setup.install',
    'error.setup.unsupported', 'error.setup.signIn', 'error.setup.check',
  ];
  const isGuideKey = (key: string) => key.startsWith('setup.') || key.startsWith('error.setup.') || key.startsWith('set.subscriptions') || key === 'set.openSetup';
  const keys = new Set([...mandatory, ...Object.values(languages).flatMap((messages) => Object.keys(messages).filter(isGuideKey))]);
  const slots = (sentence: string) => [...sentence.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
  for (const key of keys) {
    const source = en as Record<string, string | { one: string; other: string }>;
    ok(source[key] !== undefined, `English must define ${key}`);
    const forms = (entry: unknown): string[] => {
      if (typeof entry === 'string') return [entry];
      ok(entry && typeof entry === 'object', `${key} must contain text`);
      const plural = entry as { one: unknown; other: unknown };
      equal(typeof plural.one, 'string', `${key}.one must contain text`);
      equal(typeof plural.other, 'string', `${key}.other must contain text`);
      return [plural.one as string, plural.other as string];
    };
    const englishForms = forms(source[key]);
    for (const [language, messages] of Object.entries(languages)) {
      const translated = forms(messages[key]);
      equal(translated.length, englishForms.length, `${language} ${key}: preserve plural forms`);
      for (const [index, sentence] of translated.entries()) {
        ok(sentence.trim(), `${language} ${key} is empty`);
        deepEqual(slots(sentence), slots(englishForms[index]), `${language} ${key}: preserve every placeholder`);
      }
    }
  }
});

check('setup first run: step 2 is due exactly when the saved appearance has no base', () => {
  equal(lookDue(undefined), true);
  equal(lookDue({}), true);
  equal(lookDue({ appearance: { base: 'sala' } }), false);
  equal(lookDue({ appearance: { base: 'oficina', textSize: 16 } }), false);
  const saved = [{ id: 'saved-chat', title: 'A saved chat', area: 'chat', updatedAt: 1 }];
  // A new user: step 1, then step 2.
  equal(firstRunStep({}, []), 'accounts');
  // An install saved by an older version, with conversations and a finished guide: step 2 once.
  equal(firstRunStep({ setup: 'done' }, saved), 'look');
  equal(firstRunStep({ setup: 'skipped' }, []), 'look');
  // Step 1 is not due with saved conversations, but step 2 still is, and it is never due twice.
  equal(firstRunStep({}, saved), 'look');
  equal(firstRunStep({ setup: 'done', appearance: { base: 'sala' } }, saved), undefined);
  equal(firstRunStep({ appearance: { base: 'sala' } }, saved), undefined);
});

check('setup first run: the optional name is saved only when something was typed', () => {
  const look = { base: 'sala' } as const;
  deepEqual(continuePatch(look, undefined, undefined, 'Erick'), { appearance: look, tutorialDone: false, userName: 'Erick' });
  for (const empty of [undefined, '', '   ']) equal('userName' in continuePatch(look, undefined, undefined, empty), false, `"${empty}" is a skip`);
});

check('setup first run: Continue sends the choices in one patch, and leaves tutorialDone out when it is already true', () => {
  const look = { base: 'oficina', textSize: 16 };
  deepEqual(continuePatch(look, 'experienced', undefined), { appearance: look, experience: 'experienced', tutorialDone: false });
  deepEqual(continuePatch(look, 'beginner', false), { appearance: look, experience: 'beginner', tutorialDone: false });
  const kept = continuePatch(look, 'experienced', true);
  deepEqual(kept, { appearance: look, experience: 'experienced' });
  equal('tutorialDone' in kept, false);
  // No answer to the question is no saved answer, and counts as a beginner.
  deepEqual(continuePatch(look, undefined, undefined), { appearance: look, tutorialDone: false });
});

check('setup first run: the setup cards save the setup decision and never the appearance, experience or tutorial', () => {
  for (const result of ['done', 'skipped'] as const) {
    const patch = setupPatch(result);
    deepEqual(patch, { setup: result });
    for (const field of ['appearance', 'experience', 'tutorialDone']) equal(field in patch, false, field);
  }
});

check('setup: the AI that is picked is filled and ticked, and the other ones are not; one name for Codex', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = render(() => createComponent(Setup, { mode: 'manage', onFinish: () => {} }), host);
  try {
    const picks = [...host.querySelectorAll<HTMLButtonElement>('.pick')];
    equal(picks.length, 3, 'opened later, the cards offer the three AIs and no "None for now": Close says it');
    ok(picks.every((b) => b.getAttribute('aria-pressed') === 'false' && !b.querySelector('.tick')), 'nothing is picked at first');
    const codex = picks.find((b) => b.textContent!.includes('Codex'))!;
    ok(codex, 'Codex is called Codex');
    codex.click();
    const now = [...host.querySelectorAll<HTMLButtonElement>('.pick')];
    const on = now.filter((b) => b.getAttribute('aria-pressed') === 'true');
    equal(on.length, 1);
    ok(on[0]!.querySelector('.tick svg, .tick .i'), 'the picked AI shows a check, not only a colour');
    equal(now.filter((b) => b.querySelector('.tick')).length, 1);
    // The AI is Codex everywhere; only the line naming the plan it runs on says ChatGPT.
    const names = [...host.querySelectorAll('.pick-name, .setup-card h2')].map((e) => e.textContent).join(' ');
    ok(!/ChatGPT/.test(names), `no ChatGPT as a name on the cards: ${names}`);
  } finally { dispose(); host.remove(); }
});

check('setup: closing the cards while an AI installs and opening them again shows it still installing', () => {
  noteSetupProgress({ type: 'setup', vendor: 'codex', step: 'download' });
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = render(() => createComponent(Setup, { mode: 'manage', onFinish: () => {} }), host);
  try {
    ok(!host.querySelector('.accounts-scene'), 'account management does not show the first-run drawing');
    const codex = [...host.querySelectorAll<HTMLButtonElement>('.pick')].find((b) => b.textContent!.includes('Codex'))!;
    equal(codex.getAttribute('aria-pressed'), 'true', 'the AI still installing is picked already');
    ok(host.querySelector('.setup-card[data-vendor="codex"] .setup-badge.installing'), 'its card says it is installing');
    ok(host.querySelector('.setup-card[data-vendor="codex"] .setup-step'), 'with the step it reached');
  } finally {
    dispose();
    host.remove();
    noteSetupProgress({ type: 'setup', vendor: 'codex', step: 'done' });
  }
});

check('setup first run: "None for now" sits beside the three AIs, and the line says which plan each one uses', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = render(() => createComponent(Setup, { mode: 'firstRun', onFinish: () => {} }), host);
  try {
    ok(host.querySelector('.picks') && host.querySelector('.first-foot kbd'), 'the account question provides choices and shows the Enter shortcut');
    const picks = [...host.querySelectorAll<HTMLButtonElement>('.pick')];
    equal(picks.length, 4);
    equal(picks[3]!.querySelector('.pick-name')!.textContent!.trim(), t('setup.none'));
    const lines = [...host.querySelectorAll('.pick small')].map((line) => line.textContent ?? '');
    ok(lines.length === 4 && lines.every(Boolean), 'each choice says one true line about itself');
    ok(lines[0]!.includes('Claude') && lines[0]!.includes('Pro') && lines[1]!.includes('ChatGPT'), `the lines name the plans: ${lines.join(' | ')}`);
    equal(picks[0]!.getAttribute('aria-label'), t('setup.claude'), 'the name of a choice stays its name, the line is its description');
  } finally {
    dispose();
    host.remove();
  }
});

check('setup: a failed install says what to do and offers the official page beside trying again', () => {
  const check = { vendor: 'claude', installed: false, canInstall: true, account: 'unknown' } as unknown as Parameters<typeof setupCard>[0]['check'];
  deepEqual(setupCard({ check }, (k) => k).actions, ['install'], 'before any failure, one action');
  const failed = setupCard({ check, error: { key: 'error.setup.download' } }, (k) => k);
  deepEqual(failed.actions, ['install', 'officialPage']);
  for (const key of ['error.setup.download', 'error.setup.install'] as const) {
    ok(en[key].includes('official page'), `the message says how to go on: ${en[key]}`);
  }
});

check('setup: each install failure shows its message and retry starts again in both modes', async () => {
  const oldCheck = api.setupCheck, oldInstall = api.setupInstall;
  let attempts = 0;
  api.setupCheck = async (vendor) => ({ vendor, installed: false, account: 'unknown', canInstall: true });
  api.setupInstall = async () => { attempts++; };
  try {
    for (const mode of ['firstRun', 'manage'] as const) {
      const host = document.createElement('div');
      document.body.append(host);
      noteSetupProgress({ type: 'setup', vendor: 'claude', step: 'done' });
      const dispose = render(() => createComponent(Setup, { mode, onFinish: () => {} }), host);
      try {
        host.querySelector<HTMLButtonElement>('.pick')!.click();
        await Promise.resolve();
        for (const key of ['reason.setup.connection', 'reason.setup.blocked', 'reason.setup.checksum', 'reason.setup.write', 'reason.setup.timeout'] as const) {
          noteSetupProgress({ type: 'setup', vendor: 'claude', step: 'failed', error: key });
          equal(host.querySelector('.setup-error-msg')?.textContent, t(key));
          const retry = host.querySelector<HTMLButtonElement>('.setup-card-actions .primary')!;
          equal(retry.textContent?.trim(), t('setup.retry'));
          const before = attempts;
          retry.click();
          equal(attempts, before + 1);
          equal(host.querySelector('.setup-error-msg'), null);
        }
      } finally { dispose(); host.remove(); noteSetupProgress({ type: 'setup', vendor: 'claude', step: 'done' }); }
    }
  } finally { api.setupCheck = oldCheck; api.setupInstall = oldInstall; }
});

check('setup: a rejected install without a progress event can be retried', async () => {
  const oldCheck = api.setupCheck, oldInstall = api.setupInstall;
  api.setupCheck = async (vendor) => ({ vendor, installed: false, account: 'unknown', canInstall: true });
  api.setupInstall = async () => { throw 'reason.setup.connection'; };
  try {
    for (const mode of ['firstRun', 'manage'] as const) {
      noteSetupProgress({ type: 'setup', vendor: 'claude', step: 'done' });
      const host = document.createElement('div');
      document.body.append(host);
      const dispose = render(() => createComponent(Setup, { mode, onFinish: () => {} }), host);
      try {
        host.querySelector<HTMLButtonElement>('.pick')!.click();
        await Promise.resolve();
        host.querySelector<HTMLButtonElement>('.setup-card-actions .primary')!.click();
        await Promise.resolve();
        equal(host.querySelector('.setup-error-msg')?.textContent, t('reason.setup.connection'));
        equal(host.querySelector('.setup-card-actions .primary')?.textContent?.trim(), t('setup.retry'));
      } finally { dispose(); host.remove(); noteSetupProgress({ type: 'setup', vendor: 'claude', step: 'done' }); }
    }
  } finally { api.setupCheck = oldCheck; api.setupInstall = oldInstall; }
});

check('setup: without agy, Antigravity is offered with Install, and a failed install offers its official page', async () => {
  const oldCheck = api.setupCheck, oldInstall = api.setupInstall, oldLink = api.openLink;
  const installs: string[] = [], links: string[] = [];
  api.setupCheck = async (vendor) => ({ vendor, installed: false, account: 'unknown', canInstall: true });
  api.setupInstall = async (vendor) => { installs.push(vendor); };
  api.openLink = async (url: string) => { links.push(url); };
  const host = document.createElement('div');
  document.body.append(host);
  noteSetupProgress({ type: 'setup', vendor: 'gemini', step: 'done' });
  const dispose = render(() => createComponent(Setup, { mode: 'firstRun', onFinish: () => {} }), host);
  try {
    const pick = [...host.querySelectorAll<HTMLButtonElement>('.pick')].find((b) => b.querySelector('.pick-name')?.textContent?.trim() === t('setup.antigravity'));
    ok(pick, 'the Antigravity choice is there although agy is not');
    pick.click();
    await Promise.resolve();
    await Promise.resolve();
    const card = host.querySelector('.setup-card[data-vendor="gemini"]')!;
    equal(card.querySelector('.setup-badge')?.textContent, t('setup.notInstalled'));
    const install = card.querySelector<HTMLButtonElement>('.setup-card-actions .primary')!;
    equal(install.textContent?.trim(), t('setup.install'));
    install.click();
    deepEqual(installs, ['gemini']);
    noteSetupProgress({ type: 'setup', vendor: 'gemini', step: 'failed', error: 'reason.setup.connection' });
    const page = [...card.querySelectorAll<HTMLButtonElement>('.setup-card-actions button')].find((b) => b.textContent!.trim() === t('setup.officialPage'));
    ok(page, 'a failed install offers the official page beside Try again');
    page.click();
    deepEqual(links, ['https://antigravity.google/docs/cli/install']);
  } finally {
    dispose();
    host.remove();
    noteSetupProgress({ type: 'setup', vendor: 'gemini', step: 'done' });
    api.setupCheck = oldCheck; api.setupInstall = oldInstall; api.openLink = oldLink;
  }
});

check('first run: the key to other windows is a switch that starts off, says what it sends and the risk, and is saved when turned on or off again', async () => {
  const look = { base: 'sala' } as const;
  equal('seeOtherWindows' in continuePatch(look, undefined, undefined), false, 'no answer saves nothing');
  equal('seeOtherWindows' in continuePatch(look, undefined, undefined, '', false), false, 'left off saves nothing');
  deepEqual(continuePatch(look, undefined, true, '', true), { appearance: look, seeOtherWindows: true });
  deepEqual(continuePatch(look, undefined, true, '', false, true), { appearance: look, seeOtherWindows: false }, 'turning off a key saved on is saved');
  ok(/goes to the AI of your subscription/.test(en['first.otherWindowsHint']) && /trick/.test(en['first.otherWindowsHint']), 'what it sends and the risk');
  ok(/subscription/.test(en['set.otherWindowsMore']) && /trick an AI/.test(en['set.otherWindowsMore']) && /Full access it does not ask/.test(en['set.otherWindowsMore']));
  const host = document.createElement('div');
  document.body.append(host);
  try {
    for (const language of ['en', 'pt-BR', 'es', 'fr', 'de'] as const) {
      useLanguage(language);
      const words = languages[language];
      for (const key of ['set.otherWindows', 'first.otherWindowsHint', 'set.otherWindowsMore'] as const) {
        if (language !== 'en') notEqual(text(words, key), en[key], `${language}: ${key} is written in the language`);
      }
      const sent: boolean[] = [];
      const back: boolean[] = [];
      const stop = render(() => createComponent(LookStep, {
        initial: look,
        onBack: (_appearance, _experience, _name, on) => { back.push(on); },
        onContinue: async (_appearance, _experience, _name, on) => { sent.push(on); return false; },
        onError: () => {},
      }), host);
      try {
        const go = host.querySelector<HTMLButtonElement>('.first-foot .btn.primary')!;
        for (const n of [1, 2, 3, 4, 5, 6]) {
          go.click();
          equal(host.querySelector<HTMLElement>('.fr-question')?.dataset.question, String(n));
        }
        deepEqual(sent, [], 'answers stay in the draft while advancing');
        const box = host.querySelector<HTMLInputElement>('#fr-other-windows')!;
        ok(box, `${language}: the look step has the key`);
        equal(box.getAttribute('role'), 'switch');
        equal(box.checked, false, `${language}: the key starts off`);
        equal(host.querySelector('label[for="fr-other-windows"]')?.textContent?.trim(), text(words, 'set.otherWindows'), `${language}: the same words as Settings`);
        equal(document.getElementById(box.getAttribute('aria-describedby')!)?.textContent?.trim(), text(words, 'first.otherWindowsHint'));
        go.click();
        await new Promise((resolve) => setTimeout(resolve, 0));
        box.click();
        equal(box.checked, true);
        go.click();
        await new Promise((resolve) => setTimeout(resolve, 0));
        deepEqual(sent, [false, true], `${language}: Continue carries the switch`);
        const row = host.querySelector('.first-key')!.getBoundingClientRect();
        ok(row.width > 0 && row.right <= window.innerWidth + 1, `${language}: the key fits the step`);
        const backButton = host.querySelector<HTMLButtonElement>('.first-foot .btn.ghost')!;
        backButton.click();
        go.click();
        ok(host.querySelector<HTMLInputElement>('#fr-other-windows')?.checked, 'Back and forward keep the choice');
        for (const _step of [6, 5, 4, 3, 2, 1, 0]) backButton.click();
        deepEqual(back, [true], `${language}: going back to accounts keeps the choice`);
      } finally {
        stop();
      }
    }
  } finally {
    host.remove();
    useLanguage('en');
  }
});

check('setup first run: no frame around the step, the title bar names the screen, and each choice is a card with a ring, its name and one line', () => {
  useLanguage('en');
  const top = document.createElement('header');
  top.className = 'top';
  document.body.append(top);
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = render(() => createComponent(Setup, { mode: 'firstRun', onFinish: () => {} }), host);
  try {
    equal(top.querySelector('.top-label')?.textContent, t('first.label'), 'the title bar says First run');
    const stage = getComputedStyle(host.querySelector('.fr-stage')!);
    equal(stage.borderRadius, '0px', 'the stage has no rounded frame');
    equal(stage.boxShadow, 'none', 'and no frame shadow');
    const picks = [...host.querySelectorAll<HTMLElement>('.picks .pick')];
    ok(picks.every((pick) => pick.querySelector('.radio, .tick') && pick.querySelector('.pick-name') && pick.querySelector('small')!.textContent), 'each choice has a ring, a name and a line');
    ok(picks.every((pick) => pick.getBoundingClientRect().height >= 70), 'a card is at least 70 px tall');
    ok(host.querySelector('.first-foot')!.textContent!.includes(t('first.access', { mode: t('set.permissions.dontAsk') })), 'the foot names the default access');
  } finally {
    dispose();
    equal(top.querySelector('.top-label'), null, 'the label leaves with the step');
    host.remove();
    top.remove();
  }
});

check('first run: the receipt says what Faber decided (the AIs, the model, the access, the copy per task) with a way into each page of Settings', () => {
  useLanguage('en');
  const opened: string[] = [];
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = render(() => createComponent(FirstReceipt, { saved: {}, vendors: ['claude', 'codex'], onSettings: (section: string) => opened.push(section) }), host);
  try {
    const rows = [...host.querySelectorAll('dl > div')].map((row) => [row.querySelector('dt')!.textContent, row.querySelector('dd')!.textContent]);
    deepEqual(rows, [[t('composer.model'), t('model.auto')], [t('first.receipt.access'), t('set.permissions.dontAsk')], [t('area.projects'), t('first.copies')]]);
    ok(host.querySelector('.first-connected')!.textContent!.includes('Claude') && host.querySelector('.first-connected')!.textContent!.includes('Codex'), 'the AIs it found');
    for (const button of host.querySelectorAll<HTMLButtonElement>('.first-adjust')) button.click();
    host.querySelector<HTMLButtonElement>('header .btn')!.click();
    deepEqual(opened, ['accounts', 'access', 'projects', 'appearance'], 'each row opens its own page, the button keeps Appearance');
  } finally { dispose(); host.remove(); }
});

check('first run: while the tutorial card is over the screen the receipt keeps its place and hides, so they never print over each other', async () => {
  useLanguage('en');
  const host = document.createElement('div');
  document.body.append(host);
  const [away, setAway] = createSignal(true);
  const dispose = render(() => createComponent(FirstReceipt, { saved: {}, vendors: ['claude'], get away() { return away(); }, onSettings: () => {} }), host);
  try {
    const card = host.querySelector<HTMLElement>('.first-receipt')!;
    equal(getComputedStyle(card).visibility, 'hidden');
    ok(card.getBoundingClientRect().height > 0, 'it still holds its place');
    setAway(false);
    // It comes back only after the tutorial card's exit fade, so the fading card never prints over it.
    equal(getComputedStyle(card).visibility, 'hidden', 'not at once');
    await new Promise((done) => setTimeout(done, 1500));
    equal(getComputedStyle(card).visibility, 'visible', 'and comes back when the tutorial ends');
  } finally { dispose(); host.remove(); }
});
