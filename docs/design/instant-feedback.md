# Immediate feedback

| From Send to the first words | Before | Now |
| --- | --- | --- |
| Validate the request, save attachments and admit the turn | The composer cleared while the screen waited for the command or a message event. | The outgoing message and “Sending message…” appear in the current view. Refusal removes this copy, restores the draft and reports the error. |
| Choose the model | The reply's routing reason already showed the chooser once the reply reached the screen, alongside a generic thinking line. | The real routing reason shows one progress line. Manual and immediate Auto picks skip it. |
| Prepare the project and open or resume the native session | The reply sometimes showed generic thinking or only its header. | Launch publishes the opening state on the reply. |
| Hand the turn to the running tool | Generic thinking waited for words, thinking or work steps. | The driver's start or a ready session moves the line to “Thinking…”. Visible work replaces it. |
| Queue behind an active turn | The queued row appeared only after its save and event. | The outgoing copy appears during admission. The saved queue shows that the message waits for the current reply, and the handoff has its existing label. |
| First words or work | Normal streamed reply or work log. | The same stream takes over from the progress line. |

The waiting states follow the command and its events, without a timer. The engine's new message or queue id replaces
the preview even if the words change. A pending send only locks its own composer. Refusal returns the draft to that
composer after navigation too, except for a temporary conversation already left. Each queued row announces its own badge once
and can hand off a message as soon as the running turn can accept it.

An opening conversation uses the destination frame while its snapshot arrives. Settings and access changes say they are saving, Catalog actions signal work and
Continue shows that it is resuming. Model selection is local and already changes immediately. Stop says
“Stopping…” and stays disabled until the reply it stopped is over, not only until the engine answers (the CLI ends the turn
seconds later); a refusal, a new reply or a conversation that is gone brings the plain Stop back. These acknowledgements require no motion.
