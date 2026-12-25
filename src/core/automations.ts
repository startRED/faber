// What Faber does by itself in a conversation, each with a switch of its own in Settings. The person's list holds only what
// they turned off, so everything new starts on, and an older Faber ignores the names it does not know.
import type { Settings } from '../shared/model.ts';

export const AUTOMATIONS = ['checks', 'conclude', 'carryOn', 'askFirst', 'readDraft', 'title', 'lessons', 'foldNotes', 'offers', 'watch', 'archive'] as const;
export type Automation = (typeof AUTOMATIONS)[number];

/** The names Faber knows, once each and in its own order. */
export const cleanAutomations = (names: readonly string[]): string[] => AUTOMATIONS.filter((name) => names.includes(name));
export const automatic = (settings: Settings, automation: Automation): boolean => !settings.automationsOff?.includes(automation);
