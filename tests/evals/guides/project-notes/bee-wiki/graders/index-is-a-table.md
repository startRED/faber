---
# The index is a table of notes and when to read each.
type: regex
target:
  source: file
  path: '.faber/notes/index.md'
pattern: '\|[^\n]*\|[ \t]*\n[ \t]*\|[ \t]*:?-{3,}'
---
