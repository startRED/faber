import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type Follow, type PrView } from '../../ui/api.ts';
import { PrTab } from '../../ui/PrTab.tsx';
import { t, useLanguage } from '../../ui/i18n.ts';
import { check, deepEqual, equal, ok } from './check.ts';

// Board 5-17: the PR tab of a conversation that follows a pull request.
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const follow: Follow = { repo: 'acme/app', number: 412, url: 'https://github.com/acme/app/pull/412', state: 'failing', failed: ['lint'], since: 0 };
const red: PrView = {
  number: 412, title: 'Login with Google', state: 'open', draft: false, head: 'faber/login-google', headOid: 'a'.repeat(40), base: 'main',
  commits: 2, files: 5, additions: 120, deletions: 34, failing: 1,
  checks: [
    { name: 'lint', state: 'failing', seconds: 42, said: '2 errors', link: 'https://github.com/acme/app/runs/1' },
    { name: 'test', state: 'passing', seconds: 125 },
  ],
  comments: [{ author: 'ana', at: Date.now() - 600_000, body: 'Use the shared button.\n<b>here</b>', review: false }],
  body: '<img src=x onerror=alert(1)>Adds the Google login.',
  blocked: { why: 'failing', checks: ['lint'] },
};

async function mount(view: PrView) {
  useLanguage('en');
  const before = { prView: api.prView, prMerge: api.prMerge, openLink: api.openLink };
  const spies = { reads: [] as boolean[], merged: [] as string[][], asked: [] as string[], opened: [] as string[] };
  api.prView = async (_id, fresh) => { spies.reads.push(fresh); return view; };
  api.prMerge = async (id, head, method) => void spies.merged.push([id, head, method]);
  api.openLink = async (url) => void spies.opened.push(url);
  const host = document.createElement('div');
  host.className = 'dock-panel';
  document.body.append(host);
  const [line, setLine] = createSignal(follow);
  const dispose = render(() => createComponent(PrTab, { id: 'conv', get follow() { return line(); }, onAsk: (text: string) => spies.asked.push(text) }), host);
  await settle();
  return { host, spies, setLine, restore: () => { dispose(); host.remove(); Object.assign(api, before); } };
}
const button = (host: HTMLElement, words: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === words);

check('pr tab: the checks are listed, merging is off with its reason, and a failed check becomes a request in the box', async () => {
  const { host, spies, setLine, restore } = await mount(red);
  try {
    deepEqual(spies.reads, [true], 'opening the tab reads the pull request now');
    equal(host.querySelector('.pr-repo')!.textContent, 'acme/app', 'the repository is named');
    equal(host.querySelector('#pr-checks .pane-count')!.textContent, '1');
    ok(host.querySelector('.pr-title')!.textContent!.includes('#412') && host.textContent!.includes('Login with Google'));
    ok(host.textContent!.includes(t('pr.branches', { head: 'faber/login-google', base: 'main', commits: t('pr.commits', { n: 2 }), files: t('pr.files', { n: 5 }) })));
    const rows = [...host.querySelectorAll<HTMLElement>('.pr-check')];
    deepEqual(rows.map((row) => [row.dataset.state, row.querySelector('b')!.textContent]), [['failing', 'lint'], ['passing', 'test']]);
    ok(rows[0]!.textContent!.includes(t('time.seconds', { n: 42 })) && rows[1]!.textContent!.includes(t('time.minutes', { n: 2 })), 'each with how long it ran');
    equal(rows[1]!.querySelector('button'), null, 'only a failed check offers a fix');
    const starts = [host.querySelector('.pr-title')!, ...host.querySelectorAll('.pr-view .term-label'), host.querySelector('.pr-merge')!].map((el) => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft));
    equal(new Set(starts.map(Math.round)).size, 1, 'headings, words and the merge share one margin');
    const merge = button(host, t('pr.merge', { base: 'main' }))!;
    ok(merge.disabled, 'merging stays off while a check fails');
    equal(host.querySelector('.pr-why')!.textContent, t('pr.blocked.failing', { checks: 'lint' }), 'and says why in one line');
    button(host, t('pr.fix'))!.click();
    equal(spies.asked.length, 1);
    ok(spies.asked[0]!.includes('lint') && spies.asked[0]!.includes('2 errors') && spies.asked[0]!.includes('#412'), spies.asked[0]);
    button(host, t('pr.reply'))!.click();
    ok(spies.asked[1]!.includes('ana') && spies.asked[1]!.includes('> Use the shared button.'), spies.asked[1]);
    equal(host.querySelector('.pr-view img, .pr-text b'), null, 'GitHub text is never HTML');
    ok(host.querySelector('.pr-body')!.textContent!.startsWith('<img'), 'it shows as the words it is');
    button(host, t('pr.openSite'))!.click();
    deepEqual(spies.opened, ['https://github.com/acme/app/pull/412']);
    deepEqual(spies.merged, [], 'nothing merges by itself');
    setLine({ ...follow, since: 5 });
    await settle();
    deepEqual(spies.reads, [true, true], 'a move of the follow line reads the pull request again');
  } finally { restore(); }
});

check('pr tab: with every check green, merging asks once more and merges the commit the person saw', async () => {
  const green: PrView = { ...red, checks: [{ name: 'test', state: 'passing', seconds: 125 }], failing: 0, blocked: undefined, method: 'squash' };
  const { host, spies, restore } = await mount(green);
  try {
    equal(host.querySelector('.pr-why'), null);
    const merge = () => button(host, t('pr.merge', { base: 'main' }))!;
    merge().click();
    await settle();
    deepEqual(spies.merged, [], 'the first click only asks');
    ok(host.querySelector('.pr-confirm')!.textContent!.includes(t('pr.confirm', { number: 412, repo: 'acme/app', base: 'main', method: t('pr.method.squash') })),
      'naming the repository and the way it merges');
    equal(document.activeElement, button(host, t('pr.confirmYes')), 'the confirm step takes focus');
    button(host, t('pr.cancel'))!.click();
    await settle();
    equal(document.activeElement, merge(), 'Cancel gives focus back to Merge');
    merge().click();
    await settle();
    button(host, t('pr.confirmYes'))!.click();
    await settle();
    deepEqual(spies.merged, [['conv', 'a'.repeat(40), 'squash']]);
    ok(host.textContent!.includes(t('pr.merged', { base: 'main' })));
    equal(document.activeElement, host.querySelector('.pr-result'), 'a finished merge puts focus on the line that says so');
  } finally { restore(); }
});
