// Antigravity: one `agy acp` process per conversation, spoken to in JSON-RPC over stdio (docs/dev/antigravity-cli.md).
//
// - `agy/messages.ts`: what is written. `agy/reader.ts`, `steps.ts`, `questions.ts`: what is read, as events of the engine.
// - `agy/driver.ts`: the conversation as a state machine, with no process, timer or file of its own.
// - `agy/bridge.ts`, `calls.ts`, `stdio.ts`: Faber's own tools, which agy reaches through a tool server of its own.
// - `agy/paths.ts`, `skips.ts`, `first_turn.ts`: where a request points, the skills to skip, the first words of a process.
// - `agy/session.ts`: the folders, the process, the queue and the clock around it.
export { BRIDGE_CLOSED } from './agy/driver.ts';
export { type AgyWords, firstTurnText } from './agy/first_turn.ts';
export { RETIRED, successor } from './agy/messages.ts';
export { AcpReader } from './agy/reader.ts';
export { type AgyOptions, PROTECTED_FOLDER_LIMIT, type Spawner, startAntigravity } from './agy/session.ts';
export { stdioMode, type StdioWorld } from './agy/stdio.ts';
