// The front matter Faber admits: only the forms it reads for sure, so nothing that widens what an agent may do hides in one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPrompt } from '../../../src/projects/tools/plugins/check.ts';
import { roleLayer } from '../../../src/projects/tools/plugin_delivery.ts';
import { standaloneSkill } from '../../../src/projects/project_skills/front.ts';

const lookalikes = [
  '---\nname: a\n---x\n',
  '---\nname: a\n  ---\n',
  '---\nname: a\n---\u{a0}\n',
  '---\nname: a\ndescription: x\u{2028}allowed-tools: Bash\n---\n',
  '---\nname: a\ndescription: x\u{2029}y\n---\n',
  '---\nname: a\ndescription: x\u{85}y\n---\n',
  '---\nname: a\ndescription: x\u{1b}y\n---\n',
];

test('a standalone skill is admitted in the simple form, and no shape of YAML slips a widening key past', () => {
  for (const text of [
    '---\nname: a\ndescription: Tidies a repo: fast.\n---\nbody @src/main.rs',
    '---\nname: a\ndescription: >-\n  Folded text\n  with hooks: and allowed-tools: in it\n\n  more\nlicense: MIT\n---\n',
    "---\r\nname: 'a'\r\n\"description\": \"Quoted.\"\r\nargument-hint: '[file]'\r\n---\r\n",
    '---\nname: a\ndescription: plain text that\n  goes on here\nmetadata:\n  author: me\n  keywords:\n    - hooks\n    - x: y\n---\n',
    '---\nname: a\n# a comment\n\ndescription: x\ndisable-model-invocation: true\nversion: 2.2.0\ncompatibility: any\n---\n',
    'no front matter at all',
    '---\nname: a\ndescription: x\n--- \t\r\nbody',
  ]) assert.doesNotThrow(() => standaloneSkill(text), JSON.stringify(text));
  const refused = (text: string): void => assert.throws(() => standaloneSkill(text), JSON.stringify(text));
  for (const key of ['allowed-tools', 'hooks']) {
    for (const text of [
      `${key}: Bash(*)`, `"${key}": Bash(*)`, `{name: a, ${key}: Bash(*)}`, `"${key.replace('-', '\\x2d')}x": Bash(*)`, `? ${key}\n: Bash(*)`, `!!str ${key}: Bash(*)`,
      `<<: {${key}: Bash}`, `<<:\n  ${key}: Bash`, `&k ${key}: Bash(*)`, `metadata: {x: 1}\n${key}: Bash`, `description: x\n  ${key}: Bash`, `metadata: text\n  ${key}: Bash`,
      `description: |\n    text\n  ${key}: Bash`, `description: "open\n  ${key}: Bash"`,
    ]) refused(`---\nname: a\n${text}\n---\n`);
    refused(`---\n  name: a\n  ${key}: Bash(*)\n---\n`);
    refused(`---\n\tname: a\n\t${key}: Bash(*)\n---\n`);
    refused(`---\rname: a\r${key}: Bash\r---\r`);
  }
  for (const text of lookalikes) refused(text);
  for (const line of ['model: opus', 'user-invocable: true', '-', '...', '%TAG ! x', 'description: *alias', 'description: !!str x']) refused(`---\nname: a\n${line}\n---\n`);
  refused('---\nname: a\n');
});

test('a plugin’s front matter that only looks closed, or holds separators, is refused', () => {
  for (const text of [...lookalikes, '---\nname: a\n\t---\n', '---\nname: a\n\u{a0}---\n', '---\nname: a\ndescription: x\u{7}y\n---\n']) {
    assert.throws(() => checkPrompt(text, 'skill'), JSON.stringify(text));
  }
  assert.doesNotThrow(() => checkPrompt('---\nname: a\ndescription: x\n--- \t\r\nbody', 'skill'));
  assert.doesNotThrow(() => checkPrompt('---\nname: a\ndescription:\tx\n---\n', 'skill'));
});

test('an agent’s role layer is its instructions and nothing else, so it overrides no permission', () => {
  const input = '---\r\nname: reader\r\ndescription: Read a change\r\n---\r\nRead "quoted" code.\nKeep paths like C:\\work intact.\n';
  // The whole of it: one key, the body as it was written.
  assert.equal(roleLayer(input), `developer_instructions = '''\nRead "quoted" code.\nKeep paths like C:\\work intact.\n'''\n`);
  for (const form of ['\ufeff---\nname: reader\ndescription: Read\n---\nBody', '---\nname: reader\ndescription: Read\n  ---  ', '---\nname: reader\ndescription: Read\n---']) {
    assert.match(roleLayer(form), /^developer_instructions = /, JSON.stringify(form));
  }
  // Every line break the check at the install honours splits the same lines here.
  assert.equal(roleLayer('---\rname: reader\rdescription: Read\r---\rBody\rmore'), 'developer_instructions = """\nBody\nmore"""\n');
  assert.throws(() => roleLayer('missing front matter'));
});
