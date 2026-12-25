// One realistic slip on top of each change: the proof has to fail on it.
import changes from './changes.mjs';
const faults = [
  [['ui/locales/en.ts', 'Faber no longer has this project.', 'Faber no longer has {nme}.']],
  [['src/engine/app.ts', "'keepAwake', 'confirmClose', ", "'confirmClose', "]],
  [['src/drivers/claude/reader.ts', "typeof name === 'string')", "typeof name !== 'string')"]],
  [['src/engine/storage.ts', "      storage_move_pending: async () => (await moveStatus(s.dataDir, await choiceOf(s), moves())).pending,\n", '']],
  [['src/engine/turns.ts', "const goesOn = wake.why === 'wake.updated' || wake.why === 'wake.resumed' || wake.why === 'wake.compacted';", "const goesOn = wake.why === 'wake.compacted';"]],
  [['ui/CommitBox.tsx', 'onClick={() => void save()}', 'onClick={() => {}}']],
  [['src/shared/codec/model.ts', '  titledByFaber: some(bool),\n', '']],
  [['src/store/permissions/places.ts', "'auth.json', '.git-credentials', '.npmrc', 'hosts.yml', '.netrc'];", "'auth.json', '.git-credentials', 'hosts.yml', '.netrc'];"]],
  [['src/store/project_rules.ts', 'node deno cargo go python', 'node deno go python']],
  [['src/cli/args.ts', 'archived all wait help', 'archived all help']],
];
export default changes.map((change, at) => ({ ...change, fault: faults[at] }));
