import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type Message } from '../../ui/api.ts';
import { t } from '../../ui/i18n.ts';
import { de } from '../../ui/locales/de.ts';
import { en } from '../../ui/locales/en.ts';
import { es } from '../../ui/locales/es.ts';
import { fr } from '../../ui/locales/fr.ts';
import { ptBR } from '../../ui/locales/pt-BR.ts';
import { CLAUDE_UPDATE_PAGE, SignInCard } from '../../ui/SignInCard.tsx';
import { Thread } from '../../ui/Thread.tsx';
import { check, deepEqual, equal, ok } from './check.ts';

const frame = () => new Promise((done) => setTimeout(done, 30));
const refused = { id: 'r1', role: 'assistant', text: '', status: 'error', vendor: 'claude', error: 'error.billingUnknown' } as unknown as Message;

// 2026-11-27: a fresh install with Claude installed but not signed in sent its first message and read only that Auto needs a
// subscription confirmed. The reply now says the account is signed out and signs in from there.
check('sign-in card: a refused reply on a signed-out account offers its sign-in, then says to send again', async () => {
  const before = { check: api.setupCheck, signIn: api.setupSignIn };
  let account: 'signedOut' | 'signedIn' = 'signedOut';
  const signIns: string[] = [];
  api.setupCheck = async (vendor) => ({ vendor, installed: true, account, canInstall: true });
  api.setupSignIn = async (vendor) => { signIns.push(vendor); };
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = render(() => createComponent(SignInCard, { m: refused }), host);
  try {
    await frame();
    ok(host.textContent!.includes(t('signIn.needed', { vendor: 'Claude' })), 'the reply says Claude is not signed in');
    const button = host.querySelector<HTMLButtonElement>('.sign-in-card button')!;
    equal(button.textContent, t('setup.signIn'));
    button.click();
    await frame();
    equal(signIns.join(), 'claude', 'its own sign-in starts, for that account');
    ok(host.textContent!.includes(t('signIn.waiting')), 'then it says to finish in the window that opened');
    account = 'signedIn';
    host.querySelector<HTMLButtonElement>('.sign-in-card button')!.click();
    await frame();
    ok(host.textContent!.includes(t('signIn.done', { vendor: 'Claude' })), 'signed in, it says to send again');
  } finally {
    dispose();
    host.remove();
    api.setupCheck = before.check;
    api.setupSignIn = before.signIn;
  }
});

check('sign-in card: nothing for a signed-in account or another refusal', async () => {
  const before = api.setupCheck;
  api.setupCheck = async (vendor) => ({ vendor, installed: true, account: 'signedIn', canInstall: true });
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = render(() => [
    createComponent(SignInCard, { m: refused }),
    createComponent(SignInCard, { m: { ...refused, error: 'error.quotaOut' } as Message }),
  ], host);
  try {
    await frame();
    equal(host.querySelector('.sign-in-card'), null, 'a confirmed or other refusal keeps its own words only');
  } finally {
    dispose();
    host.remove();
    api.setupCheck = before;
  }
});

// An expired sign-in ended the reply with a sentence that named a page Faber no longer has, and no button (2026-12-23).
// The CLI's own status can still read signed in then: the button does not wait for it, and the card never takes it as proof
// that the person signed in (closing the sign-in window and checking read "Signed in").
check('sign-in card: an expired sign-in keeps its button and never claims success from the local status', async () => {
  const before = { check: api.setupCheck, signIn: api.setupSignIn };
  try {
    for (const account of ['signedIn', 'signedOut'] as const) {
      const signIns: string[] = [];
      let checks = 0;
      api.setupCheck = async (vendor) => { checks++; return { vendor, installed: true, account, canInstall: true }; };
      api.setupSignIn = async (vendor) => { signIns.push(vendor); };
      const host = document.createElement('div');
      document.body.append(host);
      const dispose = render(() => createComponent(SignInCard, { m: { ...refused, error: 'reason.fail.signIn' } as Message }), host);
      const buttons = () => [...host.querySelectorAll<HTMLButtonElement>('.sign-in-card button')];
      try {
        await frame();
        ok(host.textContent!.includes(t('signIn.expired', { vendor: 'Claude' })), account + ': it says the sign-in is no longer valid');
        deepEqual(buttons().map((b) => b.textContent), [t('setup.signIn')], account);
        buttons()[0]!.click();
        await frame();
        equal(host.querySelector('.sign-in-card p')?.textContent, t('signIn.thenSend'), account + ': finish there, then send again');
        deepEqual(buttons().map((b) => b.textContent), [t('setup.signIn')], account + ': a closed window can be opened again');
        buttons()[0]!.click();
        await frame();
        equal(signIns.join(), 'claude,claude', account);
        equal(checks, 0, account + ': the local status proves nothing here');
      } finally { dispose(); host.remove(); }
    }
  } finally { api.setupCheck = before.check; api.setupSignIn = before.signIn; }
});

// Closing the window leaves Faber running by the clock, so "close and open it again" gave back the same state.
check('sign-in card: a setup failure says to quit Faber, not only to close it', () => {
  for (const [language, messages] of Object.entries({ en, 'pt-BR': ptBR, es, fr, de })) {
    for (const key of ['error.setup.signIn', 'error.setup.check'] as const) {
      ok(messages[key].includes(messages['tray.quit']), language + ' ' + key);
    }
  }
});

check('sign-in card: a sign-in that does not start says so once', async () => {
  const before = { check: api.setupCheck, signIn: api.setupSignIn };
  api.setupCheck = async (vendor) => ({ vendor, installed: true, account: 'signedOut', canInstall: true });
  api.setupSignIn = async () => { throw 'error.setup.signIn'; };
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = render(() => createComponent(SignInCard, { m: refused }), host);
  try {
    await frame();
    host.querySelector<HTMLButtonElement>('.sign-in-card button')!.click();
    await frame();
    equal(host.querySelector('.sign-in-card .err')?.textContent, t('error.setup.signIn'));
  } finally { dispose(); host.remove(); api.setupCheck = before.check; api.setupSignIn = before.signIn; }
});

check('sign-in card: a Claude Code too old for the model offers how to update it', async () => {
  const before = api.openLink;
  const links: string[] = [];
  api.openLink = async (url: string) => { links.push(url); };
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = render(() => createComponent(SignInCard, { m: { ...refused, error: 'reason.fail.cliTooOld' } as Message }), host);
  try {
    await frame();
    ok(host.textContent!.includes(t('signIn.update')), 'it says where the update is explained');
    const button = host.querySelector<HTMLButtonElement>('.sign-in-card button')!;
    equal(button?.textContent, t('signIn.howToUpdate'));
    button.click();
    await frame();
    deepEqual(links, [CLAUDE_UPDATE_PAGE]);
  } finally { dispose(); host.remove(); api.openLink = before; }
});

check('sign-in card: only the last reply of a conversation carries the card', async () => {
  const before = api.setupCheck;
  api.setupCheck = async (vendor) => ({ vendor, installed: true, account: 'signedOut', canInstall: true });
  const user = { id: 'u', role: 'user', text: 'go', at: 1 } as Message;
  const failed = { ...refused, at: 2, error: 'reason.fail.signIn' } as Message;
  const host = document.createElement('div');
  document.body.append(host);
  const dispose = render(() => createComponent(Thread, {
    conversationId: 'chat', messages: [user, failed, { ...user, id: 'u2' }, { ...failed, id: 'r2' }], from: 0, options: [], onBranch: () => {},
  }), host);
  try {
    await frame();
    const cards = host.querySelectorAll('.sign-in-card');
    equal(cards.length, 1);
    const why = [...host.querySelectorAll('.note')].filter((n) => n.textContent === t('reason.fail.signIn')).at(-1)!;
    ok(why.compareDocumentPosition(cards[0]!) & Node.DOCUMENT_POSITION_FOLLOWING, 'the button stands under the reason, where a long reply ends');
  } finally { dispose(); host.remove(); api.setupCheck = before; }
});

check('sign-in card: no live text sends the person to a page Faber no longer has', () => {
  const retired = { en: [en, 'Accounts and limits'], 'pt-BR': [ptBR, 'Contas e limites'], es: [es, 'Cuentas y límites'], fr: [fr, 'Comptes et limites'], de: [de, 'Konten und Limits'] } as const;
  for (const [language, [messages, name]] of Object.entries(retired)) {
    const stale = Object.entries(messages).filter(([key, text]) => !key.startsWith('notes.') && JSON.stringify(text).includes(name)).map(([key]) => key);
    deepEqual(stale, [], language);
  }
});
