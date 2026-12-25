// Look around, the engine's side of src/core/look.ts: once a reply is done, the text its changes removed is looked for in the
// rest of the conversation's folder, after the turn and within `AFTER_TURN`. The places found go on the reply's offer, or make
// one of their own. How often an offer is made and used is counted on this PC (src/store/look_log.ts).
import type { Services } from '../contract/ports.ts';
import type { TurnRef } from '../contract/state.ts';
import { AFTER_TURN, removed, search, withPlaces } from '../core/look.ts';
import { inputHash } from '../core/model.ts';
import { parseJson } from '../shared/codec/codec.ts';
import { join } from '../store/permissions/path.ts';
import { TRANSCRIPTS_DIR } from '../store/archive.ts';
import { isRequest, note } from '../store/look_log.ts';
import { transcriptStore } from '../store/transcript.ts';
import type { Area, Message } from '../shared/model.ts';

/** The tools whose input says what a change removed. */
const CHANGES = ['Edit', 'MultiEdit', 'Write', 'fileChange'];

export interface LookAround {
  /** A reply started: when the person's message is the one the "Look around" button writes, the newest offer was used. */
  started(turn: TurnRef): void;
  /** A reply ended: its offer is counted, and what its changes removed is looked for. */
  ended(conversation: string, reply: string): void;
}

export const lookingAround = (s: Services): LookAround => {
  const details = transcriptStore(join(s.dataDir, TRANSCRIPTS_DIR));
  const messages = (id: string): readonly Readonly<Message>[] => s.conversations.get(id)?.messages ?? [];
  const count = (event: 'offered' | 'used', sign: string, area: Area): void =>
    void note(s.dataDir, s.clock.now(), event, sign, area).catch(() => s.log('the count of offers was not written'));

  /** The message with the whole input of its changes. Null when one cannot be read as it was. */
  const whole = async (id: string, message: Readonly<Message>): Promise<Message | null> => {
    const copy = structuredClone(message) as Message;
    for (const tool of copy.tools ?? []) {
      if (!tool.detail || !CHANGES.includes(tool.name)) continue;
      const input = parseJson(await details.readDetail(id, tool.id, tool.detail.pages, tool.detail.bytes));
      if (inputHash(input) !== tool.detail.hash) return null;
      tool.input = input;
    }
    return copy;
  };
  const around = async (id: string, message: Readonly<Message>): Promise<void> => {
    const read = await whole(id, message);
    const needles = read ? removed(read) : [];
    if (needles.length === 0) return;
    const places = await search(await s.conversations.folder(id), needles, AFTER_TURN);
    const now = messages(id).find((m) => m.id === message.id);
    const area = s.conversations.get(id)?.area;
    if (places.length === 0 || !now || !area) return;
    // The reply may have changed meanwhile, so that it offers something else.
    const offer = withPlaces(now as Message, places);
    if (JSON.stringify(offer) === JSON.stringify(now.look ?? null)) return;
    // One that only gained its places was counted when the reply ended.
    if (!now.look && offer) count('offered', offer.reason, area);
    s.conversations.message(id, message.id, (m) => {
      if (offer) m.look = offer;
      else delete m.look;
    });
    s.turns.show(id, message.id, true);
  };

  return {
    started({ conversation, reply }) {
      const all = messages(conversation);
      const before = all.slice(0, all.findIndex((m) => m.id === reply));
      const area = s.conversations.get(conversation)?.area;
      const look = before.findLast((m) => m.role === 'assistant')?.look;
      if (look && area && isRequest(before.findLast((m) => m.role === 'user')?.text ?? '')) count('used', look.reason, area);
    },
    ended(conversation, reply) {
      const message = messages(conversation).find((m) => m.id === reply);
      const area = s.conversations.get(conversation)?.area;
      if (message?.status !== 'done' || !area) return;
      if (message.look) count('offered', message.look.reason, area);
      if (!s.switches.automatic('offers')) return;
      // A folder that is not there, or a page that cannot be read, offers nothing.
      around(conversation, message).catch(() => {});
    },
  };
};
