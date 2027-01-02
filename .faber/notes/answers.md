# Answers

The open conversation: the reply while it is written, the log of the work above it, the line under it, and what it shows besides words.

## Code

- `ui/Thread.tsx`, `ui/timeline.ts`, `ui/Thumbs.tsx`, `ui/Floating.tsx`: the thread, its messages and its reading position.
- `ui/worklog.ts`, `ui/livework.ts`, `ui/Parts.tsx`, `ui/FaberAct.tsx`: the steps of the work, what a tool returned and what Faber did by itself.
- `ui/markdown.tsx`, `ui/fileref.ts`, `ui/ReplyWebMedia.tsx`: text, links to files, and HTML in a reply.
- `ui/VisualAnswer.tsx`, `ui/VisualPiece.tsx`, `src/core/pieces.ts`, `src/projects/visual.ts`: pages, drawings and the small native pieces.
- `ui/ShowView.tsx`, `src/engine/turns/views.ts`, `src/drivers/show_view.ts`: the views an AI draws in its reply.
- `ui/McpApp.tsx`, `src/engine/mcp_apps.ts`: the small app of a tool server, in its isolated frame.
- `ui/Media.tsx`, `ui/Viewer.tsx`, `src/engine/media.ts`, `src/engine/parts.ts`, `src/engine/make_picture.ts`: pictures, sound and film.
- `ui/Results.tsx`, `ui/foot.ts`, `src/core/results.ts`: the line under the answer.
- `ui/Sent.tsx`, `src/engine/sent.ts`: what Faber told the AI besides the person's words.
- `src/engine/research.ts`: a research request, its plan and its report.

## Depends on

- [conversations](conversations.md): writes the reply; this part only draws it.
- [checks](checks.md): the plan, the closing box and the verdict stand inside an answer.
- [helpers](helpers.md): a team is drawn in the reply that started it.
- changes: the files an answer changed.

## Careful

- What an AI or a server draws runs in an isolated frame with no network of its own. Never draw it in the screen's own page.

## Pages

| Page | Read it when |
| :-- | :-- |
| [following](../../docs/product/following.md) | Following and watching the agent work, visual answers |
| [conversation](../../docs/design/conversation.md) | An open conversation: the answers and their bar, your messages, the viewer and linked research reports |
| [answer-line](../../docs/design/answer-line.md) | The line under an answer: its buttons, hover bar, the reply's state and why it stopped |
| [work-log](../../docs/design/work-log.md) | The work log above an answer: its steps, folds and Technical details line |
| [reading](../../docs/design/reading.md) | Reading width, selections, durable scroll position and the latest-message control |
| [reply-html](../../docs/design/reply-html.md) | What HTML in a reply may draw, and how a link says where it goes |
| [visual-answers](../../docs/design/visual-answers.md) | Native inline pieces, saved choices, generated HTML/SVG cards and their web-access rules; reply pages, captured file versions, Mermaid, isolation and measured bounds |
| [show-view](../../docs/design/show-view.md) | The views the AI draws in a reply: their tools, where they show, the isolated frame, the three-frame cap |
| [mcp-apps](../../docs/design/mcp-apps.md) | The interactive apps of MCP tool servers in a reply: who is told, what is kept, the frame and its policy, the bridge and what it asks the person |
| [t3code-comparison](../../docs/research/t3code-comparison.md) | Before changing how a conversation shows work, helpers or Faber's own acts: what T3 Code does cleaner, where Faber is ahead, what changed |

## Checks

`tests/ui/thread.check.ts`, `tests/ui/worklog.check.ts`, `tests/ui/visual-answers.check.ts`, `tests/node/engine/turns_reply.test.ts`, `tests/screen/scenarios/reading.ts`

## Decisions in force

Search [the decisions](../../docs/decisions.md) for the number before you go against one.

- R39: replies can include interactive and visual parts.
- R241: show only work, state and needs, no plumbing.
- R348: built-in visual pieces appear inline in reply.
- R561: previews stay in cards until Expand is chosen.
- R579: web media loads only with Live web access.
- R593: Faber's own acts fold into one line.
- R605: concise result-first answers by default.
- R611: models choose presentation; host reports failures separately.
- R613: map and steps show age, stay current.
- R614: AI writes named views Faber draws.
- R634: pages and drawings show without a click.
- R643: draw when a picture is understood faster.
