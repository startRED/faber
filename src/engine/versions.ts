// The versions of a message (parity T7): the conversations of the same family that hold the same messages before it and a
// message of the person's own at its place. No second history is stored.
import type { Services } from '../contract/ports.ts';
import type { BranchOf, Message, Versions } from '../shared/model.ts';

interface Shape {
  readonly id: string;
  readonly createdAt: number;
  readonly messages: readonly Pick<Message, 'id' | 'role' | 'at'>[];
}

/** Every conversation linked to `id` by branching, itself first. */
const familyOf = (links: readonly (readonly [string, string])[], id: string): string[] => {
  const family = [id];
  for (let next = 0; next < family.length; next++) {
    const at = family[next];
    for (const [child, parent] of links) {
      const other = child === at ? parent : parent === at ? child : undefined;
      if (other !== undefined && !family.includes(other)) family.push(other);
    }
  }
  return family;
};

export function versionsAmong(members: readonly Shape[], id: string): Versions[] {
  const me = members.find((m) => m.id === id);
  if (!me) return [];
  // How many messages each member shares with this one from the start: one pass each, however long the history.
  const shared = members.map((m) => {
    const limit = Math.min(m.messages.length, me.messages.length);
    let n = 0;
    while (n < limit && m.messages[n]!.id === me.messages[n]!.id) n++;
    return n;
  });
  const found: Versions[] = [];
  for (const [i, { id: mine, role }] of me.messages.entries()) {
    if (role !== 'user') continue;
    const seen: { message: string; at: number; conversation: string; created: number }[] = [];
    for (const [n, member] of members.entries()) {
      const message = member.messages[i];
      if (shared[n]! < i || message?.role !== 'user') continue;
      const old = seen.find((s) => s.message === message.id);
      if (!old) seen.push({ message: message.id, at: message.at, conversation: member.id, created: member.createdAt });
      // A later branch holds this version too; it shows in the conversation where it was written, or here.
      else if (member.id === id || (old.conversation !== id && member.createdAt < old.created)) {
        old.conversation = member.id;
        old.created = member.createdAt;
      }
    }
    if (seen.length < 2) continue;
    seen.sort((a, b) => a.at - b.at || a.created - b.created);
    found.push({
      messageId: mine,
      at: Math.max(0, seen.findIndex((s) => s.message === mine)),
      list: seen.map((s) => ({ conversationId: s.conversation, messageId: s.message })),
    });
  }
  return found;
}

/** The open members from memory; the others are read and dropped, so looking holds nothing. An archived one is put away. */
export async function versionsOf(s: Services, id: string): Promise<Versions[]> {
  const family = familyOf(s.store.conversations.branches(), id);
  if (family.length < 2) return [];
  const members: Shape[] = [];
  for (const member of family) {
    const c = s.conversations.get(member) ?? (await s.store.conversations.read(member).catch(() => null))?.conversation;
    if (!c || (c.archivedAt !== undefined && member !== id)) continue;
    members.push({ id: member, createdAt: c.createdAt, messages: c.messages.map(({ id: m, role, at }) => ({ id: m, role, at })) });
  }
  return versionsAmong(members, id);
}

/**
 * A conversation that goes takes no family apart: what branched from it now branches from where it came from (from the first
 * of its branches when it was the first of the family), so the versions that stay keep finding each other. `heir` is where
 * `gone` itself branched from, read before its record went. For `conversations.remove`; wired by the lane of turns.
 */
export async function keepFamily(s: Services, gone: string, heir: BranchOf | undefined): Promise<void> {
  const ids = s.store.conversations.branches().filter(([, parent]) => parent === gone).map(([child]) => child);
  const children: { id: string; createdAt: number }[] = [];
  for (const id of ids) {
    const c = await s.conversations.open(id).catch(() => undefined);
    if (c) children.push({ id, createdAt: c.createdAt });
  }
  // The folder lists files in no fixed order: the oldest branch is the first, then by id.
  children.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
  let next = heir;
  for (const { id } of children) {
    const own = s.conversations.get(id)?.branchOf;
    const from = next;
    s.conversations.edit(id, 'conversations', (c) => {
      if (from) c.branchOf = from;
      else delete c.branchOf;
    });
    if (!next && own) next = { conversationId: id, messageId: own.messageId };
    // Written before the answer: the chat they branched from is gone already.
    await s.conversations.saved(id).catch(() => s.log('a branch of a deleted conversation could not be saved'));
  }
}
