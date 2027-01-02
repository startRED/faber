// What the newest conversations of a project concluded, in their own closing words, so the next one does not start blind. Nothing
// is kept in memory: the last messages of a few saved conversations are read at a session's start, within a deadline.
import type { Services } from '../../contract/ports.ts';
import { trim } from '../../lib/text.ts';
import type { Message, Summary } from '../../shared/model.ts';
import type { RecentWork } from '../../store/project_rules.ts';

/** How many conversations the card tells of. */
const SHOWN = 4;
/** How many are read to find them: about half end with no closing box. */
const LOOKED = 10;
/** The closing box is in the last reply, or a little before it when the person only thanked. */
const LAST = 6;
/** A session's start never waits longer for this. */
const PATIENCE = 1500;

const concluded = (row: Summary, messages: readonly Readonly<Message>[]): RecentWork | undefined => {
  const reply = messages.findLast((m) => m.role === 'assistant' && m.wrapUp);
  const box = reply?.wrapUp;
  if (!reply || !box || trim(box.recap) === '') return undefined;
  return { id: row.id, title: row.title, at: reply.at, recap: box.recap, open: !(box.done ?? false) };
};

export async function recentWork(s: Services, conversation: string, project: string): Promise<RecentWork[]> {
  const rows = s.conversations
    .listed()
    .filter((row) => row.area === 'project' && row.projectId === project && row.id !== conversation && row.startedBy === undefined && row.reason === undefined)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, LOOKED);
  const read = async (row: Summary): Promise<RecentWork | undefined> => {
    const open = s.conversations.get(row.id);
    return concluded(row, open ? open.messages.slice(-LAST) : ((await s.store.conversations.page(row.id, -LAST, LAST).catch(() => null))?.messages ?? []));
  };
  const late = Promise.withResolvers<undefined>();
  const cancel = s.clock.after(PATIENCE, () => late.resolve(undefined));
  const found = await Promise.race([Promise.all(rows.map(read)), late.promise]).finally(cancel);
  return (found ?? []).filter((one) => one !== undefined).sort((a, b) => b.at - a.at).slice(0, SHOWN);
}
