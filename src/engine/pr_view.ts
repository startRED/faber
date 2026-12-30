// The PR tab of a project conversation that follows a pull request (board 5-17): what GitHub says of it, read with the
// person's own gh, and the person's own merge. The view is kept in memory for each pull request and read only while the tab
// is open or a merge runs; following's own readings (`pr_watch.ts`) ask for fewer fields. Only the person reaches both.
import type { Services } from '../contract/ports.ts';
import { type Gh, merge, read } from '../projects/project/remote.ts';
import { Fail } from '../shared/failure.ts';
import type { PrView } from '../shared/projects.ts';
import { followedIn } from '../core/follow.ts';
import type { Watcher } from './pr_watch.ts';

/** The last views read. */
const KEPT = 32;
/** Not at once: GitHub may still say open for a moment, and the next delays grow from this one. */
const AFTER_MERGE = 5_000;

export interface PrTab {
  /** As last read, or read now when `fresh` (the tab opened or refreshes) or never read. */
  view(conversation: string, fresh: boolean): Promise<PrView>;
  /**
   * Merges the followed pull request as the person's own gh, the way they confirmed (`method`): only the commit they saw
   * (`head`), and only when a reading now still finds every check green, GitHub saying it merges and the repository allowing
   * that way. Never deletes the branch, never as an admin.
   */
  merge(conversation: string, head: string, method: string): Promise<void>;
}
export function prTab(s: Services, gh: Gh, watch: Pick<Watcher, 'following' | 'lookLater'>): PrTab {
  const views = new Map<string, PrView>();
  /** The pull request the conversation follows or followed last. */
  const followed = async (id: string): Promise<{ repo: string; number: number; key: string }> => {
    const f = followedIn(await s.conversations.open(id).catch(() => undefined))?.follow;
    if (!f) throw new Fail('error.pr.none');
    return { repo: f.repo, number: f.number, key: `${f.repo}#${f.number}` };
  };
  const readNow = async ({ repo, number, key }: { repo: string; number: number; key: string }): Promise<PrView> => {
    const view = await read(gh, repo, number);
    // shortcut: a session follows a handful of pull requests; past 32 all are dropped and read again when a tab opens.
    if (views.size >= KEPT) views.clear();
    views.set(key, view);
    return view;
  };
  const mergeNow = async (id: string, head: string, method: string): Promise<void> => {
    const pr = await followed(id);
    const view = await readNow(pr);
    if (view.blocked) throw new Fail('error.pr.blocked');
    if (view.headOid !== head || view.method !== method) throw new Fail('error.pr.changed');
    await merge(gh, pr.repo, pr.number, head, method);
    // Following reads it soon, so its line ends as merged and the conversation is put away as after any merge.
    if (watch.following(id)) watch.lookLater(id, AFTER_MERGE);
  };
  return {
    async view(id, fresh) {
      const pr = await followed(id);
      return (fresh ? undefined : views.get(pr.key)) ?? readNow(pr);
    },
    // Every refusal of a merge carries a detail, empty when GitHub said nothing.
    merge: (id, head, method) =>
      mergeNow(id, head, method).catch((e: unknown) => {
        throw e instanceof Fail ? new Fail(e.key, e.detail ?? '', e.data) : e;
      }),
  };
}
