# What Faber learned

The line and the card under a project reply, the button that asks for a lesson, and the list in Memory (R607). What is
kept, asked or refused, and why, is in [product/learning.md](../product/learning.md). The reader is almost always
someone who does not program: every sentence here is one they can act on without knowing what a command is.

## Under the reply

- **The line.** What Faber kept by itself sits under the reply's closing box (`ui/Lesson.tsx`): one quiet line in the
  small size and the second ink, "Faber learned: " and the sentence, then one Undo button. The sentence is the one the
  proposing model wrote for the person, in the person's language. Under it, closed, "What the AI reads" opens the
  moment and the steps as written, so what was kept is never only a sentence. After Undo the line stays and says
  "Undone. Faber will not keep this.", with no button and nothing to open. It is a status for screen readers.
- **The card.** What needs the person is a card on the same hairline as the closing box: the question "Should Faber do
  it this way from now on in this project?" in the second ink, the sentence in the semibold weight, one example taken
  from this task ("From this task: …"), then "What the AI reads" with the moment and the steps as written, in the small
  size, and two buttons, "Yes, from now on" the primary one and "No thanks". The yes is to those steps: they are on the
  card, before the buttons. It is a group with its own accessible name. Nothing on it is a setting. Yes turns the card
  into the line; No thanks removes it, and the same lesson is not asked again. A refusal is one sentence in the card.
- **The button.** A project's newest finished reply with no lesson has "Do it this way next time" in its actions row,
  in the style of "Look around" ([answer-line.md](answer-line.md)): only when the row has no other text button, and
  always in the reply's right-click menu. While Faber asks, it reads "Writing it down…" and is disabled. What comes of
  it is the line, the card, or one quiet line: nothing new to keep, Faber already knows it, why Faber did not keep it
  ("a lesson cannot carry a link"), or that the question could not be asked and why.
- Line, card and button wrap inside a 720 px window in every language; the longest is German. Nothing animates. A
  Chat reply has none of them.

## In Memory

Above the files, the Memory fold lists what Faber learned in this project (`ui/ProjectLessons.tsx`), in the rows the
files use ([projects.md](projects.md#memory)).

- A row leads with one word of state ("In use", "Waiting for your yes", "Off"), then the evidence as a sentence ("Faber
  saw `npm test` fail, then pass", "Faber found `docs/x.md` in the project", "You said yes") and, once used, in how
  many tasks. A lesson that waits shows no evidence: nothing was checked and nobody said yes. Under it come the sentence the person reads and, labelled "What the AI reads", the moment it applies and
  its steps as written.
- A lesson waiting for a yes has the card's two buttons. One in use has Turn off, one off has Turn on. Every row has
  Edit (three fields: the sentence, when it applies, one step per line) and Remove, which asks once more and cannot be
  confirmed by a double click or a held key (500 ms and the key released, as Delete in Memory). After an action focus
  stays on that lesson's row, or on the list's title when the lesson left; an edit open on another row stays open. An edit makes the evidence "You said yes": what a machine
  checked was the old words.
- A lesson Faber turned off after two failed jobs in a row says so. At the limit of 24, the least used one says it can
  be removed.
- A lesson in use is also one of the project's skills, so it shows in the Skills list right under, by its folder's name
  (`learned-<topic>`, [project-skills.md](project-skills.md)). Turn off and Remove there turn the topic's lessons off
  here, and the row leaves the Skills list with the folder Faber wrote. Turn on there is refused for a lesson's skill,
  with a sentence that sends the person to this list: what the AIs get for a lesson is the text shown here, never what
  someone left in the folder.
- When the folder is not the one Faber wrote (changed outside Faber, or someone else's skill has that name), the lesson's row
  says the AIs are not getting it, names the skill and says what to do: remove it under Skills, then turn the lesson on
  again; or, when it is not on that list, turn the lesson off and on. The row never says to turn a skill on. The
  Skills list is read by its own actions, not by this list's.
- The list is read when Memory opens and after each change; nothing polls. An empty list says "Nothing yet."; a list
  that cannot be read, a damaged record included, says so in its own sentence and never looks empty.
- Checks: `tests/ui/lesson.check.ts` (the line, the card, the button and the list, at 720 px in the five languages).
