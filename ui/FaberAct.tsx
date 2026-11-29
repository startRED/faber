import { createSignal, Index, Show } from 'solid-js';
import type { FaberAct } from './api.ts';
import { ActorMark } from './icons/kinds.tsx';
import { fromEngine, lang, t } from './i18n.ts';
import { en, type Key } from './locales/en.ts';
import { prettyModel, vendorName } from './models.ts';

/** The engine sends plain ids; the sentence names the AI, the model and the effort as the rest of the screen does. */
const named = (params: Record<string, string> = {}) => {
  const effort = `effort.${params.effort}`;
  return {
    ...params,
    ...(params.vendor === 'claude' || params.vendor === 'codex' ? { vendor: vendorName(params.vendor) } : {}),
    ...(params.model ? { model: prettyModel(params.model) } : {}),
    // Mid-sentence: "chose Sonnet, medium effort", not "Medium" or the raw "medium" in another language.
    ...(effort in en ? { effort: t(effort as Key).toLocaleLowerCase(lang()) } : {}),
  };
};

/** Acts that repeat in a busy turn are counted on the closed line ("6 reports passed on"); the rest say their short words. */
const COUNTED: Record<string, Key> = {
  'wake.childDone': 'act.count.childDone',
  'wake.keepGoing': 'act.count.keepGoing',
  'wake.asked': 'act.count.asked',
  'act.helper.started': 'act.count.helpers',
};

/** An act in its short words, lower case to follow "Faber · ": a message Faber sent has its own `act.wake.*` sentence, the
 * longer `wake.*` one stays for the places that say it alone. */
const said = (act: FaberAct) => {
  const short = `act.${act.what}`;
  return short in en ? t(short as Key, named(act.params)) : fromEngine(act.what, named(act.params));
};
const upper = (text: string) => text.charAt(0).toLocaleUpperCase(lang()) + text.slice(1);
const label = (act: FaberAct) => {
  const { actor } = act;
  return actor.who === 'faber' ? t('act.faber') : t(`act.${actor.role}`, { name: actor.model ? prettyModel(actor.model) : vendorName(actor.vendor) });
};

/** The closed line: who acted (one AI when only it decided, else Faber) and what happened, counted, with no reasons. */
export function actSummary(acts: FaberAct[]): { actor: string; mark: 'faber' | 'claude' | 'codex' | 'gemini'; text: string } {
  const one = acts[0]?.actor;
  const solo = one?.who === 'ai' && acts.every((act) => act.kind !== 'helper' && act.actor.who === 'ai' && act.actor.vendor === one.vendor && act.actor.role === one.role);
  const byWhat = new Map<string, { act: FaberAct; n: number }>();
  for (const act of acts) {
    const seen = byWhat.get(act.what);
    if (seen) seen.n++;
    else byWhat.set(act.what, { act, n: 1 });
  }
  const parts = [...byWhat.values()].map(({ act, n }) => {
    const key = COUNTED[act.what];
    if (key) return t(key, { n });
    return n > 1 ? `${said(act)} ×${n}` : said(act);
  });
  const actor = solo ? label(acts[0]!) : t('act.faber');
  const text = parts.join(' · ');
  // An older sentence that already names Faber ("Faber asked the agent…") needs no "Faber ·" before it.
  return { actor, mark: solo && one?.who === 'ai' ? one.vendor : 'faber', text: text.startsWith(actor) ? text : `${actor} · ${text}` };
}

/** One act, opened: its actor when an AI acted, its short words, why, where to change it and what Faber said. Reads `act` live:
 * a row keeps its place (and an open disclosure) while the reply's acts update. */
function Act(props: { act: FaberAct; onChange?: (target: NonNullable<FaberAct['change']>) => void }) {
  const helper = () => props.act.kind === 'helper';
  const line = () => {
    // A helper's row only names it: the brief under it is what it was given.
    if (helper()) return label(props.act);
    const words = said(props.act);
    return props.act.actor.who === 'faber' ? upper(words) : `${label(props.act)} · ${words}`;
  };
  return <div class="faber-act">
    <div class="faber-act-line"><span>{line()}<Show when={props.act.why}>{(why) => <> · {t('act.why', { why: fromEngine(why(), named(props.act.params)) })}</>}</Show></span>
      <Show when={props.act.change && props.onChange}><button type="button" onClick={() => props.onChange?.(props.act.change!)}>{t('act.change')}</button></Show>
    </div>
    <Show when={props.act.sent}><details class="disclosure"><summary>{t('act.sent')}</summary><div class="faber-act-sent">{props.act.sent}</div></details></Show>
  </div>;
}

/** Faber's own acts around a turn as one quiet line, closed (R593): the AI's answer leads, and each act, its reason and the
 * words Faber sent are one click away. The rows are drawn only while open, so a long conversation keeps a small page. By
 * position, not by array: an act joining keeps an open line (and an open brief inside it) open and focused. */
export function FaberActs(props: { acts?: FaberAct[]; onChange?: (target: NonNullable<FaberAct['change']>) => void }) {
  const [open, setOpen] = createSignal(false);
  const summary = () => actSummary(props.acts ?? []);
  return <Show when={props.acts?.length}>
    <details class="faber-act faber-act-group" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary class="faber-act-line"><ActorMark actor={summary().mark} /><span>{summary().text}</span></summary>
      <Show when={open()}><Index each={props.acts}>{(act) => <Act act={act()} onChange={props.onChange} />}</Index></Show>
    </details>
  </Show>;
}
