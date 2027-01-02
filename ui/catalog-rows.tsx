import { createSignal, For, onCleanup, Show } from 'solid-js';
import { api, type SkillMode, type ToolRow } from './api.ts';
import type { GlyphName } from './Glyphs.tsx';
import { catalogLicenseNotices, failureText, t } from './i18n.ts';
import { en, type Key } from './locales/en.ts';

// What the Catalog knows of one item, shared by its list, its kits and its pages.

// Preserve the legacy catalog's jobs while presenting a few broad groups.
const jobs: Record<string, string> = {
  debugging: 'code', testing: 'code', lean: 'code', architecture: 'code', mcp: 'code', skills: 'code', performance: 'code',
  payments: 'services', platform: 'services', auth: 'services', measure: 'services',
};
export const job = (row: ToolRow) => jobs[row.job] ?? row.job;
// One drawing per job, so a row shows at a glance what kind of help it is; the words beside it carry the meaning.
export const glyphs: Record<string, GlyphName> = {
  debugging: 'bug', testing: 'flask', lean: 'feather', architecture: 'layers', mcp: 'plug', skills: 'wand', performance: 'gauge',
  design: 'palette', plan: 'list', database: 'database', payments: 'card', platform: 'cloud', auth: 'lock', measure: 'gauge',
  audio: 'speaker', computer: 'monitor', mobile: 'phone', documents: 'sheet', marketing: 'megaphone', games: 'gamepad', 'game-design': 'dice', '3d': 'box', code: 'terminal', services: 'cloud',
};
// The work each subject helps with, in the order the first screen shows them; one with no item is not listed.
export const SUBJECTS = ['code', 'design', 'plan', 'documents', 'marketing', 'database', 'services', 'mobile', 'games', 'game-design', '3d', 'audio', 'computer'];

export const words = (key: string, fallback: string) => key in en ? t(key as Key) : fallback;
export const subjectName = (id: string) => words(`catalog.job.${id}`, t('catalog.other'));
export const plugin = (row: ToolRow) => !!row.pluginParts?.length;
/** Instructions, with no program of their own: the AI may choose it, always read it, or never get it. */
export const isSkill = (row: ToolRow) => !plugin(row) && !row.server && !row.runtime;
/** The person says when the AI uses it: a skill or a tool server, never a program or a plugin whole. */
export const hasMode = (row: ToolRow) => !plugin(row) && !row.runtime;
/** Written here from nothing, or brought here: no original stands behind it. */
export const written = (row: ToolRow) => !!row.own && !row.own.copy;
/** The runtime that sees the screen and operates apps: it is a tool server, and the person reads one card before it is on. */
export const computer = (row: ToolRow) => row.runtime?.capability === 'computer';
export const kindOf = (row: ToolRow) => row.server || computer(row) ? t('catalog.mcp') : t(plugin(row) ? 'catalog.kind.plugin' : row.runtime ? 'catalog.kind.runtime' : 'catalog.kind.skill');
/** A personal version keeps the repository of its original, including non-GitHub sources. */
export const credit = (row: ToolRow) => written(row) ? kindOf(row) : `${kindOf(row)} · ${row.repo}`;
export const needsNode = (row: ToolRow) => ((row.server && !row.runtime) || row.requiresNode) && row.nodeAvailable === false;
/** The oldest Node.js a server runs on, where its package asks for more than the others (R552). */
export const NODE: Record<string, string> = { context7: '24', 'sequential-thinking': '24' };
export const needsChrome = (row: ToolRow) => row.id === 'chrome-devtools' || row.id === 'playwright-mcp';
/** When the agent uses an item, or what it can reach: the item's own words, else those of its kind. */
export const about = (row: ToolRow, part: 'when' | 'access') => words(`tools.${row.id}.${part}`, t(computer(row) ? `catalog.computer.${part}` : row.server ? `catalog.${part}Server`
  : row.runtime ? row.runtime.kind === 'python' || row.runtime.command.endsWith('.exe') ? `catalog.${part}Program` : `catalog.${part}Files` : `catalog.${part}Skill`));
/** One line of what it does: the person's own words for theirs. */
export const lineOf = (row: ToolRow) => row.own?.use ?? words(`tools.${row.id}`, row.id);
/** The same in one line, for a list. */
export const shortOf = (row: ToolRow) => row.own?.use ?? words(`tools.${row.id}.short`, lineOf(row));
export const megabytes = (row: ToolRow) => row.runtime ? Math.ceil((row.runtimeDownloadSize ?? row.runtime.size) / 1024 / 1024) : 0;
export const needsUv = (row: ToolRow) => row.runtime?.kind === 'python' && row.uvAvailable === false;
export const unavailable = (row: ToolRow) => needsNode(row) || needsUv(row) || row.runtimeAvailable === false || row.runtimeFits === false;
export const glyph = (row: ToolRow): GlyphName => written(row) ? 'edit' : plugin(row) ? 'puzzle' : row.server && !computer(row) ? 'globe' : glyphs[row.job] ?? 'wand';
// Why its copy cannot be used as it is. An earlier copy Faber checked works: its status only offers the newer one.
export const stuck = (row: ToolRow) => row.older ? undefined : row.status ?? undefined;
// The person's own shelf: what Faber holds a copy of, healthy or waiting for a repair.
export const mine = (row: ToolRow) => row.installed || !!row.status;
export const hasCopy = (row: ToolRow) => row.hasCopy ?? !!(row.installed || row.status);
export const removedCopy = (row: ToolRow) => typeof row.removedEnabled === 'boolean';
/** It left the catalog: only a copy still installed is shown, and only among what the person has. */
export const retired = (row: ToolRow) => row.tier === 'retired';
// An installed copy whose checked pin moved: only versions Faber checked are ever offered (R33).
export const outdated = (row: ToolRow) => !retired(row) && hasCopy(row) && row.status === 'error.tools.update' && !removedCopy(row);
/** It works or stopped working, and the next step is the person's. */
export const needsPerson = (row: ToolRow) => mine(row) && !removedCopy(row) && (outdated(row) || !!stuck(row) || !!row.own?.original);
/** How the AI uses a skill in every project. */
export const modeOf = (row: ToolRow): SkillMode => row.enabled === false ? 'off' : row.mode ?? 'auto';
export const MODES = ['auto', 'always', 'off'] as const;

/** What the person reads before computer control is switched on, put back or replaced. It works only with "Let the AI
 * see other windows", which the person switches here or in Settings; nothing switches it for them. */
export function ComputerCard() {
  const [seeing, setSeeing] = createSignal<boolean>();
  const [failed, setFailed] = createSignal<string>();
  let gone = false;
  onCleanup(() => (gone = true));
  void api.state().then((state) => { if (!gone) setSeeing(!!state.settings.seeOtherWindows); }).catch((error) => { if (!gone) setFailed(failureText(error)); });
  const allow = () => void api.saveSettings({ seeOtherWindows: true }).then(() => { if (!gone) setSeeing(true); }).catch((error) => { if (!gone) setFailed(failureText(error)); });
  return (
    <div data-computer-card>
      <h2>{t('catalog.computer.title')}</h2>
      <For each={['can', 'provider', 'where', 'takeover'] as const}>{(part) => <p>{t(`catalog.computer.${part}`)}</p>}</For>
      <Show when={seeing() === false}><p data-computer-windows>{t('catalog.computer.windows')}</p><button type="button" class="btn" data-computer-allow onClick={allow}>{t('set.otherWindows')}</button></Show>
      <Show when={failed()}><p class="hint" role="alert">{failed()}</p></Show>
    </div>
  );
}
/** What a person must know of a download before it: its size, its memory, its licence and what is missing here. */
export function RuntimeInfo(props: { row: ToolRow }) {
  return <>
    <Show when={props.row.runtime}>{(runtime) => <span class="catalog-line" data-runtime-info>{t('catalog.runtimeSize', { n: megabytes(props.row) })}<Show when={runtime().min_vram_mb}>{(memory) => <> · {t('catalog.runtimeMemory', { n: memory() })}</>}</Show><Show when={runtime().weights_license}> · {runtime().weights_license}</Show></span>}</Show>
    <For each={catalogLicenseNotices(props.row.license, props.row.runtime?.weights_license)}>{(key) => <span class="catalog-line" data-license-notice={key}>{t(key)}</span>}</For>
    <Show when={needsUv(props.row)}><span class="catalog-line">{t('catalog.uvHelp')}</span></Show>
    <Show when={props.row.runtimeAvailable === false}><span class="catalog-line">{t('catalog.runtimeUnavailable')}</span></Show>
    <Show when={props.row.runtimeFits === false}><span class="catalog-line" data-runtime-memory-unavailable>{t('catalog.runtimeMemoryUnavailable')}</span></Show>
  </>;
}
export function PluginLimits(props: { row: ToolRow; claude: boolean }) {
  const limits = () => [
    props.row.pluginParts?.some((part) => part.kind === 'command') && t('catalog.pluginCodexCommands'),
    props.row.pluginParts?.some((part) => part.kind === 'command' || part.kind === 'agent') && t('catalog.pluginProjectsOnly'),
    props.claude && props.row.claudePluginsAvailable === false && props.row.pluginParts?.some((part) => part.kind === 'command' || part.kind === 'agent') && t('catalog.pluginClaudeUnavailable'),
  ].filter(Boolean).join(' ');
  return <Show when={plugin(props.row) && limits()}>{(text) => <p class="catalog-line">{text()}</p>}</Show>;
}

/** How the AI uses one skill, as words that open a list. In one project it may follow what holds for the others. */
export function ModeSelect(props: { label: string; mode: SkillMode; project?: { own?: SkillMode }; disabled?: boolean; onPick: (mode: SkillMode | null) => Promise<unknown> }) {
  const value = () => props.project ? props.project.own ?? 'follow' : props.mode;
  return <select class="mode-pick" data-mode={props.project?.own ?? props.mode} aria-label={props.label} aria-disabled={props.disabled} value={value()} onKeyDown={(e) => { if (props.disabled && e.key !== 'Tab') e.preventDefault(); }} onMouseDown={(e) => { if (props.disabled) e.preventDefault(); }}
    onChange={async (e) => {
      const box = e.currentTarget, next = box.value;
      if (!props.disabled) await props.onPick(next === 'follow' ? null : next as SkillMode);
      box.value = value(); // A refused choice goes back to what is saved
    }}>
    <Show when={props.project}><option value="follow">{t('skill.mode.follow', { mode: t(`skill.mode.${props.mode}`) })}</option></Show>
    <For each={MODES}>{(mode) => <option value={mode}>{t(`skill.mode.${mode}`)}</option>}</For>
  </select>;
}
