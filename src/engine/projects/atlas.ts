// The map of a whole project (ui/ProjectAtlas.tsx): its parts and files, the notes an AI keeps about them and what the last
// conversations did and where. One read per opening; nothing is kept.
import type { Services } from '../../contract/ports.ts';
import { edited } from '../../core/nudge.ts';
import { asciiLower, takeChars, trim, withoutLast } from '../../lib/text.ts';
import type { AtlasWork, ProjectAtlas } from '../../shared/engine.ts';
import type { Summary } from '../../shared/model.ts';
import { projectOf } from '../memory/trusted.ts';

/** Conversations the map tells of, and the last messages of each that are read. */
const SHOWN = 8;
const LAST = 60;
const MOST_FILES = 80;
/** A note is read whole in its own file; the map shows its start. */
const NOTE_CHARS = 6000;

const slashed = (path: string): string => withoutLast(path.replaceAll('\\', '/'), '/');
/** `file` from the folder it was changed in: the project's, or the conversation's own copy. */
const inside = (file: string, folders: readonly string[]): string[] => {
  const path = slashed(file);
  if (!/^(?:[a-zA-Z]:)?\//.test(path)) return [path.replace(/^\.\//, '')];
  const folder = folders.find((one) => asciiLower(path).startsWith(`${asciiLower(one)}/`));
  return folder === undefined ? [] : [path.slice(folder.length + 1)];
};

async function workIn(s: Services, row: Summary, project: string): Promise<AtlasWork> {
  const open = s.conversations.get(row.id);
  const messages = open ? open.messages.slice(-LAST) : ((await s.store.conversations.page(row.id, -LAST, LAST).catch(() => null))?.messages ?? []);
  const own = await s.conversations.folder(row.id).catch(() => undefined);
  const folders = [project, ...(own === undefined ? [] : [slashed(own)])];
  const files = messages.toReversed().flatMap((m) => m.tools ?? []).filter((tool) => !tool.declined && tool.ok !== false).flatMap(edited).flatMap((file) => inside(file, folders));
  const recap = messages.findLast((m) => m.role === 'assistant' && m.wrapUp)?.wrapUp?.recap;
  return { id: row.id, title: row.title, at: row.updatedAt, files: [...new Set(files)].filter((file) => !file.startsWith('.faber/')).slice(0, MOST_FILES), ...(recap && trim(recap) !== '' ? { recap } : {}) };
}

export async function projectAtlas(s: Services, id: string): Promise<ProjectAtlas> {
  const { path } = projectOf(s, id);
  const rows = s.conversations.listed()
    .filter((row) => row.area === 'project' && row.projectId === id && row.startedBy === undefined && row.reason === undefined)
    .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, SHOWN);
  const [work, known] = await Promise.all([Promise.all(rows.map((row) => workIn(s, row, slashed(path)))), s.workers.run('atlasNotes', path)]);
  const first = [...work.flatMap(({ files }) => files), ...known.notes.flatMap(({ files }) => files)];
  const { areas, files, total, cut, left } = await s.workers.run('atlas', path, first);
  const notes = known.notes.map(({ text, ...note }) => ({ ...note, text: takeChars(text, NOTE_CHARS) }));
  return { areas, files, total, cut, left, notes, work, ...(known.own === undefined ? {} : { own: known.own }) };
}
