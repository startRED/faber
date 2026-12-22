import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A saved conversation as one object. A long one keeps its earlier messages in `{id}.parts/`, named by its main file
 * (`engine-store/src/records.rs`); here they come back in front of the newest ones.
 */
export function readConversation(folder, id) {
  const { earlierMessages, newestMessages, ...conversation } = JSON.parse(readFileSync(join(folder, `${id}.json`), 'utf8'));
  if (!earlierMessages) return conversation;
  const parts = earlierMessages.parts.map(({ file }) => {
    if (!/^[0-9a-f]{32}\.json$/.test(file)) throw new Error(`not a part of a conversation: ${file}`);
    return JSON.parse(readFileSync(join(folder, `${id}.parts`, file), 'utf8'));
  });
  return { ...conversation, messages: [...parts.flat(), ...newestMessages] };
}
