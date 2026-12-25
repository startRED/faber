// What Faber gave the AI for a reply beyond the person's own words. The reply keeps the names of the parts; each text is one
// file named by its content, so replies of one session share it. Keys, tokens, header values, arguments and environment of a
// server never come here.
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { ServerLaunch } from '../contract/driver.ts';
import { realDisk, replaceFile } from '../lib/files.ts';
import { keyedMutex } from '../lib/mutex.ts';
import { byteLength, cutBytes, isBlank, trim } from '../lib/text.ts';
import { Fail } from '../shared/failure.ts';
import type { Message, SentPart } from '../shared/model.ts';
import { researchQuestion } from './turns/research.ts';

/** One part before it is kept: `text` is whole. */
export type Given = Omit<SentPart, 'cut'>;

/** A longer text is cut: a resent history repeats a conversation the screen already holds. */
const MAX_TEXT = 64 * 1024;
/** Both names come from the screen, and are joined to a path. */
const plain = (id: string): boolean => /^[A-Za-z0-9-]+$/.test(id);

/** A server by name and, to tell what it is, only the program's file name or the web address's host. */
export const serverPart = ({ name, command, remote }: ServerLaunch): Given => {
  if (!remote) return { kind: 'server', name, text: command.split(/[\\/]/).findLast((piece) => piece !== '') ?? '' };
  const [host = ''] = remote.url.slice(remote.url.indexOf('://') < 0 ? 0 : remote.url.indexOf('://') + 3).split(/[/?#]/);
  return { kind: 'server', name, text: host.slice(host.lastIndexOf('@') + 1) };
};

/**
 * What one message carried besides `asked`, the person's words; undefined for a message Faber wrote itself. Words found
 * twice (a short message that a note of Faber's repeats) cannot be told apart, so the whole message is kept.
 */
export const around = (asked: string | undefined, sent: string): Given[] => {
  if (asked === undefined) return [{ kind: 'byFaber', text: sent }];
  const words = trim(researchQuestion(asked) ?? asked);
  const at = words === '' ? -1 : sent.indexOf(words);
  if (at >= 0 && sent.indexOf(words, at + words.length) < 0) {
    const [before, after] = [sent.slice(0, at), sent.slice(at + words.length)];
    return [...(isBlank(before) ? [] : [{ kind: 'before' as const, text: trim(before) }]), ...(isBlank(after) ? [] : [{ kind: 'after' as const, text: trim(after) }])];
  }
  return trim(sent) === words ? [] : [{ kind: 'message', text: sent }];
};

export interface SentTexts {
  /** The parts as the reply keeps them. A text that cannot be written leaves its name alone: it never stops a turn. */
  keep(conversation: string, parts: readonly Given[]): Promise<SentPart[]>;
  read(conversation: string, text: string): Promise<string>;
  /** A branch keeps the earlier replies, so it keeps what they were given. */
  copy(from: string, to: string, messages: readonly Readonly<Message>[]): Promise<void>;
  forget(conversation: string): Promise<void>;
}

export const sentTexts = (dataDir: string): SentTexts => {
  const folder = join(dataDir, 'sent');
  const writing = keyedMutex();
  const write = async (dir: string, text: string): Promise<string | undefined> => {
    const id = createHash('sha256').update(text).digest('hex');
    const file = join(dir, `${id}.txt`);
    try {
      if (await stat(file).then((found) => found.isFile(), () => false)) return id;
      await mkdir(dir, { recursive: true });
      await replaceFile(realDisk, file, text);
      return id;
    } catch {
      return undefined;
    }
  };
  return {
    keep: async (conversation, parts) =>
      !plain(conversation)
        ? []
        : writing.run(conversation, async () => {
            const kept: SentPart[] = [];
            for (const { kind, name, text } of parts) {
              const id = text === undefined ? undefined : await write(join(folder, conversation), cutBytes(text, MAX_TEXT));
              const cut = text !== undefined && byteLength(text) > MAX_TEXT;
              kept.push({ kind, ...(name !== undefined && { name }), ...(id !== undefined && { text: id }), ...(cut && { cut }) });
            }
            return kept;
          }),
    async read(conversation, text) {
      if (!plain(conversation) || !plain(text)) throw new Fail('error.sent.gone');
      return readFile(join(folder, conversation, `${text}.txt`), 'utf8').catch(() => {
        throw new Fail('error.sent.gone');
      });
    },
    async copy(from, to, messages) {
      const texts = new Set(messages.flatMap((m) => (m.sent ?? []).flatMap((part) => part.text ?? [])));
      if (texts.size === 0 || !plain(from) || !plain(to)) return;
      const target = join(folder, to);
      if (!(await mkdir(target, { recursive: true }).then(() => true, () => false))) return;
      for (const text of texts) if (plain(text)) await copyFile(join(folder, from, `${text}.txt`), join(target, `${text}.txt`)).catch(() => {});
    },
    async forget(conversation) {
      if (plain(conversation)) await writing.run(conversation, () => rm(join(folder, conversation), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })).catch(() => {});
    },
  };
};
