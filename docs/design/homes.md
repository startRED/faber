# Home screens

## Chat

Curioso and one fixed heading, "What shall we build today?", welcome everyone alike (board 2-04: the saved name is no longer in it; the AI still gets it). The window has no bar inside the stage here, and no light beam or hole: the home is the heading, the composer and the list. The heading sits where the board's block (heading, composer and five rows) is centered in the stage and stays there however many rows come under the composer. The list, "Recent project conversations", shows up to five project conversations, the ones waiting for the person first and the rest by recency. Each row is a state mark, the title and under it the project, how long ago and the state in lower-case words ("needs you" in amber, "running", "done"; a finished one has a quiet check). The list keeps its heading and "Open Projects" (which switches areas) even with no rows, so the way to the projects never depends on a conversation. There are no suggestion chips: a first home shows no list, and the first-run receipt ("Tudo pronto": the profile, model, access, copy per task and the other-windows switch) sits under the composer (board 1-03).

With no AI connected, the existing connection screen and its Connect action take over; the composer cannot send.

## Projects

The title names the project, with no mascot beside it, and no light beam or hole (board 2-05). Under it the current task is a card: the one waiting for the person, else the latest. It shows the task's title, where it stands ("Needs your review", "Running now", "Ready to review"), its branch when it works in a separate copy, and one button: "Review the task's changes" opens the conversation on its Changes (or "Open conversation" when it has no copy). When the task's own dev server runs, a second row says so and opens the preview. Then comes New conversation, the name the sidebar gives the same page, with the composer and one line about separate copies, and Original project: the real folder over one line about it, opened with the existing folder action. The two lines promise a separate copy, and a folder kept as it is until a task's changes are brought in, only when the mode is on and the folder is in a Git repository with a commit (the engine says so in the project's `repository`); elsewhere both say that the AI works in the folder itself. The column is up to 780 px wide and centered. Everything else the page used to show (the other recent conversations, results, goals, memory and terminal sessions) sits under "More", a fold that loads nothing until it is opened. The homes keep the scrollbar's room on both sides, so opening it moves nothing sideways.

With no project open, "Open a project" is the same centered column, up to 780 px: the drawing on its ledge, the title, one line, Add project folder, the recent folders and at most three conversations to pick up, all as wide as the column.

## The Projects home

- With no project open, the stage offers one action, "Add project folder", then the recent folders and what to pick up.
- New conversation and Ctrl+N always lead somewhere: to a new conversation in the project worked in last (a folder that is
  gone is left out), or to the folder picker when there is no project. Nothing else on this page opens a project or a
  folder window by itself: watching the tutorial again from Settings comes back here.
- A folder Faber cannot use says why in a notice at the top right, where every refused click of the app is said
  (`ui/refused.ts`): it stays until dismissed, another click of this kind, the next message or another page. Notices stack,
  so none hides another, they sit over the picture viewer, and the room beside them still takes clicks. Only a message that
  did not go out, or a conversation that did not open, is said in the thread.
