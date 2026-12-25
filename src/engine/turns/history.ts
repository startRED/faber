// What the CLI is told for a turn: the person's words, with what it cannot know of the conversation before them.
import { transcript } from '../../core/handover.ts';
import { contextMessages, resumable, vendorDriver } from '../../core/model.ts';
import { isAlphanumeric, isBlank } from '../../lib/text.ts';
import type { Read } from '../../contract/state.ts';
import type { Area, Conversation, Message, Vendor } from '../../shared/model.ts';

/** `/compact` and the like are the CLI's own: nothing may stand before them. */
export const isCliCommand = (vendor: Vendor, text: string): boolean => vendorDriver(vendor) === 'claude' && text.startsWith('/') && isAlphanumeric(Array.from(text)[1] ?? '');

/** The files that go with the words, as the CLI finds them. */
export const withAttachments = (text: string, area: Area, shown: readonly string[]): string =>
  shown.length === 0 ? text : `${text}\n\nAttached files${area === 'chat' ? ' (in your working folder)' : ''}:\n${shown.map((file) => `- ${file}`).join('\n')}`;

const attached = (m: Message, place: (file: string) => string): string => {
  const files = (m.attachments ?? []).map((file) => `\n[attached file: ${place(file)}]`).join('');
  return m.images?.length ? `${files}\n[${m.images.length} image(s) sent here are not included]` : files;
};
/** The words behind everything said before, for a CLI that has none of it. */
export const withHistory = (history: readonly Message[], text: string, temporary: boolean, place: (file: string) => string): string => {
  const intro = temporary ? 'Earlier in this temporary conversation:' : 'Earlier in this conversation, with another assistant:';
  return `${intro}\n\n${history.map((m) => transcript([m]) + attached(m, place)).join('\n\n')}\n\nNow the user says:\n${text}`;
};
type Handed = ReadonlySet<string>;
/**
 * Stopped before its question reached the CLI. `handed`: the replies whose question did in this run of Faber; one of an earlier
 * run lists what it was given.
 */
const neverSent = (m: Message, handed: Handed): boolean =>
  m.role === 'assistant' && m.status === 'stopped' && isBlank(m.text) && !m.tools?.length && m.sent === undefined && !handed.has(m.id);
/**
 * The words with what the person asked just before and stopped while the CLI was still starting. A session that goes on has
 * everything else, but never heard of these.
 */
export const withMissed = (said: readonly Message[], text: string, handed: Handed, place: (file: string) => string): string => {
  const since = said.slice(said.findLastIndex((m) => m.role === 'assistant' && !neverSent(m, handed)) + 1);
  const missed = since.some((m) => neverSent(m, handed)) ? since.filter((m) => m.role === 'user') : [];
  if (missed.length === 0) return text;
  return `Before this the user also wrote, and stopped it before it reached you:\n\n${missed.map((m) => transcript([m]) + attached(m, place)).join('\n\n')}\n\nNow the user says:\n${text}`;
};
/**
 * What was said since `vendor` last answered here, for the session it goes back to, when a model on this PC took part: Auto
 * leaves one by itself, so the account must not go on as if those answers were never given. A turn that failed before its
 * first word, and a command of the CLI's own, carried nothing to it.
 */
export const unheard = (said: readonly Message[], vendor: Vendor, handed: Handed = new Set()): readonly Message[] => {
  const last = said.findLastIndex((m, at) => {
    if (m.role !== 'assistant' || m.vendor !== vendor || neverSent(m, handed) || (m.status === 'error' && isBlank(m.text) && !m.tools?.length)) return false;
    const asked = said.slice(0, at).findLast((before) => before.role === 'user');
    return asked === undefined || !isCliCommand(vendor, asked.text);
  });
  const since = last < 0 ? [] : said.slice(last + 1);
  const here = vendor === 'local' || since.some((m) => m.vendor === 'local');
  return here && since.some((m) => m.role === 'assistant' && m.vendor !== undefined && m.vendor !== vendor) ? since : [];
};
/** This CLI already answered here and has no session to go on from: the reply says that the history was sent again. */
export const sessionWasLost = (c: Read, vendor: Vendor): boolean =>
  !c.temporary && resumable(c as Conversation, vendor) === null && contextMessages(c as Conversation).some((m) => m.role === 'assistant' && m.vendor === vendor);
