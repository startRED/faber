// What the CLI is told for a turn: the person's words, with what it cannot know of the conversation before them.
import { transcript, unanswered } from '../../core/handover.ts';
import { contextMessages, resumable, vendorDriver } from '../../core/model.ts';
import { isAlphanumeric, isBlank } from '../../lib/text.ts';
import type { Read } from '../../contract/state.ts';
import type { Area, Conversation, Message, Vendor } from '../../shared/model.ts';

/** `/compact` and the like are the CLI's own: nothing may stand before them. */
export const isCliCommand = (vendor: Vendor, text: string): boolean => vendorDriver(vendor) === 'claude' && text.startsWith('/') && isAlphanumeric(Array.from(text)[1] ?? '');

/** The files that go with the words, as the CLI finds them. */
export const withAttachments = (text: string, area: Area, shown: readonly string[]): string =>
  shown.length === 0 ? text : `${text}\n\nAttached files${area === 'chat' ? ' (in your working folder)' : ''}:\n${shown.map((file) => `- ${file}`).join('\n')}`;

const attached = (m: Message, place: (file: string) => string, along: readonly Message[] = []): string => {
  const files = (m.attachments ?? []).map((file) => `\n[attached file: ${place(file)}]`).join('');
  return m.images?.length ? `${files}\n[${m.images.length} image(s) sent here are ${along.includes(m) ? 'attached to this message' : 'not included'}]` : files;
};
/** Why the CLI has none of what was said: another one answered, or Faber left the session it had. */
export type Before = 'temporary' | 'reset' | 'other';
const INTRO: Readonly<Record<Before, string>> = {
  temporary: 'Earlier in this temporary conversation:',
  reset: "Earlier in this conversation, before this session's project context or catalog tool servers changed:",
  other: 'Earlier in this conversation, with another assistant:',
};
/** The words behind everything said before, for a CLI that has none of it. */
export const withHistory = (history: readonly Message[], text: string, why: Before, place: (file: string) => string, along: readonly Message[] = []): string => {
  const intro = INTRO[why];
  return `${intro}\n\n${history.map((m) => transcript([m]) + attached(m, place, along)).join('\n\n')}\n\nNow the user says:\n${text}`;
};
/** Whether the question of a reply is known to have reached its CLI. One of an earlier run lists what it was given. */
export type Reached = (reply: Message) => boolean;
const recorded: Reached = (m) => m.sent !== undefined;
const blank = (m: Message): boolean => isBlank(m.text) && !m.thinking && !m.tools?.length;
/** Stopped or failed before its question reached the CLI. */
const neverSent = (m: Message, reached: Reached): boolean => m.role === 'assistant' && (m.status === 'stopped' || m.status === 'error') && blank(m) && !reached(m);
/**
 * What the person asked just before and the CLI may never have read, each with its reply: that one was stopped or failed
 * while the CLI was still starting, or its process went first. A session that goes on has everything else. A command of the
 * CLI's own in between told it nothing of these.
 */
export const missedBefore = (said: readonly Message[], vendor: Vendor, reached: Reached): readonly (readonly [Message, Message])[] => {
  const missed: [Message, Message][] = [];
  let reply: Message | undefined;
  for (const [at, m] of [...said.entries()].reverse()) {
    if (m.role === 'assistant') {
      const command = isCliCommand(vendor, said.slice(0, at).findLast((before) => before.role === 'user')?.text ?? '');
      if (!command && !neverSent(m, reached)) break;
      reply = command ? undefined : m;
    } else if (reply) missed.unshift([m, reply]);
  }
  return missed;
};
/** Those whose pictures go along with this message: only to where they were meant, as one for a model on this PC never leaves it
 * by itself and such a model may see none. */
export const missedPictures = (said: readonly Message[], vendor: Vendor, reached: Reached): readonly Message[] =>
  missedBefore(said, vendor, reached).flatMap(([m, reply]) => ((reply.vendor === 'local') === (vendor === 'local') ? [m] : []));
/** The words with those, their pictures going along with this message. */
export const withMissed = (said: readonly Message[], text: string, vendor: Vendor, reached: Reached, place: (file: string) => string): string => {
  const along = missedPictures(said, vendor, reached);
  const missed = missedBefore(said, vendor, reached).map(([m, reply]) =>
    `${transcript([m])}${attached(m, place, along)}${reply.status === 'stopped' ? `\n${unanswered(reply)}` : ''}`);
  if (missed.length === 0) return text;
  return `Before this the user also wrote the following, which may not have reached you:\n\n${[...new Set(missed)].join('\n\n')}\n\nNow the user says:\n${text}`;
};
/**
 * What was said since `vendor` last answered here, for the session it goes back to, when a model on this PC took part: Auto
 * leaves one by itself, so the account must not go on as if those answers were never given. A turn that failed before its
 * first word, and a command of the CLI's own, carried nothing to it.
 */
export const unheard = (said: readonly Message[], vendor: Vendor, reached: Reached = recorded): readonly Message[] => {
  const last = said.findLastIndex((m, at) => {
    if (m.role !== 'assistant' || m.vendor !== vendor || neverSent(m, reached) || (m.status === 'error' && blank(m))) return false;
    const asked = said.slice(0, at).findLast((before) => before.role === 'user');
    return asked === undefined || !isCliCommand(vendor, asked.text);
  });
  const since = last < 0 ? [] : said.slice(last + 1);
  const here = vendor === 'local' || since.some((m) => m.vendor === 'local');
  return here && since.some((m) => m.role === 'assistant' && m.vendor !== undefined && m.vendor !== vendor) ? since : [];
};
/** This CLI already answered here and has no session to go on from: the reply says that the history was sent again. */
export const sessionWasLost = (c: Read, vendor: Vendor, pending?: string): boolean =>
  !c.temporary && resumable(c as Conversation, vendor) === null && contextMessages(c as Conversation).some((m) => m.id !== pending && m.role === 'assistant' && m.vendor === vendor);
