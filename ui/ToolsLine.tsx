import { createMemo, createSignal, For, Show } from 'solid-js';
import { type ToolUsed, toolsUsed } from '../src/shared/tools_used.ts';
import type { Message } from './api.ts';
import { catalogName, lang, skillKind, skillName, t } from './i18n.ts';
import { ToolGlyph, toolKind } from './icons/kinds.tsx';
import { readsIn } from './language.ts';
import { toolRow } from './worklog.ts';

// Which skills and outside tools an answer used: one quiet line under it, whose click says how often and why. Reading files,
// changing them and running commands are the work itself, which the steps already show.

/** Opens an item in the Catalog; the app sets it once, so an answer needs no road of its own to the Catalog. */
const [opener, setOpener] = createSignal<(id: string) => void>();
export const setCatalogOpener = (open: (id: string) => void): void => { setOpener(() => open); };

/** What a tool is called beside a skill's name, or nothing for the everyday steps. */
function toolName(name: string): string | undefined {
  if (name === 'WebSearch' || name === 'webSearch' || name === 'WebFetch') return t('tools.web');
  if (name === 'Browser') return t('tools.browser');
  if (name === 'MakePicture' || name === 'imageGeneration') return t('tools.pictures');
  if (name === 'Artifact' || name.startsWith('mcp__claude-artifacts__')) return t('tools.pages');
  const server = /^mcp__(.+?)__/.exec(name)?.[1];
  // A plugin's server is called `plugin_<plugin>_<server>`, and one the person added `own-<name>`.
  return server && catalogName(server.replace(/^plugin_[^_]+_|^own-/, ''));
}

/** One tool the AI used: its name, how often, and why in the AI's own words. `quiet` leaves out that it gave none. */
export function UsedRow(props: { row: ToolUsed; quiet?: boolean; onCatalog?: (id: string) => void }) {
  const [name, detail, times, failed, said] = props.row;
  // The AI may write to itself in English: words in the person's language come first.
  const reasons = said.toSorted((a, b) => Number(readsIn(b, lang())) - Number(readsIn(a, lang())));
  const skill = name === 'Skill' && detail !== '';
  const server = /^mcp__.+?__(.*)$/.exec(name);
  const row = skill ? { label: skillName(detail), detail: t(`tools.kind.${skillKind(detail)}`) }
    : server ? { label: toolName(name)!, detail: server[1] ? server[1].replace(/[_-]+/g, ' ').trim() : t('tools.opened') }
    : toolRow({ id: '', name, input: name === 'Artifact' && detail ? { action: detail } : undefined, ok: true }, true);
  const inCatalog = () => (skill && skillKind(detail) === 'catalog' ? props.onCatalog : undefined);
  return (
    <li>
      <span class="ctx-used-name"><ToolGlyph kind={toolKind(name)} small />
        <Show when={inCatalog()} fallback={<b>{row.label}</b>}>{(open) => <button type="button" class="link" title={t('ctx.toolsOpen', { name: row.label })} onClick={() => open()(detail.slice('faber:'.length))}>{row.label}</button>}</Show>
        <Show when={row.detail}><i>{row.detail}</i></Show></span>
      <span class="ctx-used-times">{[t('ctx.usedTimes', { n: times }), failed ? t('ctx.usedFailed', { n: failed }) : ''].filter(Boolean).join(' · ')}</span>
      <Show when={reasons[0] ?? (!props.quiet && t('ctx.usedNoWhy'))}>{(why) => <p class="ctx-why">{why()}</p>}</Show>
      <Show when={reasons.length > 1}>
        <details class="disclosure"><summary>{t('ctx.usedMore', { n: reasons.length - 1 })}</summary><For each={reasons.slice(1)}>{(why) => <p class="ctx-why">{why}</p>}</For></details>
      </Show>
    </li>
  );
}

const NAMED = 3;

/** The line under a finished answer. Faber's own skills are light and many, so they are counted, not listed, until it opens. */
export function ToolsLine(props: { message: Message }) {
  const rows = createMemo(() => toolsUsed([props.message]).filter(([name, detail]) => (name === 'Skill' ? detail !== '' : toolName(name) !== undefined)).reverse());
  const words = () => {
    const guides = rows().filter(([name, detail]) => name === 'Skill' && skillKind(detail) === 'faber').length;
    const names = [...new Set(rows().flatMap(([name, detail]) => (name !== 'Skill' ? toolName(name)! : skillKind(detail) === 'faber' ? [] : skillName(detail))))];
    const more = names.length - NAMED;
    return [...names.slice(0, NAMED), ...(more > 0 ? [t('tools.more', { n: more })] : []), ...(guides ? [t('tools.guides', { n: guides })] : [])].join(', ');
  };
  return (
    <Show when={rows().length}>
      <details class="disclosure tools-line" data-testid="tools-line">
        <summary><ToolGlyph kind="skill" small /><span>{t('tools.line', { what: words() })}</span></summary>
        <ul class="ctx-used"><For each={rows()}>{(row) => <UsedRow row={row} quiet onCatalog={opener()} />}</For></ul>
      </details>
    </Show>
  );
}
