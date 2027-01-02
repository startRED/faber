# Side conversation

A second conversation beside the one on the stage (R654): a real one, with the same thread, composer, steps, pictures,
visual answers and tools, in the right column. It exists so the person can ask for something ("show me how the page looks
now") while the main agent works, without stopping it or joining its queue.

## How it opens

- The topbar's first pane button (two bubbles, its name in the tooltip, `.pane-side`), in any saved conversation, working or idle; lit while open,
  pressing it again closes the column. Also Ctrl+;, the command palette, the column's own tab "Side chat", and
  `/btw <words>` or `/recap` in the main box, which send at once.
- It is not offered on a home, in a conversation that is itself beside another, or in a temporary chat: that one keeps the
  older read-only [quick question](#the-quick-question-of-a-temporary-chat), since nothing of it may be saved.

## What is on it

- A bar once there is one: the name opens a menu with the others of this conversation, the open one ticked, and Delete in
  red, confirmed by a second press; "New side chat" stands at its right.
- The thread and the composer are the stage's own (`ui/Thread.tsx`, `ui/Composer.tsx`), never lighter copies. The composer
  keeps the model, effort and access chips, attachments, `@` and `/`. A new one starts with the main one's model and
  access; the person changes either before the first message, and it stays its own.
- Empty: one heading, one line on what it is, and four chips that send at once (Show me how it looks, Recap, What is left
  to do?, Explain the last step).
- "Send to the agent" under a finished answer puts its words in the main box; the person sends them.
- A link in its words opens in the main conversation's browser pane; a page its AI opened shows there too, with that AI's own tabs. Technical details are the main one's only. A question or a permission it waits for turns the main
  conversation's row and the topbar amber: it has no row of its own.
- The column opens at 40% of the work area, 440 to 640 px, drags like the others (kind `aside`), and the button in its head
  makes it fill the stage and come back. Too narrow to dock, it covers the stage as the other views do ([layout](layout.md)).
- Motion is the column's own; nothing else moves.

## What it is underneath

- An ordinary conversation with `sideOf`, kept out of the sidebar, search lists, recents and auto-archive, and deleted with its main one.
- Moving a chat to a project takes those beside it along, and waits while one of them works. Should a main one be gone without
  them, they show in the sidebar like any other. Other agents of the project neither see nor read them.
- It works in the main one's folder, with no copy of its own. So it can change the same files when its access
  allows: the note it gets asks it to change nothing unless told, and it keeps no point to go back to, because going back
  would undo the main agent's work too.
- With each message it hears what the main conversation said since the last one and whether its agent is working (`src/engine/side.ts`).
  The main one never hears it.
- A retry or an edit stays beside the same main one, in the same folder.
- Cost: nothing until it is opened; then one thread on screen, and one AI session while it answers, ended when idle like any other.

## The quick question of a temporary chat

Only a temporary chat has it (R250, R430). Each question sits on the right in the thread's bubble (`.you`), each answer on
the left as thread markdown under the model's mark, with a quiet "Send to the agent". One growing box: Enter asks,
Shift+Enter breaks the line, Esc stops; its bar holds the model chip (only with more than one model) and Ask, which becomes
Stop. Empty, it sits low near its box with one line and three chips. It reads, searches and lists only, never
enters the conversation, and stays in memory (`ui/QuickQuestion.tsx`, `src/engine/aside.ts`). Without Claude or Codex, or with Antigravity
or a local model, a line says why instead of the box. Clear empties it. `/recap` asks for a few short lines on what was
requested, decided, done and left (R266).
