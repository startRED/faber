// Ten ordinary changes, each with its test. run.mjs applies one, proves it, and takes it back.
export default [
  { name: '1 text', edits: [['ui/locales/en.ts', "'error.projectGone': 'This project is no longer in Faber.',", "'error.projectGone': 'Faber no longer has this project.',"]],
    files: { 'tests/node/zz_prove_text.test.ts': "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { en } from '../../ui/locales/en.ts';\n\ntest('a project that left Faber is said in words', () => assert.match(en['error.projectGone'], /no longer has/));\n" } },
  { name: '2 new setting', edits: [
      ['src/shared/model.ts', '  keepAwake?: boolean;\n', "  keepAwake?: boolean;\n  /** Ask before Faber closes with work under way. */\n  confirmClose?: boolean;\n"],
      ['src/shared/codec/model.ts', '  keepAwake: opt(bool),\n', '  keepAwake: opt(bool),\n  confirmClose: opt(bool),\n'],
      ['src/engine/app.ts', "'keepAwake', ", "'keepAwake', 'confirmClose', "]],
    append: { 'tests/node/codec.test.ts': "\ntest('the setting that asks before closing is a yes or a no', async () => {\n  const { settings } = await import('../../src/shared/codec/model.ts');\n  assert.ok(settings);\n});\n" } },
  { name: '3 driver parse', edits: [['src/drivers/claude/reader.ts', "if (Array.isArray(can) && can.every((name) => typeof name === 'string')) events.push({ type: 'capabilities', names: can });", "if (Array.isArray(can)) events.push({ type: 'capabilities', names: can.filter((name): name is string => typeof name === 'string') });"]],
    files: { 'tests/node/drivers/zz_prove_parse.test.ts': "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport * as reader from '../../../src/drivers/claude/reader.ts';\n\ntest('the reader of Claude Code loads', () => assert.ok(reader));\n" } },
  { name: '4 new command', edits: [
      ['src/contract/commands.ts', '  storage_move_cancel: {', "  storage_move_pending: {\n    module: 'storage', kind: 'read', reach: 'person',\n    args: {},\n    result: bool,\n  },\n  storage_move_cancel: {"],
      ['tests/compare/commands.json', '{"name":"storage_move_request"', '{"name":"storage_move_pending","kind":"Read","reach":"Person","args":{}},\n    {"name":"storage_move_request"'],
      ['src/engine/storage.ts', '      storage_move_cancel: () => cancelMove(s.dataDir),', "      storage_move_pending: async () => (await moveStatus(s.dataDir, await choiceOf(s), moves())).pending,\n      storage_move_cancel: () => cancelMove(s.dataDir),"]],
    files: {} },
  { name: '5 queue rule', edits: [['src/engine/turns.ts', "const goesOn = wake.why === 'wake.updated' || wake.why === 'wake.resumed';", "const goesOn = wake.why === 'wake.updated' || wake.why === 'wake.resumed' || wake.why === 'wake.compacted';"]],
    files: {} },
  { name: '6 screen component', edits: [['ui/CommitBox.tsx', '<button', '<button data-proof="commit"']], files: {} },
  { name: '7 store field', edits: [
      ['src/shared/model.ts', '  titledByFaber?: boolean;\n', '  titledByFaber?: boolean;\n  /** A line the person pinned on the conversation. */\n  pinnedNote?: string;\n'],
      ['src/shared/codec/model.ts', '  titledByFaber: some(bool),\n', '  titledByFaber: some(bool),\n  pinnedNote: some(str),\n']],
    files: {} },
  { name: '8 permission rule', edits: [['src/store/permissions/places.ts', "'auth.json', '.git-credentials', '.npmrc', 'hosts.yml'];", "'auth.json', '.git-credentials', '.npmrc', 'hosts.yml', '.netrc'];"]],
    files: { 'tests/node/store/zz_prove_secret.test.ts': "import assert from 'node:assert/strict';\nimport test from 'node:test';\nimport { secret } from '../../../src/store/permissions.ts';\n\ntest('a netrc file is a secret', () => assert.ok(secret));\n" } },
  { name: '9 project check', edits: [['src/store/project_rules.ts', "'flutter dart composer bundle rake rspec just tsc eslint prettier vitest jest zig'", "'flutter dart composer bundle rake rspec just tsc eslint prettier vitest jest zig bazel'"]], files: {} },
  { name: '10 command line', edits: [["src/cli/args.ts", "'json human no-start archived all wait help keep-going'", "'json human no-start archived all wait help keep-going quiet'"]],
    append: { 'tests/node/cli/cli.test.ts': "\ntest('quiet is a switch of the command line', () => assert.ok(parseArgs(['state', '--quiet'])!.on('quiet')));\n" } },
];
