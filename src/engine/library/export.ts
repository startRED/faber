// The readable record of a conversation: as text for who asks, or as a Markdown file where the person picks (export).
import { homedir } from 'node:os';
import { resolveLanguage, systemLanguages } from '../../projects/guide.ts';
import { replaceTarget } from '../../host/look.ts';
import type { HandlersOf } from '../../contract/handlers.ts';
import type { Services } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import { Fail } from '../../shared/failure.ts';
import type { ExportWords } from '../../shared/store.ts';
import type { Exported } from '../../store/export.ts';
import { folderOf } from './folder.ts';

const MARKDOWN = { name: 'Markdown', extensions: ['md'] };

const unreadable = (): Fail => new Fail('error.export.read');

/** The words of the screen's language, for a record asked for by an agent or the command line. */
async function wordsOf(s: Services): Promise<ExportWords> {
  const language = resolveLanguage(s.store.settings.now().language, systemLanguages());
  const words = await {
    en: () => import('../../../ui/locales/en.ts').then((m) => m.en),
    'pt-BR': () => import('../../../ui/locales/pt-BR.ts').then((m) => m.ptBR),
    es: () => import('../../../ui/locales/es.ts').then((m) => m.es),
    fr: () => import('../../../ui/locales/fr.ts').then((m) => m.fr),
    de: () => import('../../../ui/locales/de.ts').then((m) => m.de),
  }[language]();
  const word = (key: string): string => {
    const found = (words as unknown as Record<string, unknown>)[key];
    if (typeof found !== 'string') throw unreadable();
    return found;
  };
  return { you: word('export.you'), auto: word('model.auto'), attachments: word('export.attachments'), files: word('export.files'), view: word('view.copied') };
}

/** The file is what is exported, so what only memory has is written first. With a disk that takes nothing more, the person can
 * still take the words to another one: they come from memory. */
async function exported(s: Services, id: string, words: ExportWords): Promise<Exported> {
  const saved = !s.conversations.get(id)?.messages.length || (await s.conversations.saved(id).then(() => true, () => false));
  const c = s.conversations.get(id) ?? (await s.store.conversations.read(id).catch(() => null))?.conversation;
  if (!c) throw unreadable();
  // contract-request: `Store.exported`.
  const store = s.store as unknown as { exported(id: string, words: ExportWords, folder: string, home: string, unsaved?: Read): Promise<Exported> };
  return store.exported(id, words, folderOf(s, c) ?? '', process.env['USERPROFILE'] ?? process.env['HOME'] ?? homedir(), saved ? undefined : c);
}

export function exportPart(s: Services): { handlers: Pick<HandlersOf<'library'>, 'conversation_markdown' | 'export_conversation'> } {
  return {
    handlers: {
      async conversation_markdown({ id }) {
        const words = await wordsOf(s);
        return { markdown: (await exported(s, id, words)).markdown };
      },
      async export_conversation({ id, words }) {
        const { title, markdown } = await exported(s, id, words);
        const stem = [...title.replace(/[^\p{Alphabetic}\p{N} _-]/gu, '')].slice(0, 120).join('').trim() || 'Faber';
        let target: string | null;
        try {
          target = (await s.shell('pickSave', { filter: MARKDOWN, name: `${stem}.md` })).path;
        } catch (e) {
          throw e instanceof Fail && e.key === 'error.host.noWindow' ? e : new Fail('error.export.write');
        }
        if (target === null) return false;
        await replaceTarget(target, markdown).catch(() => {
          throw new Fail('error.export.write');
        });
        return true;
      },
    },
  };
}
