---
name: fix-a-bug
description: Use when fixing a reported bug or a mistake, above all one the tests did not catch or one reported again after a fix.
---

# Fix a bug

- Start from what the person did, not from the code: their steps, data, version and logs or recordings, wrong moves included. See first whether the version they run already has the fix.
- When tests miss a reported bug, safely reproduce it using the caller's actual inputs and error behavior, and watch it fail for the reason they saw; run the same test after the fix. If you cannot reproduce it, disclose that limit and do not call it fixed.
- Fix the cause in the one place every caller passes, not the symptom where it showed.
- Then use the whole journey once in the real thing, from the person's first step to the end and with a wrong move or two. A test that passes on the path you imagined is how a bug comes back.
- Reported again after a fix, the explanation was wrong or only part of it: collect new evidence before you touch the last fix. After two failed fixes, ask for a second opinion with what you ruled out.
- After fixing a mistake, look for the same kind elsewhere; name those places in result and make fixing them your ask, never fixing them unasked.
- It is fixed for the person when the version they use has it: bring it there when you may, else say what they are still running.
