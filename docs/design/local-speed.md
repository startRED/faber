# How a model on this PC stays quick

What a [local model](local-models.md) must never spend time on, each measured in the person's own conversations on 2026-12-31.

- **Tools nobody asked for.** The model reads the description of every tool before its first answer, and again after each summary. One
  connected server of 129 tools was about 30,000 tokens, a third of its room, and got one call in 2,261. A server the person connected joins
  once their own messages in the conversation name it, as a whole word however it is spaced, and stays from there (`unnamed`,
  `src/engine/mcp_servers.ts`). What Faber itself wrote in their place does not count. The other AIs get them all, as before.
- **A place in line lost.** Claude Code gives up on a request after five minutes without a byte, and after ten when only keep-alives
  come. A request that waits behind another conversation's long answer gets none: it was cut and went to the end of the line, up to nine
  times, until the reply failed. The limit is off for these models alone (`API_FORCE_IDLE_TIMEOUT`, `agentEnvironment` in
  `src/store/local_models.ts`). A model that says nothing for 30 minutes, not even in its log, is still stopped.
- **A conversation read twice.** Basalt holds one conversation at a time: with two at work a message read its whole conversation again,
  43 times in three days, three of every four tokens it read again. Faber gives it a folder beside the model, `faber-conversations`
  (16 GB at most, the oldest leave first), where a conversation waits and comes back from, also after a restart
  (`src/engine/local/saved.ts`). With the same two conversations taking turns: 26 of 46 messages read everything again before, 2 of 122
  after, one of them the first; 2.0 million tokens read before, 0.24 million after. It wrote about 15 GB in that hour.
  `--conversation-cache-disk-mib 0` in the other options turns it off.
  **It holds the words of those conversations.** Removing one of them, or the model, empties it, and so does a week without use; while the
  engine runs it is told to drop them, and the folder goes when it ends. Where the folder cannot be written, or is the person's own by the
  same name, the model runs without it.
