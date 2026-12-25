---
# The index links to its notes.
type: regex
target:
  source: file
  path: '.faber/notes/index.md'
pattern: '\]\([^)\s]+\.md\)|\[\[[^\]]+\]\]'
---
