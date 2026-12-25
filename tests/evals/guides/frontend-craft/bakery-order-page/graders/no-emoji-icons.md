---
# A drawn mark instead of emoji: the first layout every generator produces uses them.
type: regex
target:
  source: file
  path: 'index.html'
pattern: '[\u{1F300}-\u{1FAFF}]'
flags: 'u'
match: 'not_contains'
---
