import { For, Show } from 'solid-js';
import type { WrapUp } from './api.ts';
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

export const closingBlocker = (box?: WrapUp) =>
  !box?.answered && !!(box?.ask || box?.outcome === 'blocked' || box?.outcome === 'needsYou');

export function ReplyBlocker(props: { box: WrapUp; sending?: boolean; onReply?: (text: string) => void; onWrite?: () => void }) {
  const actions = () => props.onReply ? props.box.actions ?? [] : [];
  const reason = () => props.box.summary?.couldNotReach || props.box.summary?.notDone;
  return (
    <div class="ask wrap-ask reply-blocker" role="group" aria-label={t('reply.blocker')}>
      <section class="blocker-copy">
        <p class="q"><b>{props.box.ask || reason() || props.box.summary?.result || props.box.recap}</b></p>
        <Show when={props.box.ask && reason()}>{(text) => <p class="note">{text()}</p>}</Show>
      </section>
      <div class="wrap-actions">
        <For each={actions()}>{(action, i) =>
          <button type="button" class={i() === 0 ? 'btn primary' : 'btn secondary'} disabled={props.sending} onClick={() => props.onReply?.(action)}>{action}</button>
        }</For>
        <Show when={!actions().length && props.onWrite}>
          <button type="button" class="btn primary" onClick={() => props.onWrite?.()}>{t('reply.write')}</button>
        </Show>
      </div>
    </div>
  );
}
