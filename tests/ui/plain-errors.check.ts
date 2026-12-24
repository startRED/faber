import { failureText, fromEngine, lang, LANGUAGES, t, useLanguage, type Lang } from '../../ui/i18n.ts';
import type { Key } from '../../ui/locales/en.ts';
import { vendorName } from '../../ui/models.ts';
import { SECTIONS } from '../../ui/settings-sections.ts';
import { check, doesNotMatch, equal, matches, ok } from './check.ts';

/** Words each language needs to say, or must not say, where one sentence has no key of its own to compare with. */
const WORDS: Record<Lang, { approved: RegExp; nothingInstalled: string; pick: string; cost: RegExp; others: RegExp }> = {
  en: { approved: /approv/i, nothingInstalled: 'nothing was installed', pick: 'pick the AI yourself in the model list', cost: /\bcost\b/i, others: /other people|foreign/i },
  'pt-BR': { approved: /aprov/i, nothingInstalled: 'nada foi instalado', pick: 'escolha a IA na lista de modelos', cost: /\bcusto\b/i, others: /outras pessoas/i },
  es: { approved: /aprob/i, nothingInstalled: 'no se instaló nada', pick: 'elige tú la IA en la lista de modelos', cost: /\bcoste\b/i, others: /otras personas|ajeno/i },
  fr: { approved: /approuv/i, nothingInstalled: 'rien n’a été installé', pick: 'choisissez vous-même l’IA dans la liste des modèles', cost: /\bcoût\b/i, others: /autres personnes/i },
  de: { approved: /genehmigt/i, nothingInstalled: 'es wurde nichts installiert', pick: 'wähle die KI selbst in der Modellliste', cost: /\bKosten\b/i, others: /fremde|anderer/i },
};

function inEveryLanguage(run: (code: Lang, words: (typeof WORDS)[Lang]) => void) {
  const before = lang();
  try {
    for (const { code } of LANGUAGES) {
      useLanguage(code);
      run(code, WORDS[code]);
    }
  } finally {
    useLanguage(before);
  }
}

const sentences = (text: string) => text.split(/[.!?](?:\s|$)/).filter(Boolean).length;

check('plain errors: a failed save says what to do and never speaks of an approval', () => inEveryLanguage((code, words) => {
  for (const key of ['error.store.write', 'error.store.full', 'error.store.read', 'error.store.corrupt'] as const) {
    doesNotMatch(t(key), words.approved, `${code} ${key}`);
    ok(sentences(t(key)) >= 2, `${code} ${key} stops at the problem, with no next step`);
  }
  const damaged = t('error.store.corrupt');
  ok(damaged.includes(t('report.action')) && damaged.includes(`${t('set.label')}, ${t('set.nav.about')}`), `${code} a damaged file leads to the report button: ${damaged}`);
}));

check('plain errors: a page of Settings is called by the name it has in Settings', () => inEveryLanguage((code) => {
  const pages = SECTIONS.map(([, key]) => t(key));
  // Every page's name starts with a capital, so an ordinary comma after "Settings" is not a page.
  const named = new RegExp(`${t('set.label')}(?:,| >) (\\p{Lu}.*)`, 'gu');
  const { messages } = LANGUAGES.find((l) => l.code === code)!;
  for (const [key, entry] of Object.entries(messages)) {
    // The what's-new notes say what a page was called when they were written.
    if (key.startsWith('notes.')) continue;
    for (const text of typeof entry === 'string' ? [entry] : [entry.one, entry.other]) {
      for (const [, rest] of text.matchAll(named)) {
        ok(pages.some((page) => rest!.startsWith(page) && !/^\p{L}/u.test(rest!.slice(page.length))), `${code} ${key} names a page that is not in Settings: ${text}`);
      }
    }
  }
  ok(t('catalog.noAi').includes(`${t('set.label')}, ${t('set.subscriptions')}`), `${code} catalog.noAi`);
  for (const key of ['projects.status.none', 'goals.off', 'goals.noChecks', 'reason.goal.copies'] as const) ok(t(key).includes(`${t('set.label')}, ${t('set.projects')}`), `${code} ${key}`);
}));

check('plain errors: an account Auto cannot use says how to go on, and use outside Faber blames nobody', () => inEveryLanguage((code, words) => {
  ok(t('error.billingUnknown').toLowerCase().includes(words.pick.toLowerCase()), `${code} error.billingUnknown gives no way out: ${t('error.billingUnknown')}`);
  for (const key of ['usage.foreign', 'usage.shared'] as const) {
    doesNotMatch(t(key), words.others, `${code} ${key}`);
    ok(t(key).includes('Faber'), `${code} ${key} says it is use outside Faber`);
  }
  // These sentences can share one account card, so the automatic choice has one name in all of them.
  const auto = (key: Key) => /\bAuto\p{L}*/u.exec(t(key))?.[0];
  for (const key of ['error.billingUnknown', 'usage.authNeeded', 'usage.billedPerUse'] as const) equal(auto(key), auto('error.billedPerUse'), `${code} ${key}`);
  matches(t('answer.meterIncomplete'), words.cost, `${code} answer.meterIncomplete says what is incomplete`);
}));

check('plain errors: the privacy promise names every AI, and web search names nothing that left Faber', () => inEveryLanguage((code) => {
  for (const vendor of ['claude', 'codex', 'gemini'] as const) ok(t('set.privacy.logins').includes(vendorName(vendor)), `${code} leaves out ${vendorName(vendor)}`);
  doesNotMatch(t('set.webSearch.more'), /mission|missões|misiones/i, code);
}));

check('plain errors: the note after a crash says when Faber noticed and what to do, with no inside words', () => inEveryLanguage((code) => {
  for (const key of ['crash.note', 'crash.noteWhen', 'crash.notePanic', 'crash.noteNoPanic', 'report.panicNote'] as const) doesNotMatch(t(key), /panic|unclosed/i, `${code} ${key}`);
  // The time is when Faber opened and saw it, not when it closed: the sentence says who noticed.
  ok(t('crash.noteWhen', { when: '' }).includes('Faber'), `${code} crash.noteWhen: ${t('crash.noteWhen', { when: '' })}`);
  ok(t('crash.notePanic').includes(t('report.action')), `${code} crash.notePanic names the button beside it`);
}));

check('plain errors: a refused download says nothing was installed, in words a person knows', () => inEveryLanguage((code, words) => {
  for (const key of ['error.tools.integrity', 'error.tools.scripts', 'error.tools.native', 'error.tools.host', 'error.tools.size', 'error.tools.tree', 'error.tools.digest'] as const) {
    ok(t(key).toLowerCase().includes(words.nothingInstalled), `${code} ${key}: ${t(key)}`);
    ok(sentences(t(key)) >= 2, `${code} ${key} gives no next step`);
  }
  // A list Faber could not read is not a tool that is too big.
  ok(t('error.tools.tree') !== t('error.tools.size'), `${code} error.tools.tree says the tool is too big`);
  for (const key of ['error.tools.digest', 'catalog.version'] as const) doesNotMatch(t(key), /pinned|checksum|fixad|fijad|fixée|festgelegt|prüfsumme/i, `${code} ${key}`);
  doesNotMatch(t('error.computer.codex'), /server|servidor|serveur/i, `${code} error.computer.codex`);
}));

check('plain errors: one thing keeps one name (the project summary, a copy per conversation)', () => inEveryLanguage((code) => {
  ok(t('memory.stale').toLowerCase().includes(t('sent.kind.card').toLowerCase()), `${code} memory.stale: ${t('memory.stale')}`);
  const conversation = t('set.projects.copies').split(' ').at(-1)!;
  ok(t('first.copies').includes(conversation), `${code} first.copies: ${t('first.copies')}`);
}));

check('plain errors: a message sent while an update installs is told so, not that something broke', () => inEveryLanguage((code) => {
  const key = 'error.update.activeOperations' as Key;
  equal(fromEngine(key), t('error.update.closing'), code);
  equal(failureText({ key }), t('error.update.closing'), code);
}));
