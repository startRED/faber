import { createMemo, createResource, createSignal, For, Show } from 'solid-js';
import { api } from './api.ts';
import { showFile } from './fileref.ts';
import { t } from './i18n.ts';

/** "Not now" holds until Faber is opened again, and only for the files as they were. */
const [later, setLater] = createSignal<ReadonlySet<string>>(new Set());

const codexs = (file: string) => file.endsWith('.codex');
const antigravitys = (file: string) => /(^|[/:])(\.agents\/|\.agent$|_agents?$)/.test(file);
/** Whether the AI loads that file; with Auto, any of them may answer. */
const reads = (vendor: string | undefined, file: string) =>
  vendor === 'codex' ? codexs(file) : vendor === 'gemini' ? antigravitys(file) : vendor === 'claude' ? !codexs(file) && !antigravitys(file) : true;

/** A project folder's settings that can run commands by themselves, waiting for the person's trust. Read again whenever
 * `turn` changes (a reply starts or ends), so a file that appeared since is asked about. Each name opens what it names to be
 * read first: a file in the running column, a folder in the file manager. `worksIn` is the open conversation, whose folder is
 * the one checked; `conversationId` is given only where that is the project folder itself, and a name outside it, or
 * without one, is plain text. `vendor` is the AI picked: each reads its own files, so another's are not worth asking about. */
export function ProjectRulesCard(props: { projectId?: string; conversationId?: string; worksIn?: string; vendor?: string; turn?: unknown; onError: (error: unknown) => void }) {
  // Each part settles first: the conversation is replaced on every word of a reply, and only a real change reads the folder.
  const project = createMemo(() => props.projectId);
  const conversation = createMemo(() => props.worksIn);
  const turn = createMemo(() => !!props.turn);
  const [state, { refetch }] = createResource(
    () => { const at = turn(); const id = project(); return id ? { id, conv: conversation(), turn: at } : false; },
    (source) => api.projectSettings(source.id, source.conv).then((found) => ({ ...found, id: source.id, conv: source.conv }), () => undefined),
  );
  // Antigravity does not start in such a folder before the yes, so "not now" cannot hide what its error points to.
  const blocked = (files: string[]) => props.vendor === 'gemini' && files.some(antigravitys);
  const asked = () => {
    const found = state.latest;
    return found && found.id === props.projectId && found.conv === props.worksIn && !found.trusted && found.files.some((file) => reads(props.vendor, file)) && !(later().has(`${found.id}:${found.revision}`) && !blocked(found.files)) ? found : undefined;
  };
  const inside = (file: string) => !!props.conversationId && !file.startsWith('../') && !file.startsWith('main:');
  // The files are JSON; every other name listed is a folder.
  const open = (file: string) => (file.endsWith('.json') ? showFile(file) : void api.showFile(props.conversationId!, file).catch(props.onError));
  return (
    <Show when={asked()}>{(found) => (
      <div class="trust-note" role="group" aria-label={t(found().revision ? 'projectRules.ask' : 'projectRules.refused')}>
        <p>{t(found().revision ? 'projectRules.ask' : 'projectRules.refused')}</p>
        <ul><For each={found().files}>{(file) => (
          <li>
            <Show when={inside(file)} fallback={file.startsWith('main:') ? <><code>{file.slice('main:'.length)}</code> {t('projectRules.main')}</> : <code>{file}</code>}>
              <button type="button" class="trust-file" data-action="read-project-file" onClick={() => open(file)}><code>{file}</code></button>
            </Show>
          </li>
        )}</For></ul>
        <div>
          <Show when={found().revision}>{(revision) => (
            <button type="button" class="btn" data-action="trust-project-rules"
              onClick={() => void api.trustProjectRules(found().id, found().conv, revision()).catch(props.onError).then(refetch)}>{t('projectRules.use')}</button>
          )}</Show>
          <Show when={!blocked(found().files)}>
            <button type="button" class="btn ghost" data-action="skip-project-rules"
              onClick={() => setLater(new Set([...later(), `${found().id}:${found().revision}`]))}>{t('projectRules.later')}</button>
          </Show>
          <Show when={!found().files.every(inside)}>
            <button type="button" class="btn ghost" data-action="show-project-folder"
              onClick={() => void api.showProject(found().id).catch(props.onError)}>{t('projectRules.folder')}</button>
          </Show>
        </div>
      </div>
    )}</Show>
  );
}
