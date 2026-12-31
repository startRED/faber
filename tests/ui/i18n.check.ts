import { de } from '../../ui/locales/de.ts';
import { en } from '../../ui/locales/en.ts';
import { es } from '../../ui/locales/es.ts';
import { fr } from '../../ui/locales/fr.ts';
import { ptBR } from '../../ui/locales/pt-BR.ts';
import { amount, bytes, duration, fromEngine, lang, LANGUAGES, money, t, templates, useLanguage } from '../../ui/i18n.ts';
import { keysOf } from '../../ui/keys.ts';
import { mac } from '../../ui/WindowControls.tsx';
import { check, deepEqual, equal, ok } from './check.ts';

const LOCALES = { 'pt-BR': ptBR, es, fr, de };
const slots = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const forms = (entry: string | { one: string; other: string }) => (typeof entry === 'string' ? [entry] : [entry.one, entry.other]);

check('i18n: an error with no sentence yet says something went wrong, never that Faber stopped', () => {
  const before = lang();
  try {
    for (const { code } of LANGUAGES) {
      useLanguage(code);
      const error = fromEngine('error.someFutureFailure');
      equal(error, t('error.other', { report: t('report.action') }), `${code} unknown error`);
      ok(error !== t('reason.other') && error.includes(t('report.action')), `${code} names where to report it`);
      equal(fromEngine('reason.someFutureStop'), t('reason.other'), `${code} unknown stop still says it stopped`);
    }
  } finally {
    useLanguage(before);
  }
});

check('i18n: permission failures are readable in every language', () => {
  const before = lang();
  try {
    for (const { code, messages } of LANGUAGES) {
      useLanguage(code);
      for (const key of ['error.permission.stale', 'error.permission.undelivered']) {
        ok(fromEngine(key) !== key, `${code} displays the raw engine key ${key}`);
        const entry: unknown = Object.getOwnPropertyDescriptor(messages, key)?.value;
        ok(typeof entry === 'string' && entry.trim(), `${code} has no text for ${key}`);
      }
    }
  } finally {
    useLanguage(before);
  }
});

// The type checker already makes every language list every key; this checks what types cannot see.
check('i18n: every language fills every text and keeps the same placeholders as English', () => {
  for (const [code, messages] of Object.entries(LOCALES)) {
    for (const [key, source] of Object.entries(en)) {
      const entry = messages[key as keyof typeof en];
      const wanted = slots(forms(source).at(-1)!);
      for (const text of forms(entry)) {
        ok(text.trim(), `${code} ${key} is empty`);
        for (const slot of slots(text)) ok(wanted.includes(slot), `${code} ${key} has {${slot}}, which English does not`);
      }
      deepEqual(slots(forms(entry).at(-1)!), wanted, `${code} ${key} lost a placeholder`);
    }
  }
});

check('i18n: sizes, times, amounts and key names are written the way each language writes them', () => {
  const before = lang();
  try {
    useLanguage('en');
    ok(bytes(1536).startsWith('1.5'), bytes(1536));
    useLanguage('pt-BR');
    ok(bytes(1536).startsWith('1,5'), bytes(1536));
    ok(duration(200).startsWith('3') && duration(200).includes('20'), duration(200));
    ok(amount(0.0123, 4) === '0,0123', amount(0.0123, 4));
    useLanguage('de');
    ok(keysOf('new') === (mac ? '⌘N' : 'Strg N') && money(2) === '2,00 US$', `${keysOf('new')} ${money(2)}`);
  } finally {
    useLanguage(before);
  }
});

// The tray, the tooltip and the notification are filled in by the shell, so the screen must send them with their placeholders.
check('i18n: the shell texts reach the tray with {n} and {title} intact, in every language', () => {
  for (const { code } of LANGUAGES) {
    for (const form of ['one', 'other'] as const) {
      ok(templates('tray.running', code)[form].includes('{n}'), `${code} tray.running ${form} lost {n}`);
      ok(templates('tray.needsYou', code)[form].includes('{n}'), `${code} tray.needsYou ${form} lost {n}`);
    }
    ok(templates('tray.notify', code).other.includes('{title}'), `${code} tray.notify lost {title}`);
    const many = templates('tray.notifyMany', code).other;
    ok(many.includes('{title}') && many.includes('{n}'), `${code} tray.notifyMany lost {title} or {n}`);
  }
});

// An encoding slip once turned the accented letters of pt-BR, es, fr and de into "?" ("Permiss?es", "aprova??o", "bac ? sable").
// A real question mark ends a sentence or follows a space before a capital; it never sits inside a word.
const damaged = (text: string) => /\p{L}\?+\p{L}/u.test(text.replace(/https?:\/\/\S+/g, '')) || /\p{L} \?+ \p{Ll}/u.test(text);

check('i18n: no text has a "?" where an accented letter was lost', () => {
  const found: string[] = [];
  for (const { code, messages } of LANGUAGES) {
    for (const [key, entry] of Object.entries(messages) as Array<[string, string | { one: string; other: string }]>) {
      for (const text of forms(entry)) if (damaged(text)) found.push(`${code} ${key}: ${text.slice(0, 60)}`);
    }
  }
  ok(found.length === 0, found.slice(0, 5).join('; '));
});

check('i18n: the "?" check finds the damage it was written for and leaves real questions alone', () => {
  for (const bad of ['Permiss?es no Chat', 'aprova??o antes', 'Faber n?a pas pu', 'le bac ? sable', 'Passer ? ce mode']) ok(damaged(bad), bad);
  for (const fine of ['Ça va ? Oui.', 'Delete this chat?', 'Wirklich löschen?', '¿Seguro?', 'Quoi ?', 'https://example.com/a?b=c']) ok(!damaged(fine), fine);
});

check('i18n: proof names failed checks in singular and plural in every language', () => {
  const before = lang();
  const expected = {
    en: ['1 check failed before it passed', '2 checks failed before it passed', '1 check failed', '2 checks failed'],
    'pt-BR': ['1 verificação falhou antes de passar', '2 verificações falharam antes de passar', '1 verificação falhou', '2 verificações falharam'],
    es: ['1 comprobación falló antes de aprobarse', '2 comprobaciones fallaron antes de aprobarse', '1 comprobación falló', '2 comprobaciones fallaron'],
    fr: ['1 vérification a échoué avant de réussir', '2 vérifications ont échoué avant de réussir', '1 vérification a échoué', '2 vérifications ont échoué'],
    de: ['1 Prüfung ist vor dem Bestehen fehlgeschlagen', '2 Prüfungen sind vor dem Bestehen fehlgeschlagen', '1 Prüfung ist fehlgeschlagen', '2 Prüfungen sind fehlgeschlagen'],
  };
  try {
    for (const { code } of LANGUAGES) {
      useLanguage(code);
      deepEqual([t('planMap.tries', { n: 1 }), t('planMap.tries', { n: 2 }), t('planMap.triesFailed', { n: 1 }), t('planMap.triesFailed', { n: 2 })], expected[code]);
    }
  } finally { useLanguage(before); }
});

// One thing, one name, and one way of speaking to the person: each language was written by several hands and had drifted apart.
type LanguageCode = (typeof LANGUAGES)[number]['code'];
const textsOf = (code: LanguageCode) => (Object.entries(LANGUAGES.find((l) => l.code === code)!.messages) as Array<[string, string | { one: string; other: string }]>)
  .flatMap(([key, entry]) => forms(entry).map((text) => ({ key, text })));
const textOf = (code: LanguageCode, key: string) => textsOf(code).filter((entry) => entry.key === key).map((entry) => entry.text).join(' | ');
/** `\b` does not know accented letters, so whole words are bounded by hand. */
const word = (words: string, flags = 'iu') => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, flags);
const none = (code: LanguageCode, pattern: RegExp, why: string, spared: (key: string) => boolean = () => false) => {
  const found = textsOf(code).filter(({ key, text }) => !spared(key) && pattern.test(text)).map(({ key, text }) => `${key}: ${text.match(pattern)![0].trim()}`);
  ok(found.length === 0, `${code}: ${why} (${found.length}): ${found.slice(0, 8).join('; ')}`);
};

check('i18n: Auto has one name in every language', () => {
  for (const { code } of LANGUAGES) {
    const auto = textOf(code, 'model.autoShort');
    equal(textOf(code, 'model.auto'), auto, `${code} model.auto`);
    for (const key of ['reason.autoDefault', 'reason.autoOnly', 'reason.autoSingleProfile', 'reason.autoImmediate', 'reason.route']) {
      ok(new RegExp(`^${auto}\\s?:`, 'u').test(textOf(code, key)), `${code} ${key}: ${textOf(code, key)}`);
    }
  }
  none('pt-BR', word('[oO] Automático|do Automático', 'u'), 'the model that picks itself is "o Auto"');
});

check('i18n: texts that mean the same place or button use its name, in every language', () => {
  for (const { code } of LANGUAGES) {
    const says = (key: string) => textOf(code, key);
    ok(/model|modelo|modèle/iu.test(says('answer.nudge')), `${code} answer.nudge names a stronger model: ${says('answer.nudge')}`);
    equal(says('error.media.webBlocked'), says('error.browser.blockedHost'), `${code} a blocked site is told one way`);
    equal(says('review.kind'), says('set.group.review'), `${code} a review has one name`);
    ok(!says('terminal.checks').startsWith(says('review.kind')), `${code} a review is not called a check`);
    ok(!says('details.group.reviews').startsWith(says('terminal.checks')), `${code} reviews and checks are two groups`);
    ok(says('catalog.job.computer') !== says('team.label'), `${code} the computer is not the team`);
    ok(says('set.voice') !== says('set.language'), `${code} the Voice page is not the Language setting`);
    for (const key of ['voice.better', 'voice.error.noDevice', 'voice.error.failed', 'error.dictation.language', 'error.dictation.noModel', 'error.dictation.notInstalled']) {
      ok(word(`${says('settings.open')}, ${says('set.voice')}`, 'u').test(says(key)), `${code} ${key} names the Voice page: ${says(key)}`);
    }
    for (const key of ['set.permissionsDontAskBody', 'set.permissionsAskBody', 'set.permissions.acceptEdits.more']) {
      ok(word(says('composer.stop'), 'u').test(says(key)), `${code} ${key} names the Stop button`);
    }
    for (const key of ['error.extension.profileBusy', 'error.cookies.devMode']) {
      const mode = { en: 'extension developer mode', 'pt-BR': 'o modo desenvolvedor de extensões', es: 'el modo desarrollador de extensiones', fr: 'le mode développeur des extensions', de: 'den Entwicklermodus für Erweiterungen' }[code];
      ok(says(key).includes(mode), `${code} ${key} turns the mode off, not the extensions: ${says(key)}`);
    }
  }
});

check('i18n: a helper has one name in every language', () => {
  const names = { en: 'helper', 'pt-BR': 'ajudante', es: 'ayudante', fr: 'assistant', de: 'Helfer' };
  const keys = ['side.helpers', 'side.showHelpers', 'side.hideHelpers', 'composer.stopHelpers', 'agent.label', 'agents.title', 'team.noAnswer',
    'act.helper', 'act.helper.started', 'act.helper.group', 'act.count.helpers', 'act.wake.childDone', 'act.wake.childQuiet', 'act.wake.helperNote'];
  for (const { code } of LANGUAGES) {
    for (const key of keys) for (const text of textOf(code, key).split(' | ')) ok(text.toLowerCase().includes(names[code].toLowerCase()), `${code} ${key}: ${text}`);
  }
});

check('i18n: Portuguese calls a helper by one name', () => {
  none('pt-BR', word('auxiliar(es)?'), 'a helper is "ajudante"', (key) => key === 'voice.uv');
});

check('i18n: Spanish calls each thing by one name', () => {
  none('es', word('ordenador(es)?|computadoras?'), 'the computer is "PC" or "equipo"');
  none('es', word('habilidad(es)?'), 'a skill is "skill"');
  none('es', word('(el|un|del|al|propio|este|ese) terminal|consola'), '"la terminal"');
  // notes.59 is the main AI asking the person, not a helper.
  none('es', word('auxiliar(es)?|asistentes?'), 'a helper is "ayudante"', (key) => ['voice.uv', 'notes.59.better'].includes(key));
  none('es', word('(en|de) Configuración', 'u'), 'the screen is "Ajustes"');
  none('es', word('solicitud(es)? de cambios|(el|un|del|al) pull request'), '"la pull request"');
});

check('i18n: French calls each thing by one name', () => {
  none('fr', word('compétences?'), 'a skill is "skill"');
  none('fr', word('(la|une|cette|nouvelles|toutes les) skills?|skills? (choisies|installées|activées|utilisées)'), '"skill" is masculine');
  none('fr', /paramètre/iu, 'the screen is "Réglages"');
  none('fr', word('demandes? de fusion'), '"pull request"');
  none('fr', word('discussions?'), '"conversation"', (key) => key.startsWith('notes.'));
  none('fr', word('chats?'), '"conversation"', (key) => !key.startsWith('group.') && !key.startsWith('side.') && !key.startsWith('sent.'));
  // A plan and a text can also be revised: those two Catalog names are not the AI review.
  none('fr', word('révisions?|revues?'), 'a review is "relecture"', (key) => ['catalog.name.grill-me', 'catalog.name.copy-editing'].includes(key));
  none('fr', word('(une|l’|les|des|d[’\']) ?aides?|renforts?'), 'a helper is "assistant"', (key) => ['cli.help.help', 'voice.uv', 'notes.250.better'].includes(key));
  ok(!textOf('fr', 'terminal.aiCount').includes('la dernière'), 'the last result agrees with "réussi"');
});

check('i18n: French says "vous" to the person', () => {
  none('fr', word('tu|toi|ton|ta|tes|te|t[’\']\\p{L}+'), 'says tu');
  // The same words open what the person asks an AI, and third-person lines such as "Vérifie son contexte", which are not orders.
  const spared = /^(catalog\.pipeline\.|tool\.|access\.level\.|set\.automatic\.|set\.permissions\.|setup\.line\.|tools\.|agent\.why\.)|[rR]equest$/u;
  const orders = 'Écris|Choisis|Fais|Essaie|Envoie|Vérifie|Renvoie|Demande(?! d[’\'])|Donne|Sélectionne|Supprime|Redémarre|Réessaie|Relance';
  none('fr', new RegExp(`(?:^|[.!?:;]\\s+)(?:${orders})(?!\\p{L})`, 'u'), 'gives an order to tu', (key) => spared.test(key));
});

check('i18n: German calls each thing by one name', () => {
  none('de', /gespräch/iu, 'a conversation is "Unterhaltung"', (key) => key.startsWith('notes.'));
  none('de', /fähigkeit/iu, 'a skill is "Skill"');
  none('de', /Änderungsanfrage/u, '"Pull Request"');
  none('de', /prüfung/iu, 'an AI review is "Review"', (key) => !/^(review\.|error\.review\.|agents\.reviewTitle|changes\.review|away\.summary\.reviewed|set\.automatic\.offersHint|notes\.(400|416)\.)/u.test(key));
  none('de', /prüfenden/iu, 'whoever reviews is "Prüfer"');
  none('de', /Restliches weitermachen|, Hilfe$|KI Auswahl|^Thema$|es gestartet hat|schaltet und entfernt/u, 'is not German for what it means');
});

check('i18n: German says "du" to the person', () => {
  // At the start of a sentence "Sie" and "Ihre" also mean she, they and their, so only what follows a word or a comma counts there.
  none('de', /[^.!?:\n„“"]\s(?:Sie|Ihnen|Ihr(?:e|em|en|er|es)?)(?!\p{L})/u, 'says Sie');
  none('de', /^Sie können/u, 'a news line says Sie', (key) => !key.startsWith('notes.'));
});

// What the AI and Faber say inside a conversation is read by people who do not program: no builder's word, and a way on after a stop.
type Spoken = keyof typeof en;
const spoken = (messages: (typeof LANGUAGES)[number]['messages'], key: Spoken) => forms(messages[key]).join(' | ');
const barred = (keys: Spoken[], words: RegExp) => {
  const found = LANGUAGES.flatMap(({ code, messages }) => keys.filter((key) => words.test(spoken(messages, key))).map((key) => `${code} ${key}: ${spoken(messages, key)}`));
  ok(found.length === 0, `${found.length}: ${found.slice(0, 6).join('; ')}`);
};

check('i18n: choosing the model is never told as a router, a judged request or a piece', () => {
  // In Portuguese "roteador" is the box that brings the Wi-Fi.
  barred(['act.why.routerTimeout', 'act.router'], /router|roteador|enrutador|routeur/i);
  barred(['act.wake.stronger', 'wake.stronger'], /\bpiece\b|\bturnos?\b|\bturns?\b|\btours?\b|\brunden\b/i);
  barred(['wake.childQueued'], /\bteam|\bequip[eo]\b|équipe/i);
  barred(['reason.autoImmediate'], /judg|avaliar|evaluar|évaluer|bewert/i);
});

check('i18n: Auto is called Auto wherever it says why it chose', () => {
  const keys: Spoken[] = ['reason.autoDefault', 'reason.autoOnly', 'reason.autoSingleProfile', 'reason.autoImmediate', 'reason.autoConducting', 'reason.route'];
  for (const { code, messages } of LANGUAGES) {
    const auto = messages['model.autoShort'];
    equal(messages['model.auto'], auto, `${code} model.auto`);
    for (const key of keys) ok(new RegExp(`^${auto}\\s?:`, 'u').test(spoken(messages, key)), `${code} ${key}: ${spoken(messages, key)}`);
  }
  barred(['reason.autoTookOver', 'reason.pace.fast', 'reason.pace.low', 'reason.pace.learned', 'reason.pace.limit', 'error.billingUnknown', 'error.billedPerUse',
    'usage.billedPerUse', 'usage.authNeeded', 'set.autoLearned', 'set.autoLearned.line', 'set.autoLearned.more'], /automátic|automatisch|automatique/i);
});

check('i18n: a held step asks for the plan in plain words and says nothing runs yet', () => {
  barred(['plan.contractQuestion', 'plan.stateContract', 'plan.contractDefault', 'plan.raised', 'plan.boundary.unknown', 'wake.planContract'],
    /contra[ct]|classif|classé|einordnen|vereinbarung|lo acordado/i);
  // The same pause holds a command Faber cannot size, as `git status`: to call it risky would be false.
  barred(['plan.contractQuestion', 'wake.planContract'], /risk|arriscad|arriesgad|risqu/i);
  const nothing = { en: 'Nothing runs yet', 'pt-BR': 'Nada roda ainda', es: 'Todavía no se ejecuta nada', fr: 'Rien n’est encore exécuté', de: 'Noch wird nichts ausgeführt' };
  for (const { code, messages } of LANGUAGES) ok(messages['plan.contractDefault'].startsWith(nothing[code]), `${code}: ${messages['plan.contractDefault']}`);
});

check('i18n: a conversation has a main AI and helpers, under no other name', () => {
  barred(['team.waitingLead', 'agent.waitingLead', 'agent.team.lead', 'agent.side.note', 'agent.history', 'tool.agent', 'catalog.part.agent', 'catalog.pluginProjectsOnly',
    'catalog.pluginClaudeUnavailable', 'catalog.accessAgent', 'set.strongerWhenStuckHint', 'set.strongerWhenStuckMore'],
  /\blead\b|\bagente?n?s?\b|sub-?agent|sous-agent|unteragent|hauptagent|líder|responsable|leitung|leitende/i);
  const main = { en: 'main AI', 'pt-BR': 'IA principal', es: 'IA principal', fr: 'IA principale', de: 'Haupt-KI' };
  for (const { code, messages } of LANGUAGES) {
    for (const key of ['team.waitingLead', 'agent.waitingLead', 'agent.team.lead', 'agent.side.note', 'agent.tell'] as const) {
      ok(spoken(messages, key).toLowerCase().includes(main[code].toLowerCase()), `${code} ${key}: ${spoken(messages, key)}`);
    }
  }
});

check('i18n: a reply that stopped says what to do next', () => {
  barred(['reason.sharedServiceStopped', 'reason.sharedServiceDeliveryUnknown', 'reason.codexStartupTimeout', 'reason.codexThreadOpenTimeout', 'reason.codexConfigTimeout', 'reason.interrupted'],
    /servi[cç]|dienst\b|checkpoint|control guardado|point de contrôle|prüfpunkt/i);
  const send = { en: 'Send', 'pt-BR': 'Envie', es: 'Envía', fr: 'Envoyez', de: 'Schick' };
  const another = { en: 'Pick another AI', 'pt-BR': 'Escolha outra IA', es: 'Elige otra IA', fr: 'Choisissez une autre IA', de: 'Wähle eine andere KI' };
  for (const { code, messages } of LANGUAGES) {
    for (const key of ['reason.other', 'reason.turnLimit', 'reason.interrupted', 'reason.sharedServiceStopped', 'reason.codexStartupTimeout', 'reason.codexThreadOpenTimeout', 'reason.codexConfigTimeout'] as const) {
      ok(new RegExp(`(?:^|\\s)${send[code]}\\s`, 'iu').test(messages[key]), `${code} ${key}: ${messages[key]}`);
    }
    // The same limit would stop "continue" again.
    ok(messages['reason.budget'].includes(another[code]), `${code} reason.budget: ${messages['reason.budget']}`);
    for (const key of ['reason.sharedServiceDeliveryUnknown', 'reason.keepGoing.deliveryUnknown'] as const) {
      for (const name of ['queue.sendNow', 'queue.remove'] as const) ok(messages[key].includes(messages[name]), `${code} ${key} names the button "${messages[name]}": ${messages[key]}`);
    }
    ok(messages['reason.keepGoing.deliveryUnknown'].startsWith(messages['composer.keepGoing']), `${code} names Keep going as its switch does`);
    for (const key of ['error.rewind.budget', 'wrap.proof.noCheck'] as const) ok(/[.] \p{Lu}/u.test(messages[key]), `${code} ${key} ends with what to do: ${messages[key]}`);
  }
  barred(['wrap.proof.noCheck'], /execut|ejecut|exécut|ausführ/i);
});

check('i18n: the memory of the AI is called its memory, and how full a conversation is never names the Chat area', () => {
  barred(['act.wake.cleared', 'wake.cleared', 'tool.clear', 'tool.context'], /[ck]ontext/i);
  ok(!en['ctx.share'].includes(en['area.chat']), en['ctx.share']);
});

check('i18n: Stronger AI if stuck says what it does on and off', () => {
  const states = { en: ['On:', 'Off:'], 'pt-BR': ['Ligado:', 'Desligado:'], es: ['Activado:', 'Desactivado:'], fr: ['Activé :', 'Désactivé :'], de: ['An:', 'Aus:'] };
  for (const { code, messages } of LANGUAGES) for (const state of states[code]) ok(messages['set.strongerWhenStuckHint'].includes(state), `${code} "${state}": ${messages['set.strongerWhenStuckHint']}`);
});

check('i18n: no sentence in any language is joined with a dash', () => {
  for (const [code, table] of Object.entries({ en, ...LOCALES })) {
    const dashed = Object.entries(table).filter(([, entry]) => forms(entry).some((text) => / [\u2013\u2014-] /.test(text))).map(([key]) => key);
    deepEqual(dashed, [], code);
  }
});
