import { createComponent, createSignal } from 'solid-js';
import { api, type AppState } from '../../ui/api.ts';
import { App } from '../../ui/App.tsx';
import { render } from 'solid-js/web';
import { de } from '../../ui/locales/de.ts';
import { en } from '../../ui/locales/en.ts';
import { es } from '../../ui/locales/es.ts';
import { fr } from '../../ui/locales/fr.ts';
import { ptBR } from '../../ui/locales/pt-BR.ts';
import { FirstReceipt, FirstStart } from '../../ui/FirstRun.tsx';
import { Mark } from '../../ui/Mark.tsx';
import { noteSetupProgress, Setup } from '../../ui/Setup.tsx';
import { firstPatch, setupCard, setupPatch, shouldOpenSetup, toggleSubscription, type Subscription } from '../../ui/setup.ts';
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
    'setup.title', 'setup.body', 'setup.claude', 'setup.chatgpt',
    'setup.checking', 'setup.notInstalled', 'setup.install', 'setup.retry', 'reason.setup.connection', 'reason.setup.blocked', 'reason.setup.checksum', 'reason.setup.write', 'reason.setup.timeout', 'setup.officialPage', 'setup.installing',
    'setup.step.prerequisite', 'setup.step.download', 'setup.step.verify', 'setup.step.install', 'setup.step.done',
    'setup.signedOut', 'setup.signIn', 'setup.waiting', 'setup.checkAgain', 'setup.connected',
    'setup.details', 'setup.close', 'set.subscriptions', 'set.openSetup',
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

check('first run: Continue saves the setup decision and the profile in one patch, and leaves tutorialDone out when it is already true', () => {
  deepEqual(firstPatch('browser', undefined, 1), { setup: 'done', profile: 'browser', tutorialDone: false });
  deepEqual(firstPatch('chat', false, 2), { setup: 'done', profile: 'chat', tutorialDone: false });
  // With no AI connected it is the old Skip, so the sidebar reminds the person to connect another AI later.
  deepEqual(firstPatch('browser', undefined, 0), { setup: 'skipped', profile: 'browser', tutorialDone: false });
  const kept = firstPatch('tools', true, 1);
  deepEqual(kept, { setup: 'done', profile: 'tools' });
  equal('tutorialDone' in kept, false);
});

check('setup: the account cards save the setup decision and never the profile, experience or tutorial', () => {
  for (const result of ['done', 'skipped'] as const) {
    const patch = setupPatch(result);
    deepEqual(patch, { setup: result });
    for (const field of ['profile', 'appearance', 'experience', 'tutorialDone']) equal(field in patch, false, field);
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

check('setup: coming from an AI in the model list, that one is picked already', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = render(() => createComponent(Setup, { mode: 'manage', first: 'codex', onFinish: () => {} }), host);
  try {
    const on = [...host.querySelectorAll<HTMLButtonElement>('.pick[aria-pressed="true"]')];
    deepEqual(on.map((b) => b.querySelector('.pick-name')?.textContent), ['Codex']);
    ok(host.querySelector('.setup-card[data-vendor="codex"]'), 'its card, with what to do next, is there');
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

check('setup first run: inside Customize installation the three AIs are offered, each with the plan it uses', () => {
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = render(() => createComponent(Setup, { mode: 'firstRun' }), host);
  try {
    equal(host.querySelector('.fr-stage, .first-foot'), null, 'no dialog and no footer of its own: the first run holds it');
    const picks = [...host.querySelectorAll<HTMLButtonElement>('.pick')];
    equal(picks.length, 3, 'no "None for now": Continue without one already says it');
    const lines = [...host.querySelectorAll('.pick small')].map((line) => line.textContent ?? '');
    ok(lines.length === 3 && lines.every(Boolean), 'each choice says one true line about itself');
    ok(lines[0]!.includes('Claude') && lines[0]!.includes('Pro') && lines[1]!.includes('ChatGPT'), `the lines name the plans: ${lines.join(' | ')}`);
    equal(picks[0]!.getAttribute('aria-label'), t('setup.claude'), 'the name of a choice stays its name, the line is its description');
  } finally {
    dispose();
    host.remove();
  }
});

check('setup: a closed sign-in can be opened again while the card still waits', () => {
  const check = { vendor: 'codex', installed: true, account: 'signedOut', canInstall: true } as const;
  deepEqual(setupCard({ check, waiting: true }, (key) => key).actions, ['signIn', 'checkAgain']);
  deepEqual(setupCard({ check: { ...check, account: 'signedIn' }, waiting: true }, (key) => key).actions, []);
});

check('setup: a program that did not answer in time is not called signed out, and asking it again says it is checking', async () => {
  const before = api.setupCheck;
  const host = document.createElement('div');
  document.body.append(host);
  api.setupCheck = async (vendor) => ({ vendor, installed: true, account: 'unknown', canInstall: true });
  const dispose = render(() => createComponent(Setup, { mode: 'manage', first: 'gemini', onFinish: () => {} }), host);
  try {
    await new Promise((resolve) => setTimeout(resolve, 0));
    const badge = () => host.querySelector('.setup-card[data-vendor="gemini"] .setup-badge')?.textContent;
    equal(badge(), t('setup.noAnswer'));
    const [signIn, again] = host.querySelectorAll<HTMLButtonElement>('.setup-card[data-vendor="gemini"] .setup-card-actions button');
    deepEqual([signIn?.textContent?.trim(), again?.textContent?.trim()], [t('setup.signIn'), t('setup.checkAgain')]);
    api.setupCheck = () => new Promise(() => {});
    again!.click();
    equal(badge(), t('setup.checking'));
  } finally { dispose(); host.remove(); api.setupCheck = before; }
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

// Details showed the shell's own key, `error.setup.signIn`, to someone on their first run (2026-12-23).
check('setup: a refused sign-in or status check says what to do and draws no Details with a key', async () => {
  const before = { check: api.setupCheck, signIn: api.setupSignIn };
  const host = document.createElement('div');
  document.body.append(host);
  noteSetupProgress({ type: 'setup', vendor: 'claude', step: 'done' });
  try {
    for (const failing of ['error.setup.signIn', 'error.setup.check'] as const) {
      api.setupCheck = async (vendor) => {
        if (failing === 'error.setup.check') throw failing;
        return { vendor, installed: true, account: 'signedOut', canInstall: true };
      };
      api.setupSignIn = async () => { throw 'error.setup.signIn'; };
      const dispose = render(() => createComponent(Setup, { mode: 'manage', first: 'claude', onFinish: () => {} }), host);
      try {
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (failing === 'error.setup.signIn') host.querySelector<HTMLButtonElement>('.setup-card-actions .primary')!.click();
        await new Promise((resolve) => setTimeout(resolve, 0));
        equal(host.querySelector('.setup-error-msg')?.textContent, t(failing));
        equal(host.querySelector('.setup-details'), null, failing + ': the key is not a detail');
        const again = [...host.querySelectorAll<HTMLButtonElement>('.setup-card-actions button')].map((b) => b.textContent!.trim());
        deepEqual(again, [t(failing === 'error.setup.signIn' ? 'setup.signIn' : 'setup.checkAgain')], failing + ': the card has the button to try again');
      } finally { dispose(); }
    }
  } finally { host.remove(); api.setupCheck = before.check; api.setupSignIn = before.signIn; }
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

check('first run: one question, three radio cards with Chat and browser picked, arrows move, Enter continues, and the access is named', async () => {
  const top = document.createElement('header');
  top.className = 'top';
  document.body.append(top);
  const brand = top.appendChild(document.createElement('span'));
  brand.className = 'brand';
  // Drawn, not called: under the dev server a component some earlier check drew answers a plain call with a function.
  render(() => createComponent(Mark, { size: 17 }), brand);
  brand.append(Object.assign(document.createElement('b'), { textContent: t('brand.name') }));
  const host = document.createElement('div');
  document.body.append(host);
  try {
    for (const language of ['en', 'pt-BR', 'es', 'fr', 'de'] as const) {
      useLanguage(language);
      const words = languages[language];
      for (const key of ['first.start.title', 'first.start.sub', 'first.profile.chat', 'first.profile.browser', 'first.profile.tools', 'first.profile.tools.line', 'first.customize'] as const) {
        if (language !== 'en') notEqual(text(words, key), en[key], `${language}: ${key} is written in the language`);
      }
      const sent: string[] = [];
      const stop = render(() => createComponent(FirstStart, { access: 'auto', onContinue: async (profile) => { sent.push(profile); return false; } }), host);
      try {
        equal(top.querySelector('.top-label')?.textContent, text(words, 'first.label'), `${language}: the title bar names the screen`);
        for (const system of ['', 'mac']) {
          top.className = `top ${system}`;
          const gap = top.querySelector('.top-label')!.getBoundingClientRect().left - brand.getBoundingClientRect().right;
          ok(gap >= 12 && gap <= 40, `${language}: the name of the screen stands after the brand${system && ', past the traffic lights too'} (${gap})`);
        }
        top.className = 'top';
        const stage = getComputedStyle(host.querySelector('.fr-stage')!);
        equal(stage.borderRadius, '0px', 'the stage has no rounded frame');
        equal(stage.boxShadow, 'none', 'and no frame shadow');
        equal(host.querySelector('h1')?.textContent, text(words, 'first.start.title'));
        const radios = [...host.querySelectorAll<HTMLButtonElement>('[role=radiogroup] [role=radio]')];
        deepEqual(radios.map((r) => r.dataset.profile), ['chat', 'browser', 'tools'], `${language}: three profiles`);
        ok(radios.every((r) => r.querySelector('.radio') && r.querySelector('.pick-name') && document.getElementById(r.getAttribute('aria-describedby')!)?.textContent), 'each card has a ring, a name and a line');
        deepEqual(radios.map((r) => r.getAttribute('aria-checked')), ['false', 'true', 'false'], 'Chat and browser starts picked');
        deepEqual(radios.map((r) => r.tabIndex), [-1, 0, -1], 'one stop for Tab, on the picked card');
        ok(radios[1]!.textContent!.includes(text(words, 'first.profile.recommended')), 'it says it is recommended');
        const foot = host.querySelector('.first-foot')!;
        ok(foot.textContent!.includes(text(words, 'first.access').replace('{mode}', text(words, 'access.level.auto'))), `${language}: the foot names the default access by its level`);
        // Under the name, what the level lets the AI do and where it changes, in one plain line (nobody was asked, R618).
        const said = foot.querySelector('.first-access-line')?.textContent ?? '';
        ok(said.startsWith(text(words, 'set.permissions.auto.line')), `${language}: the foot says what that level allows: ${said}`);
        ok(said.includes(text(words, 'settings.open').replace(/…$/, '')), `${language}: and that Settings changes it: ${said}`);
        ok(foot.querySelector('.btn.primary kbd'), 'Continue shows its Enter key');
        // Arrows move the pick and the focus, and wrap.
        radios[1]!.focus();
        radios[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        equal(radios[2]!.getAttribute('aria-checked'), 'true');
        equal(document.activeElement, radios[2]);
        radios[2]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        equal(radios[0]!.getAttribute('aria-checked'), 'true', 'Down from the last card wraps to the first');
        radios[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
        equal(radios[2]!.getAttribute('aria-checked'), 'true', 'Up from the first card wraps to the last');
        radios[0]!.click();
        equal(radios[0]!.getAttribute('aria-checked'), 'true', 'a click picks too');
        radios[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 0));
        deepEqual(sent, ['chat'], `${language}: Enter on a card continues with it`);
        // The account cards wait folded, and are not in the page until opened.
        const more = foot.querySelector<HTMLButtonElement>('.first-more')!;
        equal(more.textContent?.trim(), text(words, 'first.customize'));
        equal(more.getAttribute('aria-expanded'), 'false');
        equal(host.querySelector('.first-install'), null, 'nothing of the cards while folded');
        more.click();
        equal(more.getAttribute('aria-expanded'), 'true');
        equal(host.querySelectorAll('.first-install .pick').length, 3, 'opened, the three AIs are offered');
        host.querySelector<HTMLButtonElement>('.first-foot .btn.primary')!.click();
        await new Promise((resolve) => setTimeout(resolve, 0));
        deepEqual(sent, ['chat', 'chat'], 'Continue sends the pick');
      } finally {
        stop();
      }
      equal(top.querySelector('.top-label'), null, 'the label leaves with the screen');
    }
  } finally {
    host.remove();
    top.remove();
    useLanguage('en');
  }
});

check('first run: the receipt says what Faber decided (the AIs, the model, the access, the copy per task) with a way into each page of Settings', () => {
  useLanguage('en');
  const opened: string[] = [];
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = render(() => createComponent(FirstReceipt, { saved: {}, vendors: ['claude', 'codex'], onSettings: (section: string) => opened.push(section), onSeeOtherWindows: () => {} }), host);
  try {
    const rows = [...host.querySelectorAll('dl > div')].map((row) => [row.querySelector('dt')!.textContent, row.querySelector('dd')!.textContent]);
    // The board's receipt: the profile, the model, the access and the copy per task, then the other-windows switch.
    deepEqual(rows, [[t('first.receipt.profile'), t('first.profile.browser')], [t('composer.model'), t('model.auto')], [t('first.receipt.access'), t('access.level.dontAsk')], [t('area.projects'), t('first.copies')]]);
    ok(host.querySelector('.first-connected')!.textContent!.includes('Claude') && host.querySelector('.first-connected')!.textContent!.includes('Codex'), 'the AIs it found');
    for (const button of host.querySelectorAll<HTMLButtonElement>('.first-adjust')) button.click();
    host.querySelector<HTMLButtonElement>('header .btn')!.click();
    deepEqual(opened, ['general', 'accounts', 'access', 'projects', 'general'], 'each row opens its own page, the button opens the profile in General');
  } finally { dispose(); host.remove(); }
});

check('first run: with no AI connected the home says so alone, and "All set" waits for the first one', async () => {
  useLanguage('en');
  const before = { state: api.state, saveSettings: api.saveSettings };
  const place = localStorage.getItem('faber.place');
  localStorage.removeItem('faber.place');
  const effects = { ambient: false, texture: false, glow: false };
  const appearance = { base: 'sala', ground: 'sala', accent: '#f3f0e8', textFont: 'archivo', headingFont: 'narrow', textSize: 14, density: 1, corners: 1, motion: 'none', effects } as const;
  const look = { vars: {}, scheme: 'dark', motion: 'none', effects, checks: [], notices: [], appearance } as unknown as AppState['look'];
  const at = (vendors: AppState['vendors'], settings: AppState['settings']): AppState => ({
    vendors, models: [], quotas: [], projects: [], version: '0.0.0', running: { revision: 0, items: [] }, conversations: [], settings, look,
  });
  const host = document.createElement('div');
  document.body.append(host);
  try {
    for (const vendors of [[], ['claude']] as AppState['vendors'][]) {
      let settings: AppState['settings'] = {};
      api.state = async () => at(vendors, settings);
      api.saveSettings = async (patch) => { settings = { ...settings, ...patch, tutorialDone: true }; return { settings, look } as Awaited<ReturnType<typeof api.saveSettings>>; };
      const dispose = render(() => createComponent(App, { initial: at(vendors, settings), inbox: { take: () => {} } }), host);
      try {
        await new Promise((resolve) => setTimeout(resolve, 60));
        host.querySelector<HTMLButtonElement>('.first-foot .btn.primary')!.click();
        await new Promise((resolve) => setTimeout(resolve, 120));
        equal(host.querySelector('.fr-stage'), null, 'the first run is over');
        equal(!!host.querySelector('.first-receipt'), vendors.length > 0, vendors.length ? 'the ready card shows' : '"All set" never stands under "No AI connected"');
      } finally { dispose(); }
    }
  } finally {
    Object.assign(api, before);
    host.remove();
    if (place === null) localStorage.removeItem('faber.place'); else localStorage.setItem('faber.place', place);
  }
});

check('first run: while the tutorial card is over the screen the receipt keeps its place and hides, so they never print over each other', async () => {
  useLanguage('en');
  const host = document.createElement('div');
  document.body.append(host);
  const [away, setAway] = createSignal(true);
  const dispose = render(() => createComponent(FirstReceipt, { saved: {}, vendors: ['claude'], get away() { return away(); }, onSettings: () => {}, onSeeOtherWindows: () => {} }), host);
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
