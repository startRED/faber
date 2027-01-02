# Message box

Where the person writes: files, commands, voice, earlier messages and drafts that survive a close. Chat and Projects share it.

## Code

- `ui/Composer.tsx`, `ui/composer-size.ts`: the box and its controls.
- `ui/draft.ts`, `ui/unsent.ts`: words and files not sent yet, kept in the window's own storage.
- `ui/attachments.ts`, `src/projects/mention.ts`: attached files, and `@` with the files of the project.
- `ui/Voice.tsx`, `ui/dictation.ts`, `ui/capture.ts`, `src/engine/dictation.ts`: voice, understood on this PC.
- `ui/VoiceSettings.tsx`: the page of Settings that picks its model and microphone.
- `src/store/prompt_history.ts`: earlier messages, on the Up key.

## Depends on

- [conversations](conversations.md): takes what is sent; the queue shows above the box.
- [auto](auto.md): the model chip. permissions: the access chip.
- desktop: only Faber's own screen may use the microphone.

## Pages

| Page | Read it when |
| :-- | :-- |
| [composer](../../docs/design/composer.md) | The shared message box: file mentions, commands, earlier messages and their search |
| [voice](../../docs/design/voice.md) | Voice input in the message box: capture, local speech model, command contract, worker protocol, settings |

## Checks

`tests/ui/composer.check.ts`, `tests/ui/voice.check.ts`, `tests/ui/slash.check.ts`, `tests/ui/mention.check.ts`, `tests/screen/scenarios/drafts.ts`
