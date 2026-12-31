import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { GUIDES, skillsNamed, skillsOpened } from '../../../src/shared/skill_use.ts';
import { toolsUsed } from '../../../src/shared/tools_used.ts';
import type { Message } from '../../../src/shared/model.ts';

const ran = (command: string): string[] => skillsOpened({ name: 'commandExecution', input: command, ok: true });
const KIT = 'C:\\\\Users\\\\me\\\\Faber\\\\tools\\\\kits\\\\1a-2b\\\\skills';

test('a skill is opened by the tool made for it or by reading its file, and its name says whose it is', () => {
  assert.deepEqual(skillsOpened({ name: 'Skill', input: { skill: 'faber:pdf' }, ok: true }), ['faber:pdf']);
  assert.deepEqual(skillsOpened({ name: 'Read', input: { file_path: 'C:\\x\\.claude\\skills\\mine\\SKILL.md' }, ok: true }), ['mine']);
  assert.deepEqual(ran(`pwsh -Command "Get-Content '${KIT}\\\\pdf\\\\SKILL.md' -TotalCount 90; Get-Content '/a/guide-plugin/skills/team-work/SKILL.md'"`), ['faber:pdf', 'faber-guide:team-work']);
  assert.deepEqual(ran(`$k='${KIT}'; $g='/a/guide-plugin/skills'; cat "$k/ponytail/SKILL.md" "$g/fix-a-bug/SKILL.md"`), ['faber:ponytail', 'faber-guide:fix-a-bug']);
  assert.deepEqual(ran(`foreach ($n in 'pdf','docx') { Get-Content "${KIT}\\\\$n\\\\SKILL.md" }`), ['faber:pdf', 'faber:docx']);
  assert.deepEqual(ran('cat /x/.agents/skills/pdf/SKILL.md; grep x /x/.agents/skills/docx/SKILL.md'), ['pdf'], 'a search beside it hides nothing');
  assert.deepEqual(skillsOpened({ name: 'mcp__node__js', input: { code: "const dir='C:/d/guide-plugin/skills'; read([dir+'/frontend-proof/SKILL.md'].map((p)=>fs.readFile(p)))" }, ok: true }), ['faber-guide:frontend-proof']);
});

test('several skills read in one loop are all named', () => {
  const both = ['faber:pdf', 'faber:docx'];
  assert.deepEqual(ran(`'pdf','docx' | ForEach-Object { Get-Content "${KIT}\\\\$_\\\\SKILL.md" }`), both);
  assert.deepEqual(ran('for n in pdf docx; do cat "/a/tools/plugin/skills/$n/SKILL.md"; done'), both);
  assert.deepEqual(ran(`$k='${KIT}'; $g='/a/guide-plugin/skills'; foreach ($p in @("$g\\\\fix-a-bug","$k\\\\pdf")) { Get-Content "$p\\\\SKILL.md" | Select-Object -First 9 }`), ['faber-guide:fix-a-bug', 'faber:pdf']);
  assert.deepEqual(ran(`$k='${KIT}'; foreach ($f in @("$k/pdf/SKILL.md","$k/docx/SKILL.md")) { Get-Content $f }`), both);
  const guides = ['faber-guide:frontend-craft', 'faber-guide:frontend-proof'];
  assert.deepEqual(ran('cat /a/guide-plugin/skills/frontend-{craft,proof}/SKILL.md'), guides);
  assert.deepEqual(ran('foreach ($n in \'craft\',\'proof\') { gc "/a/guide-plugin/skills/frontend-$n/SKILL.md" }'), guides);
  assert.deepEqual(ran('cat "/a/tools/plugin/skills/$name/SKILL.md"'), [], 'a name nobody can tell is not shown');
});

test('working on a skill, looking for one or failing to open it is no use of it', () => {
  for (const command of ['cat notes > /x/.agents/skills/pdf/SKILL.md', 'cat /x/.agents/skills/pdf/SKILL.md.bak', 'rg "name" /x/.claude/skills/pdf/SKILL.md', 'cat src/projects/guide/skills/fix-a-bug/SKILL.md', "cat > /x/.claude/skills/a/SKILL.md <<'E'\nhi\nE", 'git diff .claude/skills/pdf/SKILL.md | head']) assert.deepEqual(ran(command), [], command);
  assert.deepEqual(skillsOpened({ name: 'Write', input: { file_path: '/x/.claude/skills/a/SKILL.md', content: 'x' }, ok: true }), []);
  const read = { name: 'Read', input: { file_path: '/x/.claude/skills/mine/SKILL.md' } };
  assert.deepEqual([skillsOpened(read), skillsOpened({ ...read, ok: false }), skillsOpened({ ...read, ok: true, declined: true }), skillsNamed(read)], [[], [], [], ['mine']]);
  for (const input of [undefined, null, '', {}, { skill: 3 }]) assert.deepEqual(skillsOpened({ name: 'Skill', input, ok: true }), []);
});

test('the names of the guides are the folders Faber ships', () => {
  assert.deepEqual([...GUIDES].filter((id) => id !== 'guide').sort(), readdirSync(new URL('../../../src/projects/guide/skills', import.meta.url)).sort());
});

test('a command that opened two skills counts for each, with the same reason, and not as a command', () => {
  const text = 'I read how Faber fixes a bug.';
  const message = { id: 'm', role: 'assistant', text, at: 0, tools: [{ id: 't', name: 'commandExecution', input: 'cat /a/guide-plugin/skills/fix-a-bug/SKILL.md /a/tools/plugin/skills/ponytail/SKILL.md', ok: true, at: text.length }] } as Message;
  assert.deepEqual(toolsUsed([message]), [['Skill', 'faber:ponytail', 1, 0, [text]], ['Skill', 'faber-guide:fix-a-bug', 1, 0, [text]]]);
});
