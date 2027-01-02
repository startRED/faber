# Conversations

A conversation is one record with one owner. Everything the person sends, in Chat or in a project, becomes a turn: the message waits in the queue, an AI answers it, and the end of the turn decides what happens next. The order of that end is in [the engine's guide](../../src/README.md#the-end-of-a-turn); change it there first.

## Code

- `src/engine/conversations.ts`: the records in memory and who may change each field. Loading, rows, titles and attachments are in `src/engine/conversations/`.
- `src/engine/turns.ts`: what is sent, the queue, the reply while it streams and its end. The rules of the queue are in `src/engine/turns/queue.ts`, the words told to the AI in `src/engine/turns/history.ts`.
- `src/engine/branch.ts`, `src/engine/versions.ts`, `src/engine/native_fork.ts`: edit a message or go on from an earlier point, in a new conversation.
- `src/engine/compact.ts`: the summary that makes room in a long conversation.
- `src/engine/clarify.ts`: one cheap read of a vague first request, before the agent starts.
- `src/engine/aside.ts`, `ui/QuickQuestion.tsx`: a question on the side, answered by a read-only copy.
- `src/engine/archive.ts`, `src/engine/auto_archive.ts`: putting a conversation away, by hand or once its work is done.
- `src/engine/library.ts`, `src/store/search.ts`, `src/store/history.ts`: search, results, export and older pages of finished conversations.
- `src/engine/groups.ts`, `src/engine/move_chat.ts`, `ui/ChatGroup.tsx`: folders of chats, and a chat that becomes project work.
- `src/core/conversation_state.ts`: where a stored conversation stands, for the list, the command line and the agents.
- `src/store/conversations.ts`, `src/store/records.ts`: how one conversation lies on disk. An older Faber must still open it.

## Depends on

- [drivers](drivers.md): the process that answers. A turn never knows which AI it is.
- [keep-going](keep-going.md): reads the end of every turn and may send the next one.
- [answers](answers.md): draws the reply this part writes.
- screen: the message box sends, and the sidebar lists the rows.

## Pages

| Page | Read it when |
| :-- | :-- |
| [branch](../../docs/design/branch.md) | "New conversation from here" and the arrows between the versions of a message |
| [queue](../../docs/design/queue.md) | Queued messages, in-place editing, keyboard controls and drafts when a message leaves the queue |
| [chat-groups](../../docs/design/chat-groups.md) | Chat groups, shared instructions and knowledge files |
| [chat-workspace](../../docs/design/chat-workspace.md) | Private Chat files, Windows startup recovery, what a refused start tells the person, and ownership of selected folders |
| [search](../../docs/design/search.md) | Sidebar message search, the command box (Ctrl+K) and find in a conversation (Ctrl+F) |
| [cli-conversations](../../docs/product/cli-conversations.md) | Conversation states, numbered messages and their tool steps |

## Checks

`tests/node/engine/turns.test.ts`, `tests/node/engine/conversations.test.ts`, `tests/ui/unsent.check.ts`, `tests/screen/scenarios/conversation.ts`

## Decisions in force

Search [the decisions](../../docs/decisions.md) for the number before you go against one.

- R494: results and cost derived from stored messages.
- R574: ask one question before risky first request.
- R615: AI keeps the whole request through long runs.
