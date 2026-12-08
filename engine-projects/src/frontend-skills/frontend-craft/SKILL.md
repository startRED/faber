---
name: frontend-craft
description: Use before writing anything a person sees in a browser (page, screen, form, explainer, even one HTML file). Composition, states, accuracy. Not video.
---

# Frontend craft

The deliverable is an interface a person can use. More components or effects do not prove a better result. Preserve the request, the project's identity and its existing design system.

## Start with the task and the existing product

- Identify who uses the screen, their goal, primary action and confirmation. For a small change, infer this from the surrounding flow instead of interviewing.
- Inspect existing routes, controls, tokens, content and libraries before adding anything; extend the closest surface instead of creating a duplicate.
- Distinguish marketing pages (expressive editorial composition) from work apps (reading, input, predictable controls, preserving work) and game HUDs.
- For a new visual identity, interpret real references (never copy code) and pick one coherent direction within the brief; a local repair needs no redesign.
- When a design or art-direction skill applies, follow its workflow for new identities; keep the existing direction for local behavior fixes.

## A new screen with no design system

With no tokens, components or brand to extend, the first layout that comes to mind is the one every generator
produces: a rounded card centered on a soft gradient, a pill button, an emoji or circle icon, every section in an
identical shadowed card. People recognize it at a glance. Before writing markup, decide:

- **Who and where.** Give a placeholder brand a specific plausible name, a tone and one detail of its world (opening
  hours, today's bake). Write copy with a voice, never "Welcome back" alone.
- **A layout with a point of view.** Use a wide screen's width: an editorial side beside the task, an offset column,
  a full-bleed band, a large heading against small text. On a phone collapse to one deliberate column and keep the
  identity (name, mark, one line) above the task.
- **Type does the work.** One contrast from system stacks, such as a serif display (`Georgia, serif`) over a sans
  body. Body text at least 16px on a phone.
- **A palette from the subject.** Two or three related colors and one accent on a flat ground. A gradient needs a
  reason (sky, heat); blurred blobs have none. Prefer hairlines and spacing to shadows, one container level at most.
- **Drawn, not pasted.** A small inline SVG mark in the palette instead of an emoji or a generic icon in a circle.
- **Break one rule on purpose.** Add one deliberate signature detail (a patterned band or typographic accent) so the look never feels like a template.
- **Main moment first.** For prototypes, make the core interaction work first (marking sample data) before secondary screens.
- **Then remove** every card, shadow, badge or line that does not group or explain something.

## Pages that teach

For an explainer, a lesson or a quiz, correct and complete content outranks decoration.

- First list what an expert would expect: each step of the mechanism in order with its proper name, the key number
  or angle, the full set of items (every color, every stage) and a common misconception. Cover them in the stated
  reader's words, giving each technical term once with its plain meaning.
- The diagram is content. Draw every step the text names, with the same numbers, labels beside the parts and a
  caption saying what is simplified. Count listed items against the drawing: seven named colors, seven rays.
- Keep drawing text readable on a phone: a narrow `viewBox` (about 360 to 420 units wide with 14 to 16 unit text),
  never a wide drawing whose labels shrink to 8px. Give the SVG a title and a description.
- Reread as a checker: verify each sentence, number and name against what you know with confidence. Fix what is
  wrong, cut what you cannot support, never trade a true statement for a simpler false one.
- A quiz asks only what the page taught, has one defensible answer per question, explains why after each choice and
  uses native radio inputs or buttons with a live status line.

## Compose before decorating

For illustrated demos, follow `frontend-proof` and Stageshow when installed. Scene limits do not govern real work screens.

- Give the primary action visual priority. Group related controls by proximity and alignment before drawing more
  containers, borders and cards. Let important information have space; do not equate whitespace with empty padding.
- Inspect the first useful viewport at narrow and wide sizes. Make the task and essential context discoverable
  there; an expressive introduction should not bury products, navigation or critical demonstration limitations.
  Judge this against the actual brief, rather than imposing a hero or banning one for every project.
- Choose typography for the content and available assets. Use a restrained scale, readable body line length and
  consistent leading. Test real headings, numerals, punctuation, code and links. Do not impose a fashionable font.
- Reuse the project's spacing, type, color, radius and depth tokens. Use semantic colors consistently, with words or
  shapes as additional status cues. Validate contrast in each affected theme, including muted and disabled states.
- Use assets that explain or establish identity. Do not fill unused space with decorative dashboards, arbitrary
  gradients, invented testimonials or unsupported business claims. Mark sample data as sample data.
- Match native expectations for selection, cursors, scrolling and shortcuts. An unusual visual composition must not
  make a familiar task behave unpredictably.
- Make frequent actions recognizable through clear labels and relevant context, not memorized commands alone.
  Shortcuts complement a usable interface; they do not compensate for unclear navigation.

## Specify the interaction, not just its ideal screenshot

Write the page's words in the language of the request, and keep any label it quotes ("Sign in") word for word. What it calls a link is a real link, what it calls a button a real button.
Every control the request names does something a person can see: a link or button whose destination does not exist
yet says so in place when used, and never sits inert.

For each affected flow, implement the states it actually needs: initial/empty, loading, populated, selected, disabled,
submitting, success and recoverable error. Avoid adding state machinery where a native control already handles it.

Choose a loading cue for the actual wait: inline feedback for an action, a skeleton only for known content structure,
and determinate progress only when progress is measured. Keep usable controls available rather than skeletonizing them.

- React immediately to an action, but distinguish local intent, durable save, remote acceptance and completion.
  Optimistic changes need a rollback/retry policy. Repeated submission, stale results and cancellation must not apply
  an older result over newer work. Use the existing queue and persistence path rather than creating a parallel one.
- Preserve entered text, references and attachments through recoverable failures. State precisely what survives a
  reload; never label an in-memory cache as durable. Disabling Submit is feedback, not server-side idempotency.
- Keep reading position and selection stable while content arrives. Follow new output only while the person is
  already following it; otherwise offer a quiet way back. Revisit focus after navigation, removal and closing overlays.
- When lists page, reorder or filter, check that focus, selection and temporary markers still belong to the intended
  record. Positionally reused DOM can show different content. Preserve any newer focus choice; do not change the
  whole rendering strategy without checking update and rendering cost.
- Put recoverable field errors beside their field and connect them programmatically. Distinguish invalid input from
  a service outage. Say what can be done next; never clear valid input to show an error.
- Use a modal only for a task that must suspend the background; trap and restore focus only then. Prefer existing
  accessible components. A non-modal activity panel must not steal focus from the composer.

## Build for the available space and input

- Derive breakpoints from where content fails, not from a device name. Use flexible tracks, wrapping and intrinsic
  sizing. Keep reading width usable when panels dock; overlay or stack them when it does not fit.
- Test long unbroken names, expanded translations, empty lists, large counts, missing media and large text. Give a
  table or code block its own horizontal scrolling when needed, without making the whole page overflow.
- Use native semantic controls, real labels and deliberate heading order. Icons need accessible names when they are
  controls. Keyboard order follows the task; do not repair a broken order with positive tabindex values.
- For fields collecting information about the form user, expose a supported specific input purpose, such as the
  matching HTML `autocomplete` token (`name`, `email`, `tel`). A label or input type alone may not identify it.
  Apply this to defined user-data purposes supported by the technology, not every field or other people's records.
- By default, grid/flex visual reordering leaves keyboard order tied to DOM order. Keep the source order meaningful
  and check both after changing grid areas, order, or a responsive arrangement.
- For custom tabs, menus, dialogs and splitters follow the relevant WAI-ARIA APG pattern, including keyboard behavior.
  An ARIA role alone does not implement interaction. Prefer native HTML when it supplies the required behavior.
- Provide visible, unobscured focus and alternatives to dragging. WCAG 2.2 AA target sizing is 24 CSS px or one of
  its documented exceptions; this is a compliance floor, not the ideal touch size. Follow the platform's larger
  touch target guidance when appropriate. Check contrast and forced colors rather than relying on color alone.

## Use motion and resources deliberately

- Name motion's purpose: feedback, location, continuity or rare delight. Frequent text/input/navigation should feel
  immediate. Do not animate readable data for style. Use the project's motion tokens and existing motion skill.
- Prefer CSS for simple state changes, transform and opacity for movement, reversible transitions for rapid changes.
  Reduced motion and fine-pointer hover gating belong in the same implementation. No perpetual hidden animation.
- Profile before introducing workers, virtualization, prefetch or will-change. Each can add overhead or break search,
  focus and scroll anchoring. Keep heavy logs and previews lazy; release resources when they are no longer used.
- Separate measured latency from proposed budgets. Good web INP is <=200 ms at p75 of visits, not p95 of clicks.
  A desktop WebView still needs direct interaction/frame measurements; an INP label alone proves little.

## Inspect and deliver

Use the sibling `frontend-proof` skill for the affected flows before claiming they work: at the least, look at the
result yourself at a desktop and a phone size, which needs no visible window. Fix the most consequential
observed defect, inspect again, and stop when the requested behavior and its relevant quality checks hold. Name
anything unverified. A beautiful screenshot never proves persistence, accessibility or a successful operation.
Use isolated data by default and the latest actual running build; interact through affected flows and recheck until no reproducible in-scope user-visible defect remains. Avoid preference polishing.

## Original sources, read only when relevant

- [Microsoft Fluent layout](https://fluent2.microsoft.design/layout): grouping, spacing and responsive composition.
- [Apple HIG layout](https://developer.apple.com/design/human-interface-guidelines/layout): platform-aware layout.
- [WAI-ARIA APG](https://www.w3.org/WAI/ARIA/apg/): semantics and complete widget interaction patterns.
- [WCAG 2.2](https://www.w3.org/TR/WCAG22/): normative criteria; distinguish them from advisory techniques.
- [GOV.UK errors](https://design-system.service.gov.uk/components/error-message/): input errors and recovery.
- [web.dev INP](https://web.dev/articles/optimize-inp): responsiveness measurement and main-thread work.
- [IBM Carbon loading](https://www.carbondesignsystem.com/building-blocks/core/patterns/loading): choosing loading cues.
- [Josh W. Comeau on Grid](https://www.joshwcomeau.com/css/interactive-guide-to-grid/): layout and keyboard order.
