/** What `work` answers for each item, in their order, with a few of them under way at a time: the disk answers many small
 * questions at once much sooner than one by one, and other work gets its turn between two groups. */
export async function inBatches<T, R>(items: readonly T[], work: (item: T) => R | Promise<R>, size = 32): Promise<R[]> {
  const answers: R[] = [];
  for (let at = 0; at < items.length; at += size) answers.push(...(await Promise.all(items.slice(at, at + size).map((item) => work(item)))));
  return answers;
}
