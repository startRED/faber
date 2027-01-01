import { createSignal } from 'solid-js';
import { api, type Choice, type ModelInstruction } from './api.ts';
import type { Option } from './models.ts';

/** What the models the person picked follow in every conversation (R648); unknown until something on screen asks for it. */
export const [instructions, setInstructions] = createSignal<ModelInstruction[]>();
export const loadInstructions = async () => { setInstructions(await api.modelInstructions()); };
export const saveInstruction = async (one: ModelInstruction) => { setInstructions(await api.saveModelInstruction(one)); };
export const removeInstruction = async (id: string) => { setInstructions(await api.removeModelInstruction(id)); };

export interface Draft {
  now: ModelInstruction;
  /** As it is saved; a new one has none. */
  saved?: ModelInstruction;
  /** Another one was asked for while this one was not saved: its page says so. */
  held?: boolean;
}
/** The instruction on the page. Kept here, so another section or a closed Settings never loses what was being written. */
export const [draft, setDraft] = createSignal<Draft>();
export const newDraft = (from: Partial<ModelInstruction> = {}) => setDraft({ now: { id: crypto.randomUUID(), name: '', text: '', rules: '', models: [], on: true, ...from } });
export const editDraft = (saved: ModelInstruction) => setDraft({ saved, now: { ...saved } });
export const changeDraft = (change: Partial<ModelInstruction>) => setDraft((d) => d && { ...d, now: { ...d.now, ...change } });
export const draftChanged = (d: Draft | undefined): boolean => {
  if (!d) return false;
  const { name, text, rules, models } = d.saved ?? { name: '', text: '', rules: '', models: [] };
  return d.now.name !== name || d.now.text !== text || d.now.rules !== rules || [...d.now.models].sort().join() !== [...models].sort().join();
};

/** Opens another one from outside the page, unless the one being written would be lost. */
export const openDraft = (go: () => void) => {
  const now = draft();
  if (now && draftChanged(now)) setDraft({ ...now, held: true });
  else go();
};

export const keyOf = (choice: Choice) => `${choice.vendor}:${choice.model ?? ''}`;
export const follows = (one: ModelInstruction, key: string) => one.on && one.models.includes(key);
/** One model starts or stops following it. One that was off for everybody goes on again: the person asked for it here. */
export const setFollows = async (one: ModelInstruction, key: string, on: boolean) => {
  const change = (models: string[]) => [...models.filter((model) => model !== key), ...(on ? [key] : [])];
  await saveInstruction({ ...one, models: change(one.models), on: on || one.on });
  // Its page may wait half written: saving it there must not undo this.
  setDraft((d) => (d?.saved?.id === one.id ? { saved: { ...d.saved, models: change(d.saved.models), on: on || d.saved.on }, now: { ...d.now, models: change(d.now.models), on: on || d.now.on } } : d));
};
export const optionOf = (options: readonly Option[], key: string) => options.find((o) => keyOf(o.choice) === key);

/** About how many tokens a text takes: no maker's own count, so every place that shows it says "about". */
export const roughTokens = (one: Pick<ModelInstruction, 'text' | 'rules'>) => Math.ceil(([...one.text].length + [...one.rules].length) / 3.6);
export const ruleCount = (rules: string) => rules.split('\n').filter((line) => line.trim()).length;
