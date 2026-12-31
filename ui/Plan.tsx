import { createSignal, For, Show } from 'solid-js';
import type { GuardFact, Plan, PlanCount, Proof, RunStateName, WrapUp } from './api.ts';
import { Collapse } from './controls.tsx';
import { Icon } from './Glyphs.tsx';
import { t } from './i18n.ts';
import { closingBlocker, ReplyBlocker } from './ReplyCards.tsx';

/** "3 of 7": how far a plan has come, for the running column and the sidebar. */
export const planWords = (n: PlanCount) => t('plan.count', { done: n.done, total: n.total });

export function PlanNotice(props: { plan: Plan }) {
  return <Show when={props.plan.raisedBecause}>{(reason) =>
    <p class="note" role="status">{t('plan.raised', { size: t(`plan.size.${props.plan.size ?? 'small'}`), reason: t(`plan.boundary.${reason()}`) })}</p>
  }</Show>;
}

/** The agent's plan starts closed in the thread and opens directly inside Technical details. */
export function PlanList(props: { plan: Plan; now?: string; names?: Record<string, string>; onOpen?: (id: string) => void; inDetails?: boolean }) {
  const count = () => ({ done: props.plan.steps.filter((s) => s.state === 'done').length, total: props.plan.steps.length });
  const [open, setOpen] = createSignal(false);
  const current = () => props.plan.steps.find((s) => s.state === 'active') ?? props.plan.steps.find((s) => s.state === 'pending');
  return (
    <section class="plan" classList={{ 'reply-plan': !props.inDetails }} aria-label={t('plan.label')}>
      <Show when={!props.inDetails && props.plan.steps.length}>
        <button type="button" class="plan-head" aria-expanded={open()} onClick={() => setOpen(!open())}>
          <Icon name={open() ? 'down' : 'right'} small />
          <span>{t('plan.label')}</span>
          <span class="num">{planWords(count())}</span>
          <Show when={!open() && current()}>{(step) => <span class="plan-now">{step().text}</span>}</Show>
        </button>
      </Show>
      <Show when={!props.inDetails}><PlanNotice plan={props.plan} /></Show>
      <Collapse open={props.inDetails || open() || !props.plan.steps.length}>
      <Show when={props.plan.contract}>
        {(contract) => (
          <div class="plan-contract">
            <Show when={contract().extends || contract().newBecause}>
              <p class="note">{contract().extends ? t('plan.extends') : t('plan.new')}: {contract().extends || contract().newBecause}</p>
            </Show>
            <Show when={contract().proof || contract().target}>
              <p class="note"><Show when={contract().proof}>{t('plan.proof')}: {contract().proof}</Show><Show when={contract().target}>{contract().proof && ' · '}{t('plan.target')}: {contract().target}</Show></p>
            </Show>
          </div>
        )}
      </Show>
      <ol>
        <For each={props.plan.steps}>
          {(step) => (
            <li
              class={step.state}
              aria-current={step.state === 'active' ? 'step' : undefined}
            >
              <span class="mark" aria-hidden="true">
                <Show when={step.state === 'done'}>
                  <Icon name="check" small />
                </Show>
              </span>
              <span class="text">{step.text}</span>
              <Show when={step.state === 'active' && props.now}>
                <span class="now"> · {props.now}</span>
              </Show>
              <Show when={step.files?.length}><span class="member plan-files">{step.files?.join(' · ')}</span></Show>
              <span class="sr">{t(`plan.state.${step.state}`)}</span>
              <Show when={step.state === 'done' && step.evidence}>{(evidence) => <span class="now"> · {evidence()}</span>}</Show>
              <Show when={step.conversation}>
                {(id) => (
                  <span class="member">
                    <button type="button" class="link" onClick={() => props.onOpen?.(id())}>
                      {props.names?.[id()] || t('agent.untitled')}
                    </button>
                    <Show when={step.member}>{(state) => <span class="member-state" data-state={state()}> · {t(`agent.${state()}`)}</span>}</Show>
                  </span>
                )}
              </Show>
            </li>
          )}
        </For>
      </ol>
      <Show when={props.plan.estimate?.economy}>
        <p class="note">{t('plan.economy')}</p>
      </Show>
      </Collapse>
    </section>
  );
}

/** What Faber saw behind a done conclusion: how many things asked a receipt confirms, what is not confirmed, and what it
 * noticed in the edits. Quiet lines; a conclusion let through without proof says so first. */
function ProofLines(props: { proof: Proof }) {
  const fact = (f: GuardFact) =>
    f.kind === 'outside' ? t('wrap.fact.outside', { n: f.count, files: f.files.join(', ') })
      : f.kind === 'weakened' ? t('wrap.fact.weakened', { file: f.file, n: f.removed })
      : t(`wrap.fact.${f.kind}`, { file: f.file });
  return (
    <div class="wrap-proof" data-labelled={props.proof.labelled ? '' : undefined}>
      <Show when={props.proof.labelled}><p>{t('wrap.proof.labelled')}</p></Show>
      <Show when={props.proof.total > 0}><p>{t('wrap.proof.count', { confirmed: props.proof.confirmed, total: props.proof.total })}</p></Show>
      <Show when={props.proof.missing?.length}><p>{t('wrap.proof.missing', { list: (props.proof.missing ?? []).join('; ') })}</p></Show>
      <Show when={props.proof.failed}><p>{t('wrap.proof.failed')}</p></Show>
      <Show when={props.proof.noCheck}><p>{t('wrap.proof.noCheck')}</p></Show>
      <Show when={props.proof.unchecked && props.proof.labelled && !props.proof.total}><p>{t('wrap.proof.unchecked')}</p></Show>
      <For each={props.proof.facts ?? []}>{(f) => <p>{fact(f)}</p>}</For>
    </div>
  );
}

/** The closing box of a task: the recap, and one question whose buttons reply for the person, the recommendation first. A
 * question Faber answered for them while Keep going ran keeps no buttons: the reply's answers card says what it chose. */
export function WrapUpBox(props: { box: WrapUp; open: boolean; state?: RunStateName; written?: boolean; sending?: boolean; onReply?: (text: string) => void; onWrite?: () => void }) {
  // A conclusion with its summary is the AI's own last message in the thread: the box then holds only its question, if any.
  // An AI that concluded and wrote nothing after it leaves the recap here, so the result is never lost.
  const selected = () => props.box.present === 'summary';
  const own = () => !!props.box.summary && props.written !== false && !selected();
  const visibleProof = () => {
    const proof = props.box.proof;
    return proof && (selected() || !own() || proof.labelled || proof.failed || proof.unchecked ||
      proof.confirmed < proof.total || proof.missing?.length || proof.facts?.length) ? proof : undefined;
  };
  const blocking = () => props.open && closingBlocker(props.box, props.state);
  // Work another AI handed out says what stopped it, with nothing to answer here.
  const stopped = () => (props.open && !blocking() && !props.box.answered && ['blocked', 'needsYou'].includes(props.box.outcome ?? '') ? props.box.summary?.couldNotReach || props.box.summary?.notDone : undefined);
  return (
    <Show when={!own() || props.box.ask || visibleProof() || blocking() || stopped()}>
      <section class="wrap-up" classList={{ 'with-blocker': blocking() }} aria-label={t('wrap.label')}>
        <Show when={!own()}>
          <p class="recap">{props.box.recap}</p>
        </Show>
        <Show when={stopped()}>{(text) => <p class="recap">{text()}</p>}</Show>
        <Show when={visibleProof()}>{(proof) => <ProofLines proof={proof()} />}</Show>
        <Show when={blocking()} fallback={<Show when={props.box.ask}><div class="wrap-ask"><p class="q">{props.box.ask}</p></div></Show>}>
          <ReplyBlocker box={props.box} sending={props.sending} onReply={props.onReply} onWrite={props.onWrite} />
        </Show>
      </section>
    </Show>
  );
}
