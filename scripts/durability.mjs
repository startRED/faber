/** The tests about what survives a cut or a failing disk: they keep the real flush to disk. */
export const DURABILITY = new Set([
  'tests/node/lib.test.ts', 'tests/node/store/conversations.test.ts', 'tests/node/store/workspace.test.ts',
  'tests/node/store/transcript.test.ts', 'tests/node/store/install.test.ts', 'tests/node/projects/rewind/recovery.test.ts',
  'tests/node/projects/tools_moving.test.ts', 'tests/node/projects/tools_replacement.test.ts', 'tests/node/leaves/move_cut.test.ts',
  'tests/node/engine/resume_cut.test.ts', 'tests/node/native/files.test.ts',
]);
