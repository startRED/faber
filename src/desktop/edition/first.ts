// The first start of the test edition, before its engine opens anything: what this Faber is, and whether it begins with a copy
// of the installed Faber's conversations. The answer is written down, so it is asked once; a start that is cut asks again.
import { app, dialog } from 'electron';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import catalog from '../../../ui/locales/test-edition.json' with { type: 'json' };
import { orStop } from '../../host/pane/wait.ts';
import { BUNDLE } from '../legacy_drafts.ts';
import { holdPlace, olderGone } from '../older.ts';
import type { Words } from '../refusal.ts';

/** The edition's own sentences in `language`: the same language whatever its region, else English. */
export function editionWords(language: string): Words {
  const base = (name: string) => (name.split(/[-_]/)[0] ?? '').toLowerCase();
  const all = catalog as Record<string, Words>;
  return all[Object.keys(all).find((name) => base(name) === base(language)) ?? 'en'] as Words;
}
export const filled = (text: string | undefined, values: Words): string => (text ?? '').replace(/\{(\w+)\}/g, (hole, name: string) => values[name] ?? hole);

export interface FirstStart {
  readonly name: string;
  readonly data: string;
  /** The installed Faber's data folder, and everything that is its. */
  readonly from: string;
  readonly installed: readonly string[];
  readonly words: Words;
  /** Nobody is there to be asked. */
  readonly hidden: boolean;
  readonly log: (stage: string, detail: string) => void;
}

type Outcome = { said: string | null; brought: boolean };

/** Answers false when the person closed the question: this Faber then ends, and asks again the next time. */
export async function firstStart({ name, data, from, installed, words, hidden, log }: FirstStart): Promise<boolean> {
  const mark = `${data}-started.json`;
  if (existsSync(mark)) return true;
  const answered = (brought: boolean) => writeFile(mark, JSON.stringify({ brought, at: new Date().toISOString() }));
  const { bring, clean, NoRoom } = await orStop(import('./bring.ts'), AbortSignal.timeout(30_000));
  await clean(data);
  if (hidden) return answered(false).then(() => true);

  const values = { name, from };
  const say = (text: string | undefined, buttons: string[], signal?: AbortSignal) =>
    dialog.showMessageBox({ type: 'info', title: name, message: filled(text, values), buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true, ...(signal && { signal }) });
  const nothingToBring = !existsSync(path.join(from, 'conversations'));
  let message = `${words.about}\n\n${nothingToBring ? words.nothing : words.ask}`;
  const [copy, empty, close] = [words.copy ?? '', words.empty ?? '', words.close ?? ''];
  for (;;) {
    const buttons = nothingToBring ? [empty, close] : [copy, empty, close];
    const { response } = await say(message, buttons);
    const chosen = buttons[response];
    if (chosen === empty) return answered(false).then(() => true);
    if (chosen !== copy) return false;
    const { said, brought } = await tryCopy();
    if (brought) return answered(true).then(() => true);
    message = said ?? '';
  }

  /** Holds the place 2.0 looks for before it opens its data, so none starts before the copy is whole. */
  async function tryCopy(): Promise<Outcome> {
    const place = await holdPlace({ id: BUNDLE, front: () => {}, hears: app.whenReady(), patienceMs: 0 }).catch(() => null);
    if (!place) return { said: words.open ?? '', brought: false };
    const over = new AbortController();
    // Closing this message does not stop the copy: it only says why nothing else shows.
    void say(words.copying, [words.wait ?? ''], over.signal).catch(() => {});
    try {
      // One that is closing gave its place back already and still saves.
      await olderGone({ dataDir: from, exe: process.execPath, waiting: () => log('waiting', 'the installed Faber is still closing') });
      const { conversations, leftOut } = await bring({ from, data, installed });
      log('brought', `${conversations} conversations, ${leftOut} left out`);
      return { said: null, brought: true };
    } catch (error) {
      log('not-brought', error instanceof Error ? error.message : String(error));
      await clean(data).catch(() => {});
      if (error instanceof NoRoom) return { said: filled(words.room, { gb: String(Math.ceil(error.needed / 1e9)) }), brought: false };
      return { said: filled(words.failed, { detail: error instanceof Error ? error.message : String(error) }), brought: false };
    } finally {
      over.abort();
      place.close();
    }
  }
}

/** This edition will not open: it would have touched the installed Faber's data. Shown before the app is ready. */
export function refuseInstalled(name: string, folder: string, language: string): void {
  dialog.showErrorBox(name, filled(editionWords(language).refused, { name, folder }));
  app.exit(1);
}
