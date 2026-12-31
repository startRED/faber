import { For, Show } from 'solid-js';
import type { RunStateName, WrapUp } from './api.ts';
import { Icon } from './Glyphs.tsx';
import { t } from './i18n.ts';
import { elapsed } from './running.ts';

export function ReplyWait(props: { since: number; now: number }) {
  const duration = () => elapsed(props.since, props.now);
  return <span class="reply-wait">· {t('reply.waiting', { time: t(duration().key, { n: duration().n }) })}</span>;
}

export function ReplyChecks(props: { results: [string, boolean][] }) {
  const failed = () => props.results.filter(([, ok]) => !ok).length;
  return (
    <details class="reply-checks">
      <summary>
        <Icon name="right" small />
        {failed() ? t('reply.checksFailed', { n: failed() }) : t('reply.checksPassed')}
      </summary>
      <ul>
        <For each={props.results}>{([command, ok]) =>
          <li><code>{command}</code><span classList={{ failed: !ok }}>{t(ok ? 'reply.checkPassed' : 'reply.checkFailed')}</span></li>
        }</For>
      </ul>
    </details>
  );
}

/** The box waits for the person. One with no question, in work another AI handed out, is that one's to weigh: the engine then
 * says the conversation is unconcluded, not waiting. */
export const closingBlocker = (box?: WrapUp, state?: RunStateName) =>
  !box?.answered && !!(box?.ask || (state !== 'unconcluded' && (box?.outcome === 'blocked' || box?.outcome === 'needsYou')));

/** Plain words with `code` runs, as the agent wrote a file or a setting's name: the runs in the code face, nothing else parsed. */
function Words(props: { text: string }) {
  return <For each={props.text.split('`')}>{(run, i) => (i() % 2 ? <code>{run}</code> : run)}</For>;
}

export function ReplyBlocker(props: { box: WrapUp; sending?: boolean; onReply?: (text: string) => void; onWrite?: () => void }) {
  const actions = () => props.onReply ? props.box.actions ?? [] : [];
  const reason = () => props.box.summary?.couldNotReach || props.box.summary?.notDone;
  // With no question of its own, the box names the missing thing alone ("Printing on paper."): the title says what that is.
  const title = () => props.box.ask || (reason() ? t(props.box.summary?.couldNotReach ? 'reply.notReached' : 'reply.notDone') : props.box.summary?.result || props.box.recap);
  return (
    <div class="ask wrap-ask reply-blocker" role="group" aria-label={t('reply.blocker')}>
      <Icon name="ask" small />
      <section class="blocker-copy">
        <p class="q"><b>{title()}</b></p>
        <Show when={reason()}>{(text) => <p class="note"><Words text={text()} /></p>}</Show>
      </section>
      <div class="wrap-actions">
        {/* One filled button, the recommendation; the other replies are quiet links under it (board 4-11). */}
        <For each={actions()}>{(action, i) =>
          <button type="button" class={i() === 0 ? 'btn primary' : 'link wrap-other'} disabled={props.sending} onClick={() => props.onReply?.(action)}>{action}</button>
        }</For>
        <Show when={!actions().length && props.onWrite}>
          <button type="button" class="btn primary" onClick={() => props.onWrite?.()}>{t('reply.write')}</button>
        </Show>
      </div>
    </div>
  );
}
