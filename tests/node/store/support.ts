import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { type Disk, realDisk } from '../../../src/lib/files.ts';
import { decode } from '../../../src/shared/codec/json.ts';
import { conversation as codec } from '../../../src/shared/codec/model.ts';
import type { Conversation, Message, ToolUse } from '../../../src/shared/model.ts';

const fixtures = join(import.meta.dirname, '../../fixtures');
/** A conversation with a real reply and two steps, as the first engine recorded it. */
export const recorded = (change: Partial<Conversation> = {}): Conversation => {
  const { conversation } = JSON.parse(readFileSync(join(fixtures, 'conversation-changes.json'), 'utf8')) as { conversation: unknown };
  return { ...decode(codec, JSON.stringify(conversation)), ...change };
};
export const exported = (change: Partial<Conversation> = {}): Conversation => ({ ...decode(codec, readFileSync(join(fixtures, 'conversation-export.json'), 'utf8')), ...change });

export const said = (id: string, text: string, at = 0, more: Partial<Message> = {}): Message => ({ id, role: 'user', text, at, ...more });
/** A megabyte per message, so a few of them make a long conversation. */
export const long = (messages: number, change: Partial<Conversation> = {}): Conversation =>
  exported({ id: 'long', messages: Array.from({ length: messages }, (_, n) => said(`m${n}`, `${n} ${'é'.repeat(500_000)}`, n)), ...change });
export const step = (id: string, more: Partial<ToolUse> = {}): ToolUse => ({ id, name: 'Bash', input: { command: 'ls' }, ok: true, output: 'fine', ...more });

export const partFiles = (root: string, id = 'long'): string[] => {
  try {
    return readdirSync(join(root, 'conversations', `${id}.parts`)).sort();
  } catch {
    return [];
  }
};

export type Step = 'write' | 'rename' | 'flush';
export const failure = (code: string): Error => Object.assign(new Error(`injected ${code}`), { code });
/** A disk that refuses the operation number `at` (from one) of all of them, and only that one unless `on` says to go on. */
export const failingDisk = (at: number, code = 'ENOSPC', on = false): Disk & { steps: string[] } => {
  const steps: string[] = [];
  const pass = (step: Step, path: string): void => {
    steps.push(`${step} ${path}`);
    if (on ? steps.length >= at : steps.length === at) throw failure(code);
  };
  return {
    steps,
    async write(path, bytes) {
      // Half of it reaches the disk before it fills up.
      if (steps.length + 1 === at) await realDisk.write(path, Buffer.from(bytes as string).subarray(0, 10));
      pass('write', path);
      await realDisk.write(path, bytes);
    },
    async rename(from, to) {
      pass('rename', to);
      await realDisk.rename(from, to);
    },
    async flush(folder) {
      pass('flush', folder);
      await realDisk.flush(folder);
    },
    remove: realDisk.remove,
  };
};
