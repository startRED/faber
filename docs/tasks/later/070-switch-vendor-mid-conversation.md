# Switch vendor in the middle of a conversation

Owner said yes. From the T3 Code study (`02-agent-progress.md`, handover). Already built: the person changes the model or
vendor on the next message of a conversation and Faber hands the new vendor everything said so far, tool results and files
included (`src/engine/turns/history.ts`, `src/engine/turns.ts`).

Missing: the screen says that the other vendor starts with that handover. Today only a move made for a spent quota says so
(`reason.moved.*`). Words in every language; what's-new entry.
