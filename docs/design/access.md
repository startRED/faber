# Access for each conversation

Board F08, decision R617. The shared modes and their rules are in [permissions.md](permissions.md); the composer
around the chip is in [composer.md](composer.md).

## The chip

While the person has pressed Always allow here, a count sits beside the chip and opens the list, each with Take back
(`forget_grant`): the next request for that tool asks again.

The access chip sits beside the model chip with the level's icon and name, and is this conversation's own access (board
F08, R617). Ctrl Shift A opens it, as Ctrl M opens the model menu. It uses Settings' `PickMenu`: each level shows its name and
plain line while choosing; the bounded, scrollable list opens beside the box and wraps long translations. The four levels,
strictest first: Read and plan only (Plan), Ask for everything (Ask), Edits on its own (Auto, the CLI's own reviewer;
where a CLI lacks it the reply says which mode ran, and with Antigravity the chip's tooltip says it runs only Ask for
everything and Full access) and Full access. Accept edits is no longer offered; a conversation or default that stored it
shows "Edits files, asks about some commands" as a fifth row while it is the choice and keeps running Accept edits.
Settings, a project's own access, the plan card, the first run and what a reply was sent use these same names, from
`access.level.*`, and every picker the same list (`accessChoices`; the plan card leaves out Read and plan only).
The menu has a title ("Access for this conversation") over a divider, starts at the chip's left edge (kept inside the
composer), and ends with "Default for new conversations: <level>" and a "Change default" button that opens the Access page
of Settings, where the default is chosen. The current level is selected; arrows move, Enter or Space chooses, Escape
dismisses without changing it and returns focus to the chip. Turning on Full access asks once, over the composer: it says it
is for this conversation only and names the level new conversations keep; "Keep it as it was" has the focus and Escape
answers it. Making Full access the default asks the same in a notice. A stricter level with this conversation's reply at
work asks before it stops that reply ("Stop and apply"); other conversations are not touched. In a new conversation the pick
is kept by the screen and sent with the first message, so its first turn already runs at that level.

## The engine

Access is per conversation (board F08, R617). The composer's chip is this conversation's own level, stored in its record as
`access` (absent: it runs the default). `Settings.permissions` is the default for new conversations and for every
conversation without its own level; its stored value is kept as is, so Full access stays the default for people who never
changed it (R121). The four levels map to the existing modes, with no new policy: Read and plan only is Plan, Ask for
everything is Ask, Edits on its own is Auto (the CLI's own reviewer, with the fallback below) and Full access is `dontAsk`.
Accept edits is no longer offered, and a stored one, global or per conversation, keeps running Accept edits until changed.
Every reader of the mode reads the conversation's effective level (`Core::access`): the launch of each CLI and its reuse,
the Codex server key, plan mode and plan cards, research, the done gate, Auto's Antigravity choice for a known conversation
and the host's reach (R587). Raising a level stays the person's: `set_access` has person reach, and `send` may carry the
level a new conversation starts with only from the screen (`src/host/reach.ts`). An agent's new conversation carries its own
conversation's level whenever that conversation has one, and a branch keeps the source's level, never its grants. A
conversation made stricter makes the loaded conversations it started that are now looser as strict, which stops their turns.
An agent never sends work to, resumes or drives through a host command a conversation with more access than its own
(`notLooser`, `src/engine/siblings/rules.ts`).
Turning on Full access, for a conversation or as the default, asks once and says which it applies to. Plan approval sets
the approved level on the conversation, and research moves only its conversation to Plan, in the same write as its message.
The composer shows the pending choice while it saves and restores the saved choice if the engine refuses it; the plan
approval card still offers only the modes allowed there.
Plan approved at the default on a conversation that followed the default before Plan (research's or the person's) lets
it follow the default again (`access.wasDefault`). Auto's vendors and its router's cached guesses follow the default, so the
turn's own level (its conversation's, or research's Plan) moves a pick off Antigravity when Antigravity lacks that level;
with Antigravity the only AI, the turn refuses with `error.access.noAi`. Work out of quota moves to
Antigravity by the conversation's own level alone (`may_run`). Every level of its own is created with its own
grants token, so an unreadable settings file, which comes back with a fresh token, voids only the grants of the
conversations that follow the default.
