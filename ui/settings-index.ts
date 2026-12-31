import { t } from './i18n.ts';
import type { Key } from './locales/en.ts';

/** Every Settings row a person can search for: the row's id (its `data-opt` or `data-fold`), its name and one line, and the
 * section it lives in. Search reads this, and so may the palette. A screen check opens every section and compares the rows on
 * the page with this list, so the list cannot drift from the page. */
export type SettingsRow = readonly [id: string, label: Key, hint: Key | undefined, section: string, fold?: string];

export const SETTINGS_ROWS: readonly SettingsRow[] = [
  ['set-language', 'set.language', 'set.languageHint', 'general'],
  ['set-name', 'set.name', 'set.nameHint', 'general'],
  ['set-profile', 'set.profile', 'set.profileHint', 'general'],
  ['set-autostart', 'set.autostart', undefined, 'general'],
  ['set-awake', 'set.keepAwake', undefined, 'general'],
  ['set-resume-interrupted', 'set.resumeInterrupted', 'set.resumeInterruptedHint', 'general'],
  ['set-update-check', 'set.updateCheck', undefined, 'general'],
  ['set-previews', 'set.previews', 'set.previewsHint', 'general'],
  ['set-place', 'set.place', undefined, 'general'],
  ['set-storage-location', 'set.storage.location', undefined, 'general'],
  ['set-accent', 'set.accent', undefined, 'appearance'],
  ['set-ground', 'set.ground', undefined, 'appearance'],
  ['set-text-font', 'set.textFont', undefined, 'appearance'],
  ['set-heading-font', 'set.headingFont', undefined, 'appearance'],
  ['set-text-size', 'set.textSize', undefined, 'appearance'],
  ['set-density', 'set.density', undefined, 'appearance'],
  ['set-corners', 'set.corners', undefined, 'appearance'],
  ['set-motion', 'set.motion', undefined, 'appearance'],
  ['set-advanced', 'set.advanced', undefined, 'appearance'],
  ['set-contrast', 'set.contrast', undefined, 'appearance', 'set-advanced'],
  ['set-locked', 'set.lockedTitle', undefined, 'appearance', 'set-advanced'],
  ['set-file', 'set.file', undefined, 'appearance', 'set-advanced'],
  ['set-default-model', 'set.defaultModel', 'set.defaultModelHint', 'accounts'],
  ['set-default-effort', 'set.defaultEffort', 'set.defaultEffortHint', 'accounts'],
  ['set-auto-learned', 'set.autoLearned', 'set.autoLearned.line', 'accounts'],
  ['set-stronger', 'set.strongerWhenStuck', 'set.strongerWhenStuckHint', 'accounts'],
  ['set-reply-style', 'set.replyStyle', 'set.replyStyle.line', 'accounts'],
  ['set-web', 'set.webSearch', 'set.webSearch.line', 'accounts'],
  ['set-summary', 'set.summary', undefined, 'accounts', 'set-codex'],
  ['set-global-memory', 'set.globalMemory', 'set.globalMemoryHint', 'accounts'],
  ['set-local-add', 'local.file', 'local.file.line', 'local'],
  ['set-local-search', 'local.search', 'local.search.line', 'local'],
  ['set-local-folder', 'local.folder', undefined, 'local'],
  ['set-local-engine', 'local.engineProgram', 'local.engine.more', 'local'],
  ['set-permissions', 'set.permissions', 'set.permissions.dontAsk.line', 'access'],
  ['set-hooks', 'set.hooksBody', 'set.hooksHint', 'access'],
  ['set-trust', 'set.faberTrust', 'set.faberTrustHint', 'access'],
  ['set-automatic-askFirst', 'set.automatic.askFirst', 'set.automatic.askFirstHint', 'automatic'],
  ['set-automatic-readDraft', 'set.automatic.readDraft', 'set.automatic.readDraftHint', 'automatic'],
  ['set-automatic-carryOn', 'set.automatic.carryOn', 'set.automatic.carryOnHint', 'automatic'],
  ['set-automatic-watch', 'set.automatic.watch', 'set.automatic.watchHint', 'automatic'],
  ['set-automatic-checks', 'set.automatic.checks', 'set.automatic.checksHint', 'automatic'],
  ['set-automatic-conclude', 'set.automatic.conclude', 'set.automatic.concludeHint', 'automatic'],
  ['set-automatic-offers', 'set.automatic.offers', 'set.automatic.offersHint', 'automatic'],
  ['set-automatic-title', 'set.automatic.title', 'set.automatic.titleHint', 'automatic'],
  ['set-automatic-lessons', 'set.automatic.lessons', 'set.automatic.lessonsHint', 'automatic'],
  ['set-automatic-foldNotes', 'set.automatic.foldNotes', 'set.automatic.foldNotesHint', 'automatic'],
  ['set-automatic-archive', 'set.automatic.archive', 'set.automatic.archiveHint', 'automatic'],
  ['set-extension-dev', 'set.extensionDevMode', 'set.extensionDevModeHint', 'browser'],
  ['set-extension-reload', 'set.extensionReload', 'set.extensionReloadHint', 'browser'],
  ['set-extension-profile', 'set.extensionProfileDelete', 'set.extensionProfileDeleteHint', 'browser'],
  ['set-blocked-hosts', 'set.blockedHosts', 'set.blockedHostsHint', 'browser'],
  ['set-terminal-shell', 'terminal.set.shell', 'terminal.set.shellHint', 'terminal'],
  ['set-terminal-size', 'terminal.set.fontSize', 'terminal.set.fontSizeHint', 'terminal'],
  ['set-terminal-scrollback', 'terminal.set.scrollback', 'terminal.set.scrollbackHint', 'terminal'],
  ['set-picture-changes', 'beforeAfter.showChanges', undefined, 'projects'],
  ['set-projects', 'set.group.yourProjects', 'set.projects.listHint', 'projects'],
  ['set-folder', 'set.chatFolder', 'set.chatFolderHint', 'projects'],
  ['set-voice-language', 'set.voice.language', 'set.voice.languageHint', 'voice'],
  ['set-voice-mic', 'set.voice.mic', 'set.voice.micHint', 'voice'],
  ['set-voice-model', 'set.voice.model', 'set.voice.modelHint', 'voice'],
  ['set-voice-words', 'set.voice.words', 'set.voice.wordsHint', 'voice'],
  ['set-notify', 'set.notifyMe', 'set.notifyHint', 'notifications'],
  ['set-sound', 'set.playSound', 'set.soundLine', 'notifications'],
  ['set-other-windows', 'set.otherWindows', 'set.otherWindowsHint', 'privacy'],
  ['set-out-of-reach', 'set.outOfReach', 'set.outOfReachHint', 'privacy'],
  ['set-tour', 'set.tour', undefined, 'about'],
  ['set-xp', 'first.xp.title', 'set.xpHint', 'about'],
  ['set-report', 'report.action', 'report.hint', 'about'],
  ['set-storage', 'set.storage', 'set.storage.line', 'about'],
];

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The rows whose name, line or section title, in the language now, hold every word of the query. `shown` leaves out a row
 * the page does not draw in the state it is in. */
export function findSettings(query: string, sectionName: (id: string) => string, shown: (id: string) => boolean = () => true): SettingsRow[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return SETTINGS_ROWS.filter(([id, label, hint, section]) => {
    if (!shown(id)) return false;
    const text = plain(`${t(label)} ${hint ? t(hint) : ''} ${sectionName(section)}`);
    return words.every((word) => text.includes(word));
  });
}
