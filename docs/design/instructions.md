# Instructions for models

What the models the person ticks follow in every conversation (R648). `ui/Instructions.tsx` draws the page, `ui/instructions.ts`
holds the list and the one being written, `src/engine/instructions.ts` keeps them.

- **The page draws its own head**, as Local models does (`.set-page`, 860 px; the editor 900 px): the title with its actions at the
  right, one line under it, rows between hairlines. A row opens the editor wherever it is pressed; its switch stays above that.
- **The list**: the title, the first words, about how many tokens and how many rules; who follows it, by the AI's mark and the
  model's name ("No model yet" in amber when nobody was ticked); its switch, which stops it for every model and keeps who followed
  it. With none written, the page has the two ways to begin and three examples that open the editor filled in.
- **The editor**: *Title*, *Text*, *Rules sent with every message* with its count, and at the right *Who follows it*: every model
  the person can choose, grouped by AI, none ticked for them. A model that no account offers now stays there while it is ticked. Under it,
  about how many tokens it takes and, for a model of this PC, the share of its conversation, in amber past 10%. Save works once
  something changed. A file fills the text without saving; "Bring the old one back" undoes it.
- **Nothing written is lost**: the draft outlives another section and a closed Settings, a refusal leaves it as it was, and the way back
  asks to save or discard first. Deleting takes a second click.
- **On the page of a local model and in the model menu** every instruction has a switch for that model alone. Switching on one that was
  off for everybody turns it on again. The menu shows them only when there are some, under the effort.
- **What the AI gets** (`src/core/model_instructions.ts`): the texts and rules in the system prompt, as the person's standing
  instructions; the current message wins over them and they never change what the AI may do. The CLI keeps the system prompt through a
  summary, so nothing has to be said again; the rules also go after every message, except a command of the CLI. A conversation that was
  already going hears of a change with its next message. Helpers and Faber's own jobs do not get them.
- Limits: 20 instructions, 20,000 characters of text, 600 of rules, 60 of title. A file is read as text only, up to 128 KB.
