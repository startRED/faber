import { createEffect, createMemo, createSignal, onCleanup, type Accessor } from 'solid-js';
import { api, type Conversation, type VisualAnswer } from './api.ts';

/** The visual answers of a conversation on screen. Kept as one value: every answer reads it, and none is drawn again while
 * another is being written. */
export function createVisuals(conversation: Accessor<Conversation | undefined>): Accessor<VisualAnswer[] | undefined> {
  const [visuals, setVisuals] = createSignal<{ id: string; answers: VisualAnswer[] }>();
  // Asked only when fence markers or a reply's state change, never for each word or tool tick. The engine decides what closed.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let newest = 0;
  const key = createMemo(() => {
    const c = conversation();
    if (!c) return '';
    const replies = c.messages.filter((m) => m.role === 'assistant').map((m) => {
      const fences = m.text.match(/`{3,}|~{3,}/g)?.join(',') ?? '';
      return `${m.id}:${fences}:${m.status}:${m.visualFileCount ?? 0}`;
    });
    return `${c.id}\0${replies.join('|')}`;
  });
  createEffect(() => {
    if (!key()) return;
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      const id = conversation()?.id;
      const ask = ++newest;
      if (id) void api.visualAnswers(id).then((answers) => {
        if (ask === newest && conversation()?.id === id) setVisuals({ id, answers });
      }).catch(() => {});
    }, 180);
  });
  onCleanup(() => { clearTimeout(timer); newest++; });
  return createMemo(() => (visuals()?.id === conversation()?.id ? visuals()?.answers : undefined));
}
