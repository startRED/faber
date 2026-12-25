// Small readings of the app server's answers.
import type { AdvertisedCommand } from '../contract.ts';
import { at, list, str, text } from '../json.ts';
import { splitWhitespace, take, trim } from '../text.ts';
import { said } from './fields.ts';
import { samePath } from './approvals.ts';
import type { Helper } from '../contract.ts';

export type Version = readonly [number, number, number];

const PART = /^(0|[1-9]\d*)$/;
/** What the greeting prints after `faber/`, initialize's client name: the CLI's version. */
export const printedVersion = (greeting: unknown): string | undefined => {
  const first = splitWhitespace(text(at(greeting, 'userAgent')))[0];
  return first?.startsWith('faber/') ? first.slice('faber/'.length) : undefined;
};
export const cliVersion = (greeting: unknown): Version | undefined => {
  const parts = printedVersion(greeting)?.split('.') ?? [];
  if (parts.length !== 3 || !parts.every((part) => PART.test(part) && Number(part) <= 0xffffffff)) return undefined;
  return parts.map(Number) as unknown as Version;
};
/** 0.166.0 is the first release checked with the protected profiles, and that says when an unsubscribed thread shut down. */
export const checkedRelease = (version: Version | undefined): boolean =>
  version !== undefined && (version[0] > 0 || version[1] >= 166);

const NOTE_CHARS = 120;
const firstSentence = (words: string): string => /^[^.!?]*[.!?]?/.exec(words)?.[0] ?? words;
/** The skills of the thread's folder as slash commands. Undefined when the answer has none for it. */
export const skillCommands = (result: unknown, cwd: string): AdvertisedCommand[] | undefined => {
  const entry = list(at(result, 'data')).find((one) => {
    const folder = str(at(one, 'cwd'));
    return folder !== undefined && samePath(folder, cwd);
  });
  const skills = at(entry, 'skills');
  if (!Array.isArray(skills)) return undefined;
  return skills.flatMap((skill): AdvertisedCommand[] => {
    const name = str(at(skill, 'name')) ?? '';
    if (at(skill, 'enabled') !== true || name === '') return [];
    const description = str(at(skill, 'description'));
    const words = said(at(skill, 'shortDescription')) ?? (description === undefined ? '' : firstSentence(description));
    const note = take(trim(words), NOTE_CHARS);
    return [{ name, skill: true, note: note === '' ? null : note }];
  });
};

/** What a stopped helper's error says first, for the agent that called it. */
export const writerExitDetail = (helper: Helper, confirmed: boolean): string => {
  if (helper !== 'is') return '';
  return confirmed ? "The helper's writer exit was confirmed. The CLI stop cause is unknown. " : "The helper's writer exit is unconfirmed. ";
};

/** The answer to a dynamic tool call: the text, then each JPEG picture (base64) as an image the model sees. */
export const dynamicResult = (ok: boolean, text: string, pictures: readonly string[] = []): unknown => ({
  success: ok,
  contentItems: [
    { type: 'inputText', text },
    ...pictures.map((picture) => ({ type: 'inputImage', imageUrl: `data:image/jpeg;base64,${picture}` })),
  ],
});
