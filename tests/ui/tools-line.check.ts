import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { ToolsLine, setCatalogOpener } from '../../ui/ToolsLine.tsx';
import type { ToolUse } from '../../ui/api.ts';
import { t, useLanguage } from '../../ui/i18n.ts';
import { stepsSummary, toolRow } from '../../ui/worklog.ts';
import { check, deepEqual, equal, ok } from './check.ts';

const read = (...ids: string[]): ToolUse => ({ id: ids.join(), name: 'commandExecution', input: ids.map((id) => `cat /d/${id}/SKILL.md`).join('; '), ok: true });
const PDF = 'tools/plugin/skills/pdf', DOCX = 'tools/plugin/skills/docx', FIX = 'guide-plugin/skills/fix-a-bug', TEAM = 'guide-plugin/skills/team-work', MINE = '.claude/skills/shop-voice';

function shown(tools: ToolUse[]) {
  const root = document.createElement('div');
  root.className = 'ai';
  root.style.width = '360px';
  document.body.append(root);
  const dispose = render(() => createComponent(ToolsLine, { message: { id: 'm', role: 'assistant', at: 0, status: 'done', text: '', tools } }), root);
  return { root, close: () => { dispose(); root.remove(); } };
}

check('tools line: an answer names the skills and outside tools it used, counts the light ones and says why on a click', () => {
  useLanguage('en');
  const opened: string[] = [];
  setCatalogOpener((id) => opened.push(id));
  const view = shown([{ id: 'r', name: 'Read', input: { file_path: 'a.ts' }, ok: true }, read(FIX, PDF), read(TEAM), read(MINE), { id: 'w', name: 'WebSearch', input: { query: 'x' }, ok: true }, { id: 'b', name: 'Browser', input: {}, ok: false }, { id: 's', name: 'mcp__own-shop__list', input: {}, ok: true }]);
  try {
    equal(view.root.querySelector('summary span')?.textContent, `Used ${t('catalog.name.pdf')}, Shop voice, Web search, 2 more, 2 Faber skills`);
    view.root.querySelector<HTMLElement>('summary')!.click();
    const rows = [...view.root.querySelectorAll('.ctx-used > li')];
    equal(rows.length, 7, 'the read of a file is the work itself');
    deepEqual(rows.slice(0, 4).map((row) => row.querySelector('i')?.textContent), ['faber', 'catalog', 'faber', 'own'].map((kind) => t(`tools.kind.${kind as 'own'}`)));
    view.root.querySelector<HTMLButtonElement>('.ctx-used button')!.click();
    deepEqual(opened, ['pdf']);
    ok(view.root.scrollWidth <= view.root.clientWidth, 'it fits a narrow column');
  } finally { view.close(); }
});

check('tools line: a short one is one quiet line, not a box', () => {
  useLanguage('en');
  const view = shown([read(FIX)]);
  try {
    const [box, line] = [view.root.querySelector<HTMLElement>('.tools-line')!, view.root.querySelector<HTMLElement>('.tools-line summary')!];
    equal(getComputedStyle(box).backgroundColor, 'rgba(0, 0, 0, 0)');
    equal(getComputedStyle(line).padding, '4px 6px');
    ok(line.offsetHeight < 32, `${line.offsetHeight} px`);
  } finally { view.close(); }
});

check('tools line: an answer that used none says nothing', () => {
  const view = shown([{ id: 'r', name: 'Read', input: { file_path: 'a.ts' }, ok: true }, { id: 'c', name: 'Bash', input: { command: 'npm test' }, ok: true }, { ...read(PDF), ok: false }]);
  try { equal(view.root.textContent, ''); } finally { view.close(); }
});

check('worklog: a command that opens skills says which, and still says what else it did', () => {
  useLanguage('en');
  deepEqual(toolRow(read(PDF), true), { label: 'Opened a skill', detail: t('catalog.name.pdf') });
  deepEqual(toolRow(read(PDF, FIX), false), { label: 'Opening 2 skills', detail: `${t('catalog.name.pdf')}, ${t('catalog.guide.fix-a-bug')}` });
  ok(toolRow({ ...read(PDF), input: `${read(PDF).input as string}; git push` }, true).detail.includes(t('step.also.push')));
  equal(stepsSummary([read(PDF, DOCX), read(PDF), { id: 'r', name: 'Read', input: { file_path: 'a.ts' }, ok: true }], true), 'Opened 2 skills · Read 1 file');
});
