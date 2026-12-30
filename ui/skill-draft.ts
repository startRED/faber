import { createStore, produce } from 'solid-js/store';
import { api, type SkillProposal } from './api.ts';
import { failureText } from './i18n.ts';
import { keep, kept } from './unsent.ts';

// The words of a skill while they are written: kept with the composer's unsent text, so leaving the Catalog or closing Faber
// loses none, and an AI that writes one goes on with the page closed.

export interface SkillText {
  name: string;
  use: string;
  body: string;
  /** Other files the person changed, by path; null for one taken out. */
  files: Record<string, string | null>;
  /** The version it was opened at: a digest, or null for the original and for a new one. */
  base: string | null;
}
/** Where the text of a new skill waits, and what the person asked for on the page that creates one. */
export const NEW = 'new';
export const CREATE = 'create';
const place = (key: string) => `skill:${key}`;

export function keptSkill(key: string): SkillText | undefined {
  const text = kept(place(key));
  if (!text) return undefined;
  try {
    const { name, use, body, files, base } = JSON.parse(text) as Partial<SkillText>;
    if (typeof name !== 'string' || typeof use !== 'string' || typeof body !== 'string') return undefined;
    return { name, use, body, files: files && typeof files === 'object' ? files : {}, base: typeof base === 'string' ? base : null };
  } catch {
    return undefined;
  }
}
export const keepSkill = (key: string, text: SkillText | undefined): boolean => keep(place(key), text ? JSON.stringify(text) : '');
export const keptRequest = () => kept(place(CREATE));
export const keepRequest = (text: string) => keep(place(CREATE), text);

export interface Asked { request: string; state: 'working' | 'ready' | 'failed'; proposal?: SkillProposal; error?: string }
/** What an AI was asked for, by the page that asked. One works at a time: another request ends it. */
export const [asks, setAsks] = createStore<Partial<Record<string, Asked>>>({});
export const dropAsk = (key: string) => setAsks(produce((all) => { delete all[key]; }));
let turn = 0;
export async function askAi(key: string, about: { id?: string; name: string; use: string; body: string; original?: boolean }, request: string): Promise<void> {
  const mine = ++turn;
  for (const [other, ask] of Object.entries(asks)) if (ask?.state === 'working') dropAsk(other);
  setAsks(key, { request, state: 'working', proposal: undefined, error: undefined });
  try {
    const proposal = await api.skillAsk({ ...about, request });
    if (mine !== turn) return;
    if (proposal) setAsks(key, { request, state: 'ready', proposal });
    else dropAsk(key);
  } catch (error) {
    if (mine === turn) setAsks(key, { request, state: 'failed', error: failureText(error) });
  }
}
export function stopAsking(key: string): void {
  ++turn;
  dropAsk(key);
  void api.skillAskStop().catch(() => {});
}
/** For the screen checks, which each start with nothing asked. */
export function forgetAsks(): void { ++turn; for (const key of Object.keys(asks)) dropAsk(key); }
