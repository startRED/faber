// What Faber does by itself in a conversation, each with a switch of its own in Settings.
//
// The person's list holds only what they turned off (`Settings.automationsOff`), so everything new starts on and an older
// Faber that reads a newer list ignores the names it does not know.
import type { Settings } from '../shared/model.ts';

/**
 * One thing Faber does without being asked. The name is what is saved and what the screen's texts are filed under.
 * - `checks`: runs the project's checks when the agent says it is done and has not run them.
 * - `conclude`: asks once for a conclusion a project turn ended without, or for proof a conclusion lacks.
 * - `carryOn`: sends the agent on when it says part of the request is left.
 * - `askFirst`: asks a small model whether the first request of a project conversation needs a question first.
 * - `readDraft`: reads the message being typed so the model is chosen before it is sent.
 * - `title`: names the conversation after its first answer.
 * - `lessons`: learns a rule from work that ended with passing checks.
 * - `foldNotes`: asks the agent to shorten the project's notes when they grow past their limit.
 * - `offers`: offers a self-check, another look or a stronger model under a reply.
 * - `watch`: stops a reply that shows nothing for a long time. Off, the screen still says how long it has been quiet.
 * - `archive`: archives finished conversations.
 */
export type Automation =
  | 'checks' | 'conclude' | 'carryOn' | 'askFirst' | 'readDraft' | 'title' | 'lessons' | 'foldNotes' | 'offers' | 'watch' | 'archive';

export const ALL: readonly Automation[] = [
  'checks', 'conclude', 'carryOn', 'askFirst', 'readDraft', 'title', 'lessons', 'foldNotes', 'offers', 'watch', 'archive',
];

/** The names Faber knows, each once, in its own order: the only ones kept. */
export const clean = (names: readonly string[]): Automation[] => ALL.filter((name) => names.includes(name));

/** Whether Faber may still do this by itself. */
export const automatic = (settings: Settings, automation: Automation): boolean =>
  !(settings.automationsOff ?? []).includes(automation);
